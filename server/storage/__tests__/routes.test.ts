// @vitest-environment node
/**
 * The storage routes through the standalone server (`startServer`): the host check (SEC-27), the
 * same-origin guard (SEC-13), the body limits (SEC-07), the parsers (SEC-22), and the file
 * headers (D2-7, SEC-28). The home folder is temporary.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bytesToBase64 } from '../../../src/utils/storageApi.ts';
import { type RunningServer, startServer } from '../../main.ts';
import { type Storage, createStorage } from '../index.ts';
import { createStorageRoutes } from '../routes.ts';

let root: string;
let running: RunningServer;
let base: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'storage-routes-'));
  const staticDir = join(root, 'dist');
  mkdirSync(staticDir);
  writeFileSync(join(staticDir, 'index.html'), '<p>app</p>');
  running = await startServer({ port: 0, home: join(root, 'home'), open: false, staticDir });
  base = `http://127.0.0.1:${running.port}`;
});
afterAll(async () => {
  await running?.close();
  rmSync(root, { recursive: true, force: true });
});

const SAME = { 'Sec-Fetch-Site': 'same-origin' };
const CROSS = { 'Sec-Fetch-Site': 'cross-site' };

const post = (op: string, body: unknown, headers: Record<string, string> = SAME) =>
  fetch(`${base}/api/storage/${op}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

/** A request with any Host header (fetch always sends the real one) */
const withHost = (method: string, path: string, host: string) =>
  new Promise<number>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: running.port, method, path, headers: { host, ...SAME } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }
    );
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });

const b64 = (text: string) => bytesToBase64(new TextEncoder().encode(text));
const PNG = bytesToBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));

async function chatWithFiles() {
  const conversation = (await (await post('conversations.create', {})).json()) as { id: string };
  const file = (name: string, mediaType: string, data: string) => ({
    name,
    format: name.split('.')[1],
    mediaType,
    size: 8,
    data,
  });
  const reply = await post('messages.add', {
    input: {
      conversationId: conversation.id,
      role: 'user',
      content: 'see',
      createdAt: Date.now(),
      provider: 'bedrock',
      modelId: 'm',
      modelName: 'M',
    },
    files: [
      file('a.png', 'image/png', PNG),
      file('b.svg', 'image/svg+xml', b64('<svg onload="alert(1)"/>')),
      file('c.html', 'text/html', b64('<script>alert(1)</script>')),
      file('d.bin', 'bad\r\ntype', b64('x')),
    ],
  });
  expect(reply.status).toBe(200);
  const message = (await reply.json()) as { attachments: { id: string }[] };
  return message.attachments.map((a) => a.id);
}

