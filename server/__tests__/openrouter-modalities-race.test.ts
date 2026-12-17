// @vitest-environment node
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@ai-sdk/openai-compatible', () => ({ createOpenAICompatible: () => () => undefined }));
vi.mock('../mcp-manager.ts', () => ({ getMCPTools: vi.fn() }));

const { clearOpenRouterModalitiesCache, createOpenRouterAISDKProxy, pdfProviderOptions } =
  await import('../openrouter-aisdk-proxy');

const realFetch = globalThis.fetch;
const LIST = {
  data: [{ id: 'a/pdf', name: 'P', architecture: { input_modalities: ['text', 'file'] } }],
};

beforeEach(() => clearOpenRouterModalitiesCache());
afterEach(() => vi.unstubAllGlobals());

it('keeps a fresh model list when an older list fetch fails later', async () => {
  // The 1st OpenRouter call (from the PDF choice) waits for the test. The 2nd one (the models
  // route) answers with a list that has `file` for a/pdf.
  let failFirstFetch!: () => void;
  let openRouterCalls = 0;
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).startsWith('https://openrouter.ai/')) return realFetch(input, init);
    if (++openRouterCalls > 1) return Promise.resolve(new Response(JSON.stringify(LIST)));
    return new Promise<Response>((_resolve, reject) => {
      failFirstFetch = () => reject(new Error('network down'));
    });
  });

  const firstChoice = pdfProviderOptions('a/pdf', 'key'); // fetch #1 is now in flight

  // The user opens the model picker: the models route stores the fresh list
  const handler = createOpenRouterAISDKProxy();
  const server = createServer((req, res) => void handler(req, res, () => res.end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const models = await realFetch(`http://127.0.0.1:${port}/api/openrouter/models`, {
      headers: { 'X-Api-Key': 'key' },
    });
    expect(models.status).toBe(200);
  } finally {
    server.closeAllConnections();
    server.close();
  }

  failFirstFetch(); // the older fetch fails now
  await firstChoice;

  // The fresh list is still valid, so a PDF for a model with `file` uses the native engine.
  // On main the failure erased the list and started a 60 s "free parser" period.
  const next = await pdfProviderOptions('a/pdf', 'key');
  expect(next.openrouter.plugins[0].pdf.engine).toBe('native');
});

it('backs off for 60 s when a list fetch fails and no fresh list exists', async () => {
  const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
    String(input).startsWith('https://openrouter.ai/') ? fetchMock() : realFetch(input, init)
  );

  const first = await pdfProviderOptions('a/pdf', 'key');
  const second = await pdfProviderOptions('a/pdf', 'key');

  // The model counts as one that cannot read files, and the second call does not fetch again
  expect(first.openrouter.plugins[0].pdf.engine).toBe('cloudflare-ai');
  expect(second.openrouter.plugins[0].pdf.engine).toBe('cloudflare-ai');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('uses a fresh list from the models route while an earlier failed fetch backs off', async () => {
  // The 1st OpenRouter call (the PDF choice) fails. That starts a back-off of 60 s, because no
  // list exists. Later calls (the models route) answer with a list.
  let openRouterCalls = 0;
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).startsWith('https://openrouter.ai/')) return realFetch(input, init);
    if (++openRouterCalls === 1) return Promise.reject(new Error('network down'));
    return Promise.resolve(new Response(JSON.stringify(LIST)));
  });

  const failed = await pdfProviderOptions('a/pdf', 'key');
  expect(failed.openrouter.plugins[0].pdf.engine).toBe('cloudflare-ai');

  const handler = createOpenRouterAISDKProxy();
  const server = createServer((req, res) => void handler(req, res, () => res.end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const models = await realFetch(`http://127.0.0.1:${port}/api/openrouter/models`, {
      headers: { 'X-Api-Key': 'key' },
    });
    expect(models.status).toBe(200);
  } finally {
    server.closeAllConnections();
    server.close();
  }

  // The fresh list ends the back-off. Without that, the PDF still goes to the free parser.
  const next = await pdfProviderOptions('a/pdf', 'key');
  expect(next.openrouter.plugins[0].pdf.engine).toBe('native');
});

it('backs off when OpenRouter answers 200 with no model list', async () => {
  const fetchMock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
    String(input).startsWith('https://openrouter.ai/') ? fetchMock() : realFetch(input, init)
  );

  await pdfProviderOptions('a/pdf', 'key');
  await pdfProviderOptions('a/pdf', 'key');

  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('stops the list fetch on Stop, with no back-off', async () => {
  const signals: Array<AbortSignal | null | undefined> = [];
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).startsWith('https://openrouter.ai/')) return realFetch(input, init);
    signals.push(init?.signal);
    return init?.signal?.aborted
      ? Promise.reject(init.signal.reason)
      : Promise.resolve(new Response(JSON.stringify(LIST)));
  });

  const stop = new AbortController();
  stop.abort();
  await expect(pdfProviderOptions('a/pdf', 'key', stop.signal)).rejects.toThrow();
  const next = await pdfProviderOptions('a/pdf', 'key');

  expect(signals).toHaveLength(2);
  expect(next.openrouter.plugins[0].pdf.engine).toBe('native');
});
