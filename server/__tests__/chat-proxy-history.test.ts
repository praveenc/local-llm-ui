// @vitest-environment node
// The tool steps of an earlier reply in each chat proxy (design 0001 §2.4, D0-5): structured
// when the request offers the tool, else text in the assistant message.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ECHO_TOOLS, MCP_SERVER, post, textModel } from './fixtures/chat-proxy-harness';

const { calls, mcpSpy } = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  mcpSpy: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    streamText: (options: Parameters<typeof actual.streamText>[0]) => {
      calls.push(options as unknown as Record<string, unknown>);
      return actual.streamText(options);
    },
  };
});
const model = () => textModel(['Hi']);
vi.mock('@ai-sdk/amazon-bedrock', () => ({ createAmazonBedrock: () => () => model() }));
vi.mock('@aws-sdk/credential-providers', () => ({ fromNodeProviderChain: () => async () => ({}) }));
vi.mock('@ai-sdk/anthropic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ai-sdk/anthropic')>()),
  createAnthropic: () => () => model(),
}));
vi.mock('@ai-sdk/groq', () => ({ createGroq: () => () => model() }));
vi.mock('ollama-ai-provider-v2', () => ({ createOllama: () => () => model() }));
vi.mock('@ai-sdk/openai-compatible', () => ({ createOpenAICompatible: () => () => model() }));
vi.mock('../mcp-manager.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../mcp-manager.ts')>()),
  getMCPTools: mcpSpy,
}));

const { handleBedrockAISDKRequest } = await import('../bedrock-aisdk-proxy');
const { createAnthropicProxy } = await import('../anthropic-aisdk-proxy');
const { createAISDKProxy } = await import('../aisdk-proxy');
const { createOllamaAISDKProxy } = await import('../ollama-aisdk-proxy');
const { createLMStudioAISDKProxy } = await import('../lmstudio-aisdk-proxy');
const { createOpenRouterAISDKProxy } = await import('../openrouter-aisdk-proxy');
const { handleMantleRequest } = await import('../mantle-proxy');

const KEY = { 'X-Api-Key': 'test-key' };

/** A history whose reply called `toolName` and then answered */
const body = (toolName: string, tools: boolean) => ({
  model: 'test-model',
  messages: [
    { role: 'user', content: 'Look it up' },
    {
      role: 'assistant',
      content: 'Let me look.Found it.',
      parts: [
        { type: 'text', text: 'Let me look.' },
        { type: 'tool-call', toolCallId: 'c1', toolName, input: { q: 'x' } },
        { type: 'tool-result', toolCallId: 'c1', toolName, output: { answer: 42 } },
        { type: 'text', text: 'Found it.' },
      ],
    },
    { role: 'user', content: 'And?' },
  ],
  ...(tools && { mcpServers: [MCP_SERVER] }),
  provider: 'groq',
});

const STRUCTURED = [
  { role: 'user', content: 'Look it up' },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Let me look.' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'echo', input: { q: 'x' } },
    ],
  },
  {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'echo',
        output: { type: 'json', value: { answer: 42 } },
      },
    ],
  },
  { role: 'assistant', content: [{ type: 'text', text: 'Found it.' }] },
  { role: 'user', content: 'And?' },
];

const flattened = (toolName: string) => [
  { role: 'user', content: 'Look it up' },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Let me look.' },
      { type: 'text', text: `<tool_result name="${toolName}">{"answer":42}</tool_result>` },
      { type: 'text', text: 'Found it.' },
    ],
  },
  { role: 'user', content: 'And?' },
];

const PROXIES: Array<[string, () => Parameters<typeof post>[0], string]> = [
  ['Bedrock', () => handleBedrockAISDKRequest, '/api/bedrock-aisdk/chat'],
  ['Anthropic', createAnthropicProxy, '/api/anthropic/chat'],
  ['Groq', createAISDKProxy, '/api/aisdk/chat?provider=groq'],
  ['Ollama', createOllamaAISDKProxy, '/api/ollama-aisdk/chat'],
  ['LM Studio', createLMStudioAISDKProxy, '/api/lmstudio-aisdk/chat'],
  ['OpenRouter', createOpenRouterAISDKProxy, '/api/openrouter/chat'],
];

beforeEach(() => {
  calls.length = 0;
  mcpSpy.mockResolvedValue({ tools: ECHO_TOOLS, cleanup: async () => undefined });
});
afterEach(() => {
  vi.unstubAllGlobals();
  mcpSpy.mockReset();
});

describe.each(PROXIES)('%s: tool steps of an earlier reply', (_name, handler, path) => {
  const sent = async (toolName: string, tools: boolean) => {
    const reply = await post(handler(), path, body(toolName, tools), KEY);
    expect(reply.status).toBe(200);
    return calls.at(-1)?.messages;
  };

  it('go as tool messages when the request has the tool', async () => {
    expect(await sent('echo', true)).toEqual(STRUCTURED);
  });

  it('go as text when the request has no tools', async () => {
    expect(await sent('echo', false)).toEqual(flattened('echo'));
  });

  it('go as text when the tool is no longer there', async () => {
    expect(await sent('gone', true)).toEqual(flattened('gone'));
  });
});

it('Mantle: tool steps of an earlier reply go as text', async () => {
  let upstreamBody = '';
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => {
    if (!String(url).includes('api.aws')) return realFetch(url, init);
    upstreamBody = String(init?.body);
    return Promise.resolve(new Response('data: [DONE]\n\n'));
  });
  const reply = await post(handleMantleRequest, '/api/mantle/chat', body('echo', true), {
    'X-Mantle-Api-Key': 'test-key',
    'X-Mantle-Region': 'us-east-1',
  });
  expect(reply.status).toBe(200);
  const sentBody = JSON.parse(upstreamBody) as { messages: unknown[] };
  expect(sentBody.messages[1]).toEqual({
    role: 'assistant',
    content: 'Let me look.\n\n<tool_result name="echo">{"answer":42}</tool_result>\n\nFound it.',
  });
});
