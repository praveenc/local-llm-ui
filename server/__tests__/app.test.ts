// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type LocalApi, createLocalApi } from '../app.ts';

describe('createLocalApi', () => {
  let home: string;
  let api: LocalApi;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'local-api-'));
    api = createLocalApi({ home });
    server = createServer((req, res) =>
      api.handle(req, res, (err) => {
        res.statusCode = err ? 500 : 404;
        res.end(err ? 'error' : 'not handled');
      })
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await api.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(home, { recursive: true, force: true });
  });

  it('answers a route with the injected home (no providers.json: not configured)', async () => {
    const reply = await fetch(`${base}/api/providers`);
    expect(reply.status).toBe(200);
    expect(await reply.json()).toMatchObject({ configured: false });
  });

  it('runs the same-origin guard before the routes', async () => {
    const reply = await fetch(`${base}/api/providers`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' },
      body: '{}',
    });
    expect(reply.status).toBe(403);
  });

  it.each(['/index.html', '/api/ask-user/answer/x'])(
    'calls next for a path that no route serves: %s',
    async (path) => {
      const reply = await fetch(`${base}${path}`);
      expect([reply.status, await reply.text()]).toEqual([404, 'not handled']);
    }
  );
});
