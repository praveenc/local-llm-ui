// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const downloaded = [{ type: 'llm', path: 'a/text.gguf', displayName: 'Text', modelKey: 'text' }];
type Deferred = { resolve: (v: unknown) => void; reject: (e: Error) => void };

// Each fake SDK client records itself. Its FIRST listDownloadedModels call (the connection test)
// waits for the test; later calls (the model list) answer at once.
const sdk = vi.hoisted(() => ({ instances: 0, pending: [] as Deferred[] }));
vi.mock('@lmstudio/sdk', () => ({
  LMStudioClient: class {
    calls = 0;
    constructor() {
      sdk.instances += 1;
    }
    system = {
      listDownloadedModels: () => {
        if (this.calls++ > 0) return Promise.resolve(downloaded);
        return new Promise((resolve, reject) => sdk.pending.push({ resolve, reject }));
      },
    };
  },
}));

async function load() {
  vi.resetModules();
  return (await import('../lmstudio-proxy')).handleLMStudioRequest;
}

async function listModels(handle: Awaited<ReturnType<typeof load>>) {
  let body = '';
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
    getHeader: vi.fn(),
    end: (text: string) => (body = text),
  } as unknown as ServerResponse;
  const req = {
    url: '/api/lmstudio-sdk/models',
    method: 'GET',
    headers: { host: 'localhost' },
  } as unknown as IncomingMessage;
  await handle(req, res);
  return { status: res.statusCode, body };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  sdk.instances = 0;
  sdk.pending = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LM Studio client state', () => {
  it('waits 5 s before it checks an unreachable LM Studio again', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchMock);
    const handle = await load();
    expect((await listModels(handle)).status).toBe(503);
    expect((await listModels(handle)).status).toBe(503);
    // The second call is 0 ms after the first. On main it checks again, because the 503 handler
    // calls resetClient(), which clears the "failed" flag that getClient() just set.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens one client for two calls at the same time', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const handle = await load();
    const calls = [listModels(handle), listModels(handle)];
    await flush();
    expect(sdk.instances).toBe(1); // on main: 2, and the first client is overwritten and leaks
    sdk.pending.forEach((d) => d.resolve(downloaded));
    await Promise.all(calls);
  });

  it('answers 503, never 500, when the first of two calls at the same time fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const handle = await load();
    const calls = [listModels(handle), listModels(handle)];
    await flush();
    sdk.pending[0].reject(new Error('Connection timeout')); // call 1 fails and sets client = null
    sdk.pending[1]?.resolve(downloaded); // call 2 connects, then returns the shared `client`
    const replies = await Promise.all(calls);
    expect(replies.map((r) => r.status)).not.toContain(500); // on main call 2: 500 (client is null)
  });

  it('checks an unreachable LM Studio again after 5 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const fetchMock = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
      vi.stubGlobal('fetch', fetchMock);
      const handle = await load();
      expect((await listModels(handle)).status).toBe(503);
      vi.setSystemTime(Date.now() + 4_900);
      expect((await listModels(handle)).status).toBe(503);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 200);
      expect((await listModels(handle)).status).toBe(503);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits 5 s after a connection test that hangs for 5 s', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      // LM Studio answers the reachability check, but the SDK test never answers
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
      const handle = await load();
      const first = listModels(handle);
      await vi.advanceTimersByTimeAsync(5_000); // the connection test times out
      expect((await first).status).toBe(503);
      expect(sdk.instances).toBe(1);

      // The failure is 0 ms old. On the first fix the wait started 5 s earlier, so this call
      // opened a new client at once.
      const second = listModels(handle);
      await flush();
      expect(sdk.instances).toBe(1);
      expect((await second).status).toBe(503);

      // After 5 s the next call connects again
      await vi.advanceTimersByTimeAsync(5_100);
      const third = listModels(handle);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await third).status).toBe(503);
      expect(sdk.instances).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
