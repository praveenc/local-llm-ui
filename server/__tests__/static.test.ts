// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createStaticHandler, securityHeaders } from '../static.ts';

describe('createStaticHandler', () => {
  let root: string;
  let server: Server;
  let port: number;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'static-'));
    // A secret next to dist/: a path that escapes dist/ would find it
    writeFileSync(join(root, 'package.json'), '{"secret":true}');
    mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(root, 'dist', 'index.html'), '<!doctype html><p>app</p>');
    writeFileSync(join(root, 'dist', 'assets', 'x.js'), 'export {};');
    writeFileSync(join(root, 'dist', 'favicon.svg'), '<svg/>');
    server = createServer(createStaticHandler(join(root, 'dist')));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  /** Sends the path as written (fetch would remove the dot segments) */
  const send = (path: string, method = 'GET') =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
      (resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, method, path }, (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        });
        req.on('error', reject);
        req.end();
      }
    );

  it.each(['/', '/assets/x.js'])('sends the security headers on %s', async (path) => {
    const { status, headers } = await send(path);
    expect(status).toBe(200);
    for (const [name, value] of Object.entries(securityHeaders)) {
      expect(headers[name.toLowerCase()]).toBe(value);
    }
  });

  it('serves index.html with no-cache and an asset as immutable', async () => {
    const page = await send('/');
    expect([page.headers['content-type'], page.headers['cache-control'], page.body]).toEqual([
      'text/html; charset=utf-8',
      'no-cache',
      '<!doctype html><p>app</p>',
    ]);
    const asset = await send('/assets/x.js');
    expect([asset.headers['content-type'], asset.headers['cache-control']]).toEqual([
      'text/javascript; charset=utf-8',
      'public, max-age=31536000, immutable',
    ]);
  });

  it.each(['/../package.json', '/%2e%2e/package.json', '/assets/..%2f..%2fpackage.json'])(
    'gives 404 for %s, which leaves dist/',
    async (path) => {
      const reply = await send(path);
      expect(reply.status).toBe(404);
      expect(reply.body).not.toContain('secret');
    }
  );

  it('sends index.html for an app route', async () => {
    const reply = await send('/chat/abc');
    expect([reply.status, reply.body]).toEqual([200, '<!doctype html><p>app</p>']);
  });

  it.each(['/missing.js', '/api/unknown', '/API/unknown'])(
    'gives 404 with no fallback for %s',
    async (path) => {
      expect((await send(path)).status).toBe(404);
    }
  );

  it('refuses a POST with 405', async () => {
    const reply = await send('/', 'POST');
    expect([reply.status, reply.headers.allow]).toEqual([405, 'GET, HEAD']);
  });

  it('answers HEAD with the headers and no body', async () => {
    const reply = await send('/favicon.svg', 'HEAD');
    expect([reply.status, reply.headers['content-type'], reply.body]).toEqual([
      200,
      'image/svg+xml',
      '',
    ]);
    expect(reply.headers['content-length']).toBe('6');
  });
});
