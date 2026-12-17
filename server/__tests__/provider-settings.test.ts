// @vitest-environment node
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'fs/promises';
import { createServer, request } from 'http';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ALL_PROVIDERS, PROVIDER_SELECTION_MESSAGES } from '../../src/utils/providerSelection.ts';
import { createProviderSettings } from '../provider-settings.ts';
import { createProvidersProxy, routeProvider } from '../providers-proxy.ts';
import { createApiGuard } from '../security.ts';

const isRoot = process.getuid?.() === 0;

let root: string;
let counter = 0;

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'provider-settings-test-')));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

async function freshHome() {
  counter += 1;
  const home = path.join(root, `case-${counter}`, 'home');
  await mkdir(home, { recursive: true });
  const dir = path.join(home, '.local-llm-ui');
  const file = path.join(dir, 'providers.json');
  const readStored = async () => JSON.parse(await readFile(file, 'utf8')) as unknown;
  return { home, dir, file, readStored };
}

describe('createProviderSettings', () => {
  it('is not set up without a file, with every provider on', async () => {
    const h = await freshHome();
    const settings = createProviderSettings({ home: h.home });
    expect(await settings.read()).toEqual({ configured: false, enabled: [...ALL_PROVIDERS] });
    await expect(stat(h.dir)).rejects.toThrow();
  });

  it('writes a 0600 file in a 0700 folder with a version and the list', async () => {
    const h = await freshHome();
    const settings = createProviderSettings({ home: h.home });
    expect(await settings.write(['ollama', 'anthropic'])).toEqual({
      configured: true,
      enabled: ['ollama', 'anthropic'],
    });
    expect(await h.readStored()).toEqual({ version: 1, enabled: ['ollama', 'anthropic'] });
    expect((await stat(h.file)).mode & 0o777).toBe(0o600);
    expect((await stat(h.dir)).mode & 0o777).toBe(0o700);
    // No temp file is left behind
    expect(await readdir(h.dir)).toEqual(['providers.json']);

    // A new process reads the same choice
    const again = createProviderSettings({ home: h.home });
    expect(await again.read()).toEqual({ configured: true, enabled: ['ollama', 'anthropic'] });
  });

  it('drops unknown ids from the file and keeps the known ones', async () => {
    const h = await freshHome();
    await mkdir(h.dir, { recursive: true });
    await writeFile(h.file, JSON.stringify({ version: 1, enabled: ['groq', 'gpt', 'ollama'] }));
    const settings = createProviderSettings({ home: h.home });
    expect(await settings.read()).toEqual({ configured: true, enabled: ['ollama', 'groq'] });
  });

  it.each([
    ['not JSON', '{nope'],
    ['another version', JSON.stringify({ version: 2, enabled: ['ollama'] })],
    ['no known provider', JSON.stringify({ version: 1, enabled: ['gpt'] })],
    ['an empty list', JSON.stringify({ version: 1, enabled: [] })],
    ['too large', JSON.stringify({ version: 1, enabled: ['ollama'], pad: 'x'.repeat(2000) })],
  ])('treats a file that is %s as not set up', async (_name, content) => {
    const h = await freshHome();
    await mkdir(h.dir, { recursive: true });
    await writeFile(h.file, content);
    const settings = createProviderSettings({ home: h.home });
    expect(await settings.read()).toEqual({ configured: false, enabled: [...ALL_PROVIDERS] });
  });

  it.skipIf(isRoot)('treats a file of another user as not set up', async () => {
    const h = await freshHome();
    await mkdir(h.dir, { recursive: true });
    await writeFile(h.file, JSON.stringify({ version: 1, enabled: ['ollama'] }));
    const settings = createProviderSettings({ home: h.home, uid: (process.getuid?.() ?? 0) + 1 });
    expect((await settings.read()).configured).toBe(false);
  });
});

describe('routeProvider', () => {
  const route = (url: string) => {
    const parsed = new URL(url, 'http://localhost');
    return routeProvider(parsed.pathname, parsed.searchParams);
  };

  it.each([
    ['/api/bedrock/models', 'bedrock'],
    ['/api/bedrock-aisdk/chat', 'bedrock'],
    ['/api/mantle/models', 'bedrock-mantle'],
    ['/api/aisdk/models?provider=anthropic', 'anthropic'],
    ['/api/aisdk/chat?provider=groq', 'groq'],
    ['/api/anthropic/chat', 'anthropic'],
    ['/api/openrouter/models', 'openrouter'],
    ['/api/lmstudio/v1/models', 'lmstudio'],
    ['/api/lmstudio-sdk/models', 'lmstudio'],
    ['/api/lmstudio-aisdk/chat', 'lmstudio'],
    ['/api/ollama/api/tags', 'ollama'],
    ['/api/ollama-aisdk/chat', 'ollama'],
    ['/api/splash/models', 'splash'],
    ['/api/splash-aisdk/chat', 'splash'],
    ['/api/kiro/status', 'kiro'],
  ])('%s belongs to %s', (url, provider) => {
    expect(route(url)).toEqual({ kind: 'provider', provider });
  });

  it.each(['/api/bedrock-aisdk/mcp-status', '/api/mcp/import/scan', '/api/providers', '/'])(
    '%s belongs to no provider',
    (url) => expect(route(url)).toEqual({ kind: 'none' })
  );

  it('needs a known provider in the query for /api/aisdk', () => {
    expect(route('/api/aisdk/chat')).toEqual({ kind: 'unknown' });
    expect(route('/api/aisdk/chat?provider=openai')).toEqual({ kind: 'unknown' });
  });
});

