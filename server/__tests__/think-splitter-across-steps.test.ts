// @vitest-environment node
import { tool } from 'ai';
import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { MCP_SERVER, events, post } from './fixtures/chat-proxy-harness';

const { mockModel, mcpSpy } = vi.hoisted(() => ({
  mockModel: { current: undefined as unknown },
  mcpSpy: vi.fn(),
}));
vi.mock('ollama-ai-provider-v2', () => ({ createOllama: () => () => mockModel.current }));
vi.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: () => () => mockModel.current,
}));
vi.mock('../mcp-manager.ts', () => ({ getMCPTools: mcpSpy }));

const { createOllamaAISDKProxy } = await import('../ollama-aisdk-proxy');
const { createLMStudioAISDKProxy } = await import('../lmstudio-aisdk-proxy');

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** Step 1 writes `first` and calls a tool. Step 2 writes `second`. */
function twoStepModel(first: string, second: string, textEnd = true) {
  let calls = 0;
  const text = (delta: string) => [
    { type: 'text-start' as const, id: 't' },
    { type: 'text-delta' as const, id: 't', delta },
    ...(textEnd ? [{ type: 'text-end' as const, id: 't' }] : []),
  ];
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream:
        ++calls === 1
          ? convertArrayToReadableStream([
              ...text(first),
              { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'lookup', input: '{}' },
              {
                type: 'finish' as const,
                usage,
                finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
              },
            ])
          : convertArrayToReadableStream([
              ...text(second),
              {
                type: 'finish' as const,
                usage,
                finishReason: { unified: 'stop' as const, raw: 'stop' },
              },
            ]),
    }),
  });
}

async function chat(createProxy: () => Parameters<typeof post>[0], path: string) {
  const reply = await post(createProxy(), path, {
    model: 'qwen3-8b',
    messages: [{ role: 'user', content: 'Hello' }],
    mcpServers: [MCP_SERVER],
  });
  return events(reply.body);
}

describe.each([
  ['Ollama', createOllamaAISDKProxy, '/api/ollama-aisdk/chat'],
  ['LM Studio', createLMStudioAISDKProxy, '/api/lmstudio-aisdk/chat'],
])(
  '%s proxy: one think-tag splitter for a reply with two tool-loop steps',
  (_name, create, path) => {
    beforeEach(() => {
      mcpSpy.mockResolvedValue({
        tools: {
          lookup: tool({ description: 'x', inputSchema: z.object({}), execute: async () => 'ok' }),
        },
        cleanup: async () => undefined,
      });
    });
    afterEach(() => {
      mockModel.current = undefined;
      mcpSpy.mockReset();
    });

    it('writes the text of step 1 before its tool call', async () => {
      mockModel.current = twoStepModel('if x <', 'Done.');
      const sse = await chat(create, path);
      const callAt = sse.findIndex((e) => 'toolCall' in e);
      const beforeCall = sse
        .slice(0, callAt)
        .map((e) => e.content ?? '')
        .join('');
      // On main "<" is held back (it could start "<think>") until step 2 and appears after the tool call
      expect(beforeCall).toBe('if x <');
    });

    it('keeps held-back text of a step that has no text-end part', async () => {
      mockModel.current = twoStepModel('if x <', 'Done.', false);
      const sse = await chat(create, path);
      // Without the flush at the step end, the new splitter drops the held "<"
      expect(sse.map((e) => e.content ?? '').join('')).toBe('if x <Done.');
    });

    it('starts step 2 as answer text after an unclosed <think> in step 1', async () => {
      mockModel.current = twoStepModel('<think>I need to look this up', 'The answer is 42.');
      const sse = await chat(create, path);
      const resultAt = sse.findIndex((e) => 'toolResult' in e);
      const after = sse.slice(resultAt + 1);
      // On main step 2 is still inside <think>, so the answer is sent as reasoning
      expect(after.filter((e) => 'reasoning' in e)).toEqual([]);
      expect(after.map((e) => e.content ?? '').join('')).toBe('The answer is 42.');
    });
  }
);
