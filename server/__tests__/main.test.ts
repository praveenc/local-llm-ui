// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type RunningServer, parseArgs, startServer } from '../main.ts';

const apiClosed = vi.hoisted(() => vi.fn());
vi.mock('../app.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app.ts')>();
  return {
    createLocalApi: (opts: { home?: string }) => {
      const api = actual.createLocalApi(opts);
      return { handle: api.handle, close: () => (apiClosed(), api.close()) };
    },
  };
});

function get(port: number, path: string, host = `127.0.0.1:${port}`) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('parseArgs', () => {
  it.each([
    [[], true, { run: 'server', port: 5173, open: true }],
    [['--no-open'], true, { run: 'server', port: 5173, open: false }],
    [['--open', '--port', '8080'], false, { run: 'server', port: 8080, open: true }],
    [['--port=8080'], false, { run: 'server', port: 8080, open: false }],
    [['--version'], false, { run: 'version' }],
    [['--help'], false, { run: 'help' }],
    [['--port', '80'], false, { error: 'The port must be 1024-65535.' }],
    [['--port', 'x'], false, { error: 'The port must be 1024-65535.' }],
    [['--port'], false, { error: 'The port must be 1024-65535.' }],
    [['--host', '0.0.0.0'], false, { error: 'Unknown option. Run with --help.' }],
    [['--open=false'], true, { error: '--open takes no value.' }],
    [['--no-open=1'], true, { error: '--no-open takes no value.' }],
  ])('parses %j', (args, interactive, expected) => {
    expect(parseArgs(args, interactive)).toEqual(expected);
  });
});

describe('startServer', () => {
  let root: string;
  let home: string;
  let staticDir: string;
  let running: RunningServer;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'main-'));
    home = join(root, 'home');
    staticDir = join(root, 'dist');
    mkdirSync(staticDir);
    writeFileSync(join(staticDir, 'index.html'), '<p>app</p>');
    running = await startServer({ port: 0, home, open: false, staticDir });
  });

  afterAll(async () => {
    await running?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves /api and the app on localhost', async () => {
    const api = await get(running.port, '/api/providers', `localhost:${running.port}`);
    expect(api.status).toBe(200);
    expect(JSON.parse(api.body)).toMatchObject({ configured: false });
    expect(await get(running.port, '/chat/x')).toEqual({ status: 200, body: '<p>app</p>' });
  });

  it('refuses another Host with 421 before any route', async () => {
    const reply = await get(running.port, '/api/providers', `evil.example:${running.port}`);
    expect([reply.status, JSON.parse(reply.body)]).toEqual([421, { error: 'Unknown host' }]);
  });

  it('refuses a port in use with the message, and removes its lock', async () => {
    const otherHome = join(root, 'other');
    const error = await startServer({
      port: running.port,
      home: otherHome,
      open: false,
      staticDir,
    }).catch((e: Error) => e);
    expect(String(error)).toContain(
      `Port ${running.port} is in use. Local LLM UI or \`npm run dev\``
    );
    expect(existsSync(join(otherHome, '.local-llm-ui', 'server.lock'))).toBe(false);
  });

  it('close stops the api, then removes the lock', async () => {
    const otherHome = join(root, 'closing');
    const server = await startServer({ port: 0, home: otherHome, open: false, staticDir });
    expect(existsSync(join(otherHome, '.local-llm-ui', 'server.lock'))).toBe(true);
    apiClosed.mockClear();
    await server.close();
    expect(apiClosed).toHaveBeenCalledOnce();
    expect(existsSync(join(otherHome, '.local-llm-ui', 'server.lock'))).toBe(false);
    await expect(get(server.port, '/')).rejects.toThrow();
  });

  it('removes the lock and stops listening when the api fails to close', async () => {
    const otherHome = join(root, 'failing');
    const server = await startServer({ port: 0, home: otherHome, open: false, staticDir });
    apiClosed.mockImplementationOnce(() => {
      throw new Error('stuck');
    });
    await expect(server.close()).rejects.toThrow('stuck');
    expect(existsSync(join(otherHome, '.local-llm-ui', 'server.lock'))).toBe(false);
    await expect(get(server.port, '/')).rejects.toThrow();
  });
});
