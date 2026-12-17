// @vitest-environment node
import { createServer } from 'http';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { errorPartModel, events, get, textModel } from './fixtures/chat-proxy-harness';

const { mockModel, providerSpy, upstream } = vi.hoisted(() => ({
  mockModel: { current: undefined as unknown },
  providerSpy: vi.fn(),
  upstream: {
    port: 0,
    reply: { status: 200, body: {} } as {
      status: number;
      body: unknown;
      headers?: Record<string, string>;
    },
    seen: [] as Array<Record<string, string | string[] | undefined>>,
  },
}));

vi.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: (options: unknown) => {
    providerSpy(options);
    return () => mockModel.current;
  },
}));
vi.mock('../mcp-manager.ts', () => ({
  getMCPTools: async () => ({ tools: {}, cleanup: async () => undefined }),
}));

// A fake Splash. Its port is set before `server/splash.ts` loads, which reads it once.
const fake = createServer((req, res) => {
  upstream.seen.push(req.headers);
  res.statusCode = upstream.reply.status;
  res.setHeader('Content-Type', 'application/json');
  for (const [name, value] of Object.entries(upstream.reply.headers ?? {}))
    res.setHeader(name, value);
  res.end(JSON.stringify(upstream.reply.body));
});
await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
upstream.port = (fake.address() as AddressInfo).port;
process.env.SPLASH_PORT = String(upstream.port);

const { createSplashAISDKProxy } = await import('../splash-aisdk-proxy.ts');
const { handleSplashRequest, parseSplashPort } = await import('../splash.ts');
const { createApiGuard } = await import('../security.ts');

let app: Server;
let base: string;
beforeAll(async () => {
  const guard = createApiGuard();
  const chat = createSplashAISDKProxy();
  app = createServer((req, res) => {
    guard(req, res, () => {
      void chat(req, res, () => {
        if (req.url?.startsWith('/api/splash/')) void handleSplashRequest(req, res);
        else {
          res.statusCode = 404;
          res.end();
        }
      });
    });
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
afterAll(() => {
  fake.closeAllConnections();
  fake.close();
  app.closeAllConnections();
  app.close();
});
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  upstream.seen = [];
  upstream.reply = { status: 200, body: {} };
});
afterEach(() => {
  vi.restoreAllMocks();
  providerSpy.mockClear();
  mockModel.current = undefined;
});

const chatBody = { model: 'm', messages: [{ role: 'user', content: 'Hi' }] };
const postChat = (body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/splash-aisdk/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
const models = (headers: Record<string, string> = {}) =>
  fetch(`${base}/api/splash/models`, { headers });

describe('parseSplashPort', () => {
  it.each([
    [{ SPLASH_PORT: '9000' }, 9000],
    [{ SPLASH_PORT: '1' }, 1],
    [{ SPLASH_PORT: '65535' }, 65535],
    [{ SPLASH_PORT: '0' }, 8000],
    [{ SPLASH_PORT: '65536' }, 8000],
    [{ SPLASH_PORT: 'abc' }, 8000],
    [{ SPLASH_PORT: '80.5' }, 8000],
    [{ SPLASH_PORT: '' }, 8000],
    [{}, 8000],
  ])('%j gives %i', (env, port) => {
    expect(parseSplashPort(env)).toBe(port);
  });
});

describe('Splash routes behind the guard', () => {
  it.each([
    ['/api/splash/models', 'GET'],
    ['/api/splash-aisdk/chat', 'POST'],
  ])('refuses a cross-site request to %s with 403', async (path, method) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: method === 'POST' ? JSON.stringify(chatBody) : undefined,
    });
    expect(res.status).toBe(403);
    expect(upstream.seen).toHaveLength(0);
  });

  it('refuses a chat body that is not JSON with 415', async () => {
    const res = await fetch(`${base}/api/splash-aisdk/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'x',
    });
    expect(res.status).toBe(415);
  });

  // No 413 test here: the default chat limit is 10 MB, and over a real socket the early 413
  // races a TCP reset. readChatRequest is shared; chat-request.test.ts tests its 413.
});

describe('GET /api/splash/models', () => {
  const splashList = {
    data: [{ id: 'qwen', capabilities: { vision: true }, input_modalities: ['text', 'image'] }],
  };

  it('sends the key as a Bearer token and never the browser Origin', async () => {
    upstream.reply = { status: 200, body: splashList };
    const res = await models({ 'X-Api-Key': 'secret-key', Origin: base });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      models: [{ id: 'qwen', vision: true, reasoningEfforts: [] }],
    });
    expect(upstream.seen[0].authorization).toBe('Bearer secret-key');
    expect(upstream.seen[0].origin).toBeUndefined();
  });

  it('sends the placeholder without a key', async () => {
    upstream.reply = { status: 200, body: splashList };
    await models();
    expect(upstream.seen[0].authorization).toBe('Bearer splash');
  });

  it('answers 503 with the start hint when nothing answers', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    vi.resetModules();
    vi.stubEnv('SPLASH_PORT', String(port));
    const fresh = await import('../splash.ts');
    const server = createServer((req, res) => void fresh.handleSplashRequest(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/splash/models`
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: `Cannot connect to Splash on port ${port}. Start it with \`splash serve\`.`,
      });
    } finally {
      server.close();
      vi.unstubAllEnvs();
    }
  });

  it('passes the 401 hint and the 503 loading text', async () => {
    upstream.reply = { status: 401, body: {} };
    let res = await models({ 'X-Api-Key': 'secret-key' });
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).toContain('Splash rejected the API key');
    expect(text).not.toContain('secret-key');

    upstream.reply = { status: 503, body: {} };
    res = await models();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: 'Splash is loading the model. Try again in a few seconds.',
    });
  });

  it('answers 405 with Allow: GET for another method', async () => {
    const res = await get(handleSplashRequest, '/api/splash/models', {}, 'DELETE');
    expect([res.status, res.headers.get('allow')]).toEqual([405, 'GET']);
    expect(upstream.seen).toHaveLength(0);
  });

  it('answers 504 when Splash does not answer in time', async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes(`:${upstream.port}/`)
        ? Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))
        : realFetch(input, init)
    );
    try {
      const res = await models();
      expect(res.status).toBe(504);
      expect(await res.json()).toEqual({
        error: `Splash on port ${upstream.port} did not answer in time.`,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answers 502 for a redirect and does not follow it', async () => {
    upstream.reply = { status: 302, body: {}, headers: { Location: `${base}/api/splash/models` } };
    const res = await models({ 'X-Api-Key': 'secret-key' });
    expect(res.status).toBe(502);
    expect(upstream.seen).toHaveLength(1);
  });

  it('answers 502 for a model list over the size limit', async () => {
    const pad = 'x'.repeat(300 * 1024);
    upstream.reply = { status: 200, body: { data: [{ id: 'a', capabilities: {}, pad }] } };
    const res = await models();
    expect(res.status).toBe(502);
  });

  it('answers 502 for a plain OpenAI list', async () => {
    upstream.reply = { status: 200, body: { data: [{ id: 'x', object: 'model' }] } };
    const res = await models();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: `The server on port ${upstream.port} is not Splash.`,
    });
  });
});

