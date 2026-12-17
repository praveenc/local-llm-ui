// @vitest-environment node
import { APICallError } from 'ai';
import { format } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FINAL_STEP_PROMPT } from '../tool-loop';
import {
  BAD_BODIES,
  ECHO_TOOLS,
  MCP_SERVER,
  abortedMcpStart,
  events,
  post,
  postAndLeaveEarly,
  textModel,
  toolThenTextModel,
} from './fixtures/chat-proxy-harness';

const { mockModel, mcpSpy } = vi.hoisted(() => ({
  mockModel: { current: undefined as unknown },
  mcpSpy: vi.fn(async () => ({ tools: {}, cleanup: async () => undefined })),
}));

// Use a mock model instead of Anthropic
vi.mock('@ai-sdk/anthropic', () => ({ createAnthropic: () => () => mockModel.current }));
vi.mock('../mcp-manager.ts', () => ({ getMCPTools: mcpSpy }));

const { createAnthropicProxy } = await import('../anthropic-aisdk-proxy');

const PATH = '/api/anthropic/chat';
const KEY = { 'X-Api-Key': 'test-key' };

describe('Anthropic chat proxy', () => {
  afterEach(() => {
    mockModel.current = undefined;
    mcpSpy.mockClear();
  });

  it('streams a reply for the body that the browser sends', async () => {
    mockModel.current = textModel(['Hi']);
    const reply = await post(
      createAnthropicProxy(),
      PATH,
      {
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'Hello', files: [] }],
        max_tokens: 4096,
        maxToolSteps: 10,
        enableWebSearch: false,
        thinkingEffort: 'low',
      },
      KEY
    );
    expect(reply.status).toBe(200);
    expect(events(reply.body).some((p) => p.content === 'Hi')).toBe(true);
  });

  // The route of all AI SDK proxies (runChatStream): Groq, Cerebras, OpenRouter, Ollama, LM Studio
  it('sends a leading system message as the system prompt, also on the last tool step', async () => {
    const model = toolThenTextModel();
    mockModel.current = model;
    mcpSpy.mockImplementationOnce(async () => ({
      tools: ECHO_TOOLS,
      cleanup: async () => undefined,
    }));
    const reply = await post(
      createAnthropicProxy(),
      PATH,
      {
        model: 'claude-sonnet-4-5',
        messages: [
          { role: 'system', content: 'Answer in French.', files: [] },
          { role: 'user', content: 'Hello', files: [] },
        ],
        maxToolSteps: 2,
        mcpServers: [MCP_SERVER],
      },
      KEY
    );
    expect(reply.status).toBe(200);
    expect(events(reply.body).some((p) => p.content === 'Done')).toBe(true);
    expect(model.doStreamCalls).toHaveLength(2);
    for (const call of model.doStreamCalls) {
      expect(call.prompt[0]).toEqual({ role: 'system', content: 'Answer in French.' });
      expect(call.prompt.filter((m) => m.role === 'system')).toHaveLength(1);
    }
    // The last step adds its own instruction as a user message after ours
    expect(model.doStreamCalls[1].prompt.at(-1)).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: FINAL_STEP_PROMPT }],
    });
  });

  it.each(BAD_BODIES)('answers 400 JSON for %s, with no MCP start', async (_name, bad) => {
    const reply = await post(createAnthropicProxy(), PATH, bad, KEY);
    expect(reply.status).toBe(400);
    expect(reply.headers.get('content-type')).toBe('application/json');
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(mcpSpy).not.toHaveBeenCalled();
  });

  it('answers 401 JSON when the key is missing', async () => {
    const reply = await post(createAnthropicProxy(), PATH, {
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'Hello' }],
    });
    expect([reply.status, JSON.parse(reply.body)]).toEqual([
      401,
      { error: 'Anthropic API key required' },
    ]);
  });
});

describe('Anthropic chat proxy error log', () => {
  it('logs the reason of an APICallError, not the request body in it (#260)', async () => {
    const error = new APICallError({
      message: 'Bad request',
      url: 'https://api.anthropic.com/v1/messages',
      statusCode: 400,
      requestBodyValues: {
        system: 'SYSTEM-PROMPT-TEXT',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'USER-TEXT' }] }],
      },
    });
    mcpSpy.mockImplementationOnce(async () => {
      throw error;
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const reply = await post(
        createAnthropicProxy(),
        PATH,
        {
          ...{ model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hello' }] },
          mcpServers: [MCP_SERVER],
        },
        KEY
      );
      expect(reply.status).toBe(500);
      const logged = log.mock.calls.map((args) => format(...args)).join('\n');
      expect(logged).toContain('Bad request');
      expect(logged).toContain('status 400');
      expect(logged).not.toContain('SYSTEM-PROMPT-TEXT');
    } finally {
      log.mockRestore();
      mcpSpy.mockClear();
    }
  });
});

describe('Anthropic chat proxy after the browser left', () => {
  it('does not log an AbortError as a proxy error', async () => {
    mcpSpy.mockImplementationOnce(abortedMcpStart);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await postAndLeaveEarly(
        createAnthropicProxy(),
        PATH,
        {
          ...{ model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Hello' }] },
          mcpServers: [MCP_SERVER],
        },
        KEY
      );
      expect(mcpSpy).toHaveBeenCalledTimes(1);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      mcpSpy.mockClear();
    }
  });
});
