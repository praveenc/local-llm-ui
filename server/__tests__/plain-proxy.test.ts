// @vitest-environment node
import { type Server, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPlainProxy } from '../plain-proxy.ts';

const portOf = (server: Server) => (server.address() as AddressInfo).port;
const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return portOf(server);
};
const close = (server: Server) => new Promise((resolve) => server.close(resolve));

/** A server with the proxy; a request that the proxy does not take gets 404 'next' */
function proxyServer(target: string) {
  const proxy = createPlainProxy('/api/ollama', target, 'Ollama');
  return createServer((req, res) =>
    proxy(req, res, () => {
      res.statusCode = 404;
      res.end('next');
    })
  );
}

function send(port: number, method: string, path: string, body?: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('createPlainProxy', () => {
  let upstream: Server;
  let hits: { method?: string; url?: string; host?: string }[] = [];
  let proxy: Server;
  let port: number;

  beforeAll(async () => {
    upstream = createServer((req, res) => {
      hits.push({ method: req.method, url: req.url, host: req.headers.host });
      if (req.url === '/api/stream') {
        // A streamed answer in three parts, as Ollama streams /api/pull
        res.write('one ');
        setTimeout(() => res.write('two '), 30);
        setTimeout(() => res.end('three'), 60);
        return;
      }
      res.end('upstream');
    });
    const upstreamPort = await listen(upstream);
    proxy = proxyServer(`http://127.0.0.1:${upstreamPort}`);
    port = await listen(proxy);
  });

  beforeEach(() => {
    hits = [];
  });

  afterAll(async () => {
    await close(proxy);
    await close(upstream);
  });

  it.each([
    ['/api/ollama/api/tags', '/api/tags'],
    ['/api/ollama/api/tags?x=1', '/api/tags?x=1'],
    ['/api/ollama', '/'],
  ])('sends %s upstream as %s, with the Host of the upstream', async (path, upstreamPath) => {
    const reply = await send(port, 'GET', path);
    expect([reply.status, reply.body]).toEqual([200, 'upstream']);
    expect(hits).toEqual([
      { method: 'GET', url: upstreamPath, host: expect.stringMatching(/^127\.0\.0\.1:/) },
    ]);
  });

  it.each(['/api/ollama-aisdk/chat', '/api/ollamax', '/x/api/ollama/api/tags'])(
    'does not proxy %s',
    async (path) => {
      expect(await send(port, 'GET', path)).toEqual({ status: 404, body: 'next' });
      expect(hits).toEqual([]);
    }
  );

  it('forwards a small body', async () => {
    const reply = await send(port, 'POST', '/api/ollama/api/show', '{"model":"m"}');
    expect([reply.status, reply.body]).toEqual([200, 'upstream']);
    expect(hits.map((hit) => `${hit.method} ${hit.url}`)).toEqual(['POST /api/show']);
  });

  it('streams the answer', async () => {
    const reply = await send(port, 'GET', '/api/ollama/api/stream');
    expect([reply.status, reply.body]).toEqual([200, 'one two three']);
  });

  it('refuses a body over 16 KB with 413 and does not forward it', async () => {
    const reply = await send(port, 'POST', '/api/ollama/api/pull', 'x'.repeat(17 * 1024));
    expect(reply.status).toBe(413);
    expect(JSON.parse(reply.body)).toEqual({ error: 'Request body too large' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(hits).toEqual([]);
  });

  it('answers 502 when the upstream is not running', async () => {
    const down = createServer();
    const downPort = await listen(down);
    await close(down);
    const server = proxyServer(`http://127.0.0.1:${downPort}`);
    const serverPort = await listen(server);
    try {
      const reply = await send(serverPort, 'GET', '/api/ollama/api/tags');
      expect([reply.status, JSON.parse(reply.body)]).toEqual([
        502,
        { error: 'Ollama is not running' },
      ]);
    } finally {
      await close(server);
    }
  });
});