describe('POST /api/splash-aisdk/chat', () => {
  it('creates the provider with the key of the header, else the placeholder', async () => {
    mockModel.current = textModel(['ok']);
    await (await postChat(JSON.stringify(chatBody), { 'X-Api-Key': 'secret-key' })).text();
    await (await postChat(JSON.stringify(chatBody))).text();
    expect(providerSpy).toHaveBeenCalledTimes(2);
    expect(providerSpy.mock.calls[0][0]).toMatchObject({
      apiKey: 'secret-key',
      includeUsage: true,
      baseURL: `http://127.0.0.1:${upstream.port}/v1`,
    });
    expect(providerSpy.mock.calls[1][0]).toMatchObject({ apiKey: 'splash' });
  });

  it('streams text and does not split think tags', async () => {
    mockModel.current = textModel(['<think>a</think>b']);
    const body = await (await postChat(JSON.stringify(chatBody))).text();
    const text = events(body)
      .filter((p) => 'content' in p)
      .map((p) => p.content)
      .join('');
    expect(text).toBe('<think>a</think>b');
  });

  it.each([
    [401, 'Splash rejected the API key'],
    [503, 'Splash is loading the model'],
  ])('maps an upstream %i to a fixed text', async (statusCode, expected) => {
    mockModel.current = errorPartModel(
      Object.assign(new Error('upstream said secret-key'), { statusCode })
    );
    const body = await (
      await postChat(JSON.stringify(chatBody), { 'X-Api-Key': 'secret-key' })
    ).text();
    expect(body).toContain(expected);
    expect(body).not.toContain('secret-key');
  });

  it('maps a refused connection to the start hint', async () => {
    mockModel.current = errorPartModel('fetch failed');
    const body = await (await postChat(JSON.stringify(chatBody))).text();
    expect(body).toContain('Start it with `splash serve`.');
  });
});
