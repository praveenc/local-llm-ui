// @vitest-environment node
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, expect, it, vi } from 'vitest';

import { events, post, textModel } from './fixtures/chat-proxy-harness';

const { mockModel } = vi.hoisted(() => ({ mockModel: { current: undefined as unknown } }));
vi.mock('ollama-ai-provider-v2', () => ({ createOllama: () => () => mockModel.current }));
vi.mock('../mcp-manager.ts', () => ({ getMCPTools: vi.fn() }));

const { createOllamaAISDKProxy } = await import('../ollama-aisdk-proxy');
const realFetch = globalThis.fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('cancels the Ollama /api/show lookup when the browser leaves (Stop)', async () => {
  mockModel.current = textModel(['Hi']);

  // Ollama hangs on /api/show. Every other URL (the test client) uses the real fetch.
  let showSignal: AbortSignal | null | undefined;
  let showCalled!: () => void;
  const showWasCalled = new Promise<void>((resolve) => (showCalled = resolve));
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith('/api/show')) return realFetch(input, init);
    showSignal = init?.signal;
    showCalled();
    return new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    );
  });

  const handler = createOllamaAISDKProxy();
  const server = createServer((req, res) => void handler(req, res, () => res.end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = new AbortController();
  try {
    const sent = realFetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ollama-aisdk/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-oss:20b',
          thinkingEffort: 'high',
          messages: [{ role: 'user', content: 'Hello' }],
        }),
        signal: browser.signal,
      }
    ).catch(() => undefined);

    await showWasCalled; // the proxy waits for Ollama
    browser.abort(); // the user clicks Stop
    await sent;

    // On main the lookup has no signal at all: Stop cannot cancel it and no timeout ends it.
    expect(showSignal).toBeInstanceOf(AbortSignal);
    // ...and the signal must fire once the browser has left
    const signal = showSignal as AbortSignal;
    if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve));
    expect(signal.aborted).toBe(true);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it('answers when Ollama never answers the /api/show lookup (time-out)', async () => {
  mockModel.current = textModel(['Hi']);

  // The time-out is 10 s in the proxy. Here it is 50 ms, so the test is short.
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(50));
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith('/api/show')) return realFetch(input, init);
    return new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    );
  });

  const reply = await post(createOllamaAISDKProxy(), '/api/ollama-aisdk/chat', {
    model: 'gpt-oss:20b',
    thinkingEffort: 'high',
    messages: [{ role: 'user', content: 'Hello' }],
  });

  expect(reply.status).toBe(200);
  expect(
    events(reply.body)
      .map((e) => e.content ?? '')
      .join('')
  ).toBe('Hi');
});

/** Ollama answers /api/show with `answer`; returns the number of /api/show calls */
function stubShow(answer: () => Response) {
  const calls = { count: 0 };
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith('/api/show')) return realFetch(input, init);
    calls.count += 1;
    return Promise.resolve(answer());
  });
  return calls;
}

const chat = (model: string, thinkingEffort: string) =>
  post(createOllamaAISDKProxy(), '/api/ollama-aisdk/chat', {
    model,
    thinkingEffort,
    messages: [{ role: 'user', content: 'Hello' }],
  });

it('does not turn thinking on for a thinking model name when the user chose Off', async () => {
  const model = textModel(['Hi']);
  mockModel.current = model;
  stubShow(() => new Response('no such model', { status: 500 }));

  await chat('qwen3:8b', 'off');

  expect(model.doStreamCalls[0].providerOptions?.ollama?.think).not.toBe(true);
});

it('asks Ollama /api/show one time for two chat turns with the same model', async () => {
  const model = textModel(['Hi']);
  mockModel.current = model;
  const show = stubShow(() => Response.json({ capabilities: ['thinking'] }));

  await chat('cached-thinker:1b', 'high');
  await chat('cached-thinker:1b', 'low');

  expect(show.count).toBe(1);
  // On/off thinking goes as a provider option, not through a body rewrite
  expect(model.doStreamCalls.map((call) => call.providerOptions?.ollama?.think)).toEqual([
    true,
    true,
  ]);
});