describe('POST /api/storage/<op>', () => {
  it('runs a read op and sends the result as JSON', async () => {
    const reply = await post('conversations.listActive', {});
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(await reply.json()).toEqual([]);
  });

  it('answers a parse failure with 400, naming the field and never the value', async () => {
    const reply = await post('conversations.rename', { id: 'bad id!', title: 'x' });
    expect(reply.status).toBe(400);
    expect(await reply.json()).toEqual({ error: 'id is not valid', code: 'invalid' });
    const notJson = await post('conversations.listActive', '{oops');
    expect([notJson.status, ((await notJson.json()) as { code: string }).code]).toEqual([
      400,
      'invalid',
    ]);
  });

  it('answers a failed op with its code and status', async () => {
    const reply = await post('messages.setFeedback', { id: 'gone', feedback: 'helpful' });
    expect(reply.status).toBe(404);
    expect(await reply.json()).toEqual({ error: 'Message not found', code: 'not-found' });
  });

  it('refuses another method with 405 and an unknown op with 404', async () => {
    const get = await fetch(`${base}/api/storage/conversations.listActive`, { headers: SAME });
    expect([get.status, get.headers.get('allow')]).toEqual([405, 'POST']);
    expect(await get.json()).toEqual({ error: 'Method not allowed', code: 'invalid' });
    expect((await post('conversations.drop', {})).status).toBe(404);
    expect((await post('toString', {})).status).toBe(404);
  });

  it('answers files over the limit of a message with 413 too-large', async () => {
    const reply = await post('messages.add', {
      input: {
        conversationId: 'c1',
        role: 'user',
        content: 'x',
        createdAt: Date.now(),
        provider: 'bedrock',
        modelId: 'm',
        modelName: 'M',
      },
      files: [
        {
          name: 'a.pdf',
          format: 'pdf',
          mediaType: 'application/pdf',
          size: 1,
          data: b64('x'.repeat(5 * 1024 * 1024)),
        },
      ],
    });
    expect(reply.status).toBe(413);
    expect(await reply.json()).toMatchObject({ code: 'too-large' });
  });

  it.each([
    ['conversations.listActive', 64 * 1024],
    ['messages.add', 11 * 1024 * 1024],
    ['import.batch', 12 * 1024 * 1024],
  ])('refuses a body over the limit of %s with 413', async (op, limit) => {
    const reply = await post(op, JSON.stringify({ pad: 'x'.repeat(limit) }));
    expect(reply.status).toBe(413);
  });

  it.each(['conversations.listActive', 'messages.add', 'import.batch'])(
    'refuses %s cross-site (403), as text (415), and with a forged Host (421)',
    async (op) => {
      expect((await post(op, {}, CROSS)).status).toBe(403);
      const text = await fetch(`${base}/api/storage/${op}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', ...SAME },
        body: '{}',
      });
      expect(text.status).toBe(415);
      expect(await withHost('POST', `/api/storage/${op}`, `evil.example:${running.port}`)).toBe(
        421
      );
    }
  );

  it('imports a batch', async () => {
    const reply = await post('import.batch', {
      prompts: [{ id: 'p1', name: 'P', content: 'x', category: 'c', createdAt: 1, updatedAt: 1 }],
    });
    expect(await reply.json()).toEqual({
      inserted: { conversations: 0, messages: 0, files: 0, prompts: 1 },
      skipped: [],
    });
  });
});

describe('GET /api/storage/files/<id>', () => {
  it('shows only the allowed images in place; SVG, HTML, and others are attachments', async () => {
    const [png, svg, html, other] = await chatWithFiles();
    const get = (id: string) => fetch(`${base}/api/storage/files/${id}`, { headers: SAME });

    const image = await get(png);
    expect(image.status).toBe(200);
    expect(Object.fromEntries(image.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': '8',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'private, max-age=31536000, immutable',
      'content-disposition': 'inline',
    });
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);

    for (const [id, type, name] of [
      [svg, 'image/svg+xml', 'b.svg'],
      [html, 'text/html', 'c.html'],
      [other, 'application/octet-stream', 'd.bin'],
    ]) {
      const reply = await get(id);
      expect(reply.headers.get('content-type')).toBe(type);
      expect(reply.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${name}`);
      expect(reply.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    }
  });

  it('answers 404 for no file and a bad id, 405 for POST, 403 cross-site, 421 forged Host', async () => {
    const [png] = await chatWithFiles();
    expect((await fetch(`${base}/api/storage/files/nope`, { headers: SAME })).status).toBe(404);
    expect((await fetch(`${base}/api/storage/files/..%2Fapp.db`, { headers: SAME })).status).toBe(
      404
    );
    expect((await fetch(`${base}/api/storage/files/%E0%A4%A`, { headers: SAME })).status).toBe(404);
    expect((await post(`files/${png}`, {})).status).toBe(405);
    expect((await fetch(`${base}/api/storage/files/${png}`, { headers: CROSS })).status).toBe(403);
    expect(await withHost('GET', `/api/storage/files/${png}`, 'evil.example')).toBe(421);
  });
});

describe('GET /api/storage/events', () => {
  it('sends each committed change, and ends when the server closes', async () => {
    const staticDir = join(root, 'dist');
    const server = await startServer({
      port: 0,
      home: join(root, 'events-home'),
      open: false,
      staticDir,
    });
    const url = `http://127.0.0.1:${server.port}/api/storage`;
    const events = await fetch(`${url}/events`, { headers: SAME });
    expect(events.headers.get('content-type')).toBe('text/event-stream');
    const reader = events.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (part: string) => {
      while (!text.includes(part)) {
        const { value, done } = await reader.read();
        if (done) return;
        text += decoder.decode(value);
      }
    };
    await readUntil(': connected');
    const created = (await (
      await fetch(`${url}/conversations.create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...SAME },
        body: '{}',
      })
    ).json()) as { id: string };
    await readUntil(created.id);
    expect(text).toContain(
      `data: ${JSON.stringify({ v: 1, kind: 'conversations', conversationId: created.id })}\n\n`
    );
    await server.close();
    // The stream ends: read returns done
    await readUntil('never sent');
    expect(text).not.toContain('never sent');
  });
});

describe('createStorageRoutes close', () => {
  it('stops the change listener of each stream at once, before the stream closes', async () => {
    const storage = createStorage({ memory: true });
    let listeners = 0;
    const counted: Storage = {
      ...storage,
      onChange(listener) {
        listeners++;
        const stop = storage.onChange(listener);
        return () => {
          listeners--;
          stop();
        };
      },
    };
    const routes = createStorageRoutes(counted);
    const server = createServer((req, res) => void routes(req, res, () => res.end()));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const events = await fetch(`http://127.0.0.1:${port}/api/storage/events`);
    await events.body!.getReader().read();
    expect(listeners).toBe(1);
    routes.close();
    // A change after close() must not write to the ended stream
    expect(listeners).toBe(0);
    storage.handle('conversations.create', {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    storage.close();
  });
});