describe('the providers route and gate', () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  async function setup() {
    const h = await freshHome();
    const settings = createProviderSettings({ home: h.home });
    const proxy = createProvidersProxy({ settings });
    const guard = createApiGuard();
    // What the request reached after the gate: a provider proxy answers 200
    const server: Server = createServer((req, res) => {
      guard(req, res, () => {
        void proxy(req, res, () => {
          res.statusCode = 200;
          res.end('proxied');
        });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cleanups.push(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const post = (body: string, contentType = 'application/json') =>
      fetch(`${base}/api/providers`, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
      });
    return { ...h, base, post };
  }

  it('reads, saves, and reads again', async () => {
    const c = await setup();
    const first = await fetch(`${c.base}/api/providers`);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.json()).toEqual({ configured: false, enabled: [...ALL_PROVIDERS] });

    const saved = await c.post(JSON.stringify({ enabled: ['anthropic', 'ollama', 'ollama'] }));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ configured: true, enabled: ['ollama', 'anthropic'] });
    expect(await c.readStored()).toEqual({ version: 1, enabled: ['ollama', 'anthropic'] });

    const again = await fetch(`${c.base}/api/providers`);
    expect(await again.json()).toEqual({ configured: true, enabled: ['ollama', 'anthropic'] });
  });

  it('answers 400 for a list that is empty, unknown, or not a list, and stores nothing', async () => {
    const c = await setup();
    for (const [body, error] of [
      [{ enabled: [] }, PROVIDER_SELECTION_MESSAGES.empty],
      [{ enabled: ['ollama', 'gpt'] }, PROVIDER_SELECTION_MESSAGES.unknown],
      [{ enabled: 'ollama' }, PROVIDER_SELECTION_MESSAGES.notList],
      [{}, PROVIDER_SELECTION_MESSAGES.notList],
    ] as const) {
      const res = await c.post(JSON.stringify(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
    expect((await c.post('{nope')).status).toBe(400);
    await expect(stat(c.file)).rejects.toThrow();
  });

  it('refuses another method, a large body, and a body that is not JSON', async () => {
    const c = await setup();
    const put = await fetch(`${c.base}/api/providers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: ['ollama'] }),
    });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, POST');
    expect(
      (await c.post(JSON.stringify({ enabled: ['ollama'], pad: 'x'.repeat(2000) }))).status
    ).toBe(413);
    expect((await c.post('enabled=ollama', 'text/plain')).status).toBe(415);
    await expect(stat(c.file)).rejects.toThrow();
  });

  it('refuses a save from another site', async () => {
    const c = await setup();
    const status = await new Promise<number>((resolve, reject) => {
      const body = JSON.stringify({ enabled: ['ollama'] });
      const req = request(
        `${c.base}/api/providers`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            Origin: 'https://evil.example',
            'Sec-Fetch-Site': 'cross-site',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end(body);
    });
    expect(status).toBe(403);
    await expect(stat(c.file)).rejects.toThrow();
  });

  it('lets every provider route through while the choice is not set up', async () => {
    const c = await setup();
    for (const url of ['/api/kiro/status', '/api/ollama/api/tags', '/api/bedrock/models']) {
      expect((await fetch(`${c.base}${url}`)).status).toBe(200);
    }
  });

  it('answers 403 for the routes of a provider that is off, at once after a save', async () => {
    const c = await setup();
    await c.post(JSON.stringify({ enabled: ['ollama', 'groq'] }));

    for (const url of [
      '/api/ollama/api/tags',
      '/api/ollama-aisdk/chat',
      '/api/aisdk/models?provider=groq',
      '/api/bedrock-aisdk/mcp-status',
    ]) {
      expect([url, (await fetch(`${c.base}${url}`)).status]).toEqual([url, 200]);
    }
    for (const url of [
      '/api/kiro/status',
      '/api/lmstudio/v1/models',
      '/api/bedrock-aisdk/chat',
      '/api/aisdk/models?provider=cerebras',
      '/api/aisdk/models?provider=anthropic',
      '/api/anthropic/chat',
    ]) {
      const res = await fetch(`${c.base}${url}`);
      expect([url, res.status]).toEqual([url, 403]);
      expect(((await res.json()) as { error: string }).error).toMatch(/turned off/);
    }
    expect((await fetch(`${c.base}/api/aisdk/chat`)).status).toBe(400);

    await c.post(JSON.stringify({ enabled: ['kiro'] }));
    expect((await fetch(`${c.base}/api/kiro/status`)).status).toBe(200);
    expect((await fetch(`${c.base}/api/ollama/api/tags`)).status).toBe(403);
  });

  it('answers 400 for an /api path with dot segments, so it cannot pass the gate', async () => {
    const c = await setup();
    await c.post(JSON.stringify({ enabled: ['groq'] }));
    // fetch() resolves `..` itself, so send the raw path
    const statusOf = (path: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request(`${c.base}/`, { path }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    for (const path of [
      '/api/anthropic/chat/../../x',
      '/api/ollama/a/../../api/tags',
      '/api/ollama/a/%2e%2e/%2E%2E/api/tags',
      '/api/./kiro/status',
      '//api/kiro/status',
    ]) {
      expect([path, await statusOf(path)]).toEqual([path, 400]);
    }
    expect(await statusOf('/api/aisdk/models?provider=groq&x=../..')).toBe(200);
    expect(await statusOf('/assets/../index.html')).toBe(200);
  });
});
