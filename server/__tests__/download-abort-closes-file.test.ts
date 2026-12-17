// @vitest-environment node
/**
 * A download that the client stops must close its file. Before, `pipe` left the read stream open,
 * so each stopped download kept a file descriptor.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { ReadStream } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { bytesToBase64 } from '../../src/utils/storageApi.ts';
import { type RunningServer, startServer } from '../main.ts';

const { streams, record } = vi.hoisted(() => ({
  streams: [] as ReadStream[],
  record: async (importOriginal: () => Promise<typeof import('node:fs')>) => {
    const fs = await importOriginal();
    return {
      ...fs,
      createReadStream: ((...args: Parameters<typeof fs.createReadStream>) => {
        const stream = fs.createReadStream(...args);
        streams.push(stream);
        return stream;
      }) as typeof fs.createReadStream,
    };
  },
}));
vi.mock('node:fs', record);
vi.mock('fs', record);

const SAME = { 'Sec-Fetch-Site': 'same-origin' };
const BIG = 4 * 1024 * 1024;

let root: string;
let running: RunningServer;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'download-abort-'));
  const staticDir = join(root, 'dist');
  mkdirSync(staticDir);
  writeFileSync(join(staticDir, 'index.html'), '<p>app</p>');
  writeFileSync(join(staticDir, 'big.bin'), Buffer.alloc(BIG));
  running = await startServer({ port: 0, home: join(root, 'home'), open: false, staticDir });
});
afterAll(async () => {
  await running?.close();
  rmSync(root, { recursive: true, force: true });
});

/** Starts a GET, waits for the headers, then drops the connection without reading the body */
const abortAfterHeaders = (path: string) =>
  new Promise<void>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: running.port, path, headers: SAME }, () => {
      req.destroy();
      resolve();
    });
    req.on('error', () => undefined);
    req.on('timeout', reject);
    req.end();
  });

it('closes the file of a static download that the client stops', async () => {
  streams.length = 0;
  await abortAfterHeaders('/big.bin');
  expect(streams).toHaveLength(1);
  await vi.waitFor(() => expect(streams[0].destroyed).toBe(true));
});

it('closes the file of a stored attachment that the client stops', async () => {
  const post = async (op: string, body: unknown) =>
    (
      await fetch(`http://127.0.0.1:${running.port}/api/storage/${op}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...SAME },
        body: JSON.stringify(body),
      })
    ).json() as Promise<Record<string, unknown>>;
  const { id } = (await post('conversations.create', {})) as { id: string };
  const message = (await post('messages.add', {
    input: {
      conversationId: id,
      role: 'user',
      content: 'see',
      createdAt: Date.now(),
      provider: 'bedrock',
      modelId: 'm',
      modelName: 'M',
    },
    files: [
      {
        name: 'big.pdf',
        format: 'pdf',
        mediaType: 'application/pdf',
        size: BIG,
        data: bytesToBase64(new Uint8Array(BIG)),
      },
    ],
  })) as { attachments: { id: string }[] };
  streams.length = 0;
  await abortAfterHeaders(`/api/storage/files/${message.attachments[0].id}`);
  expect(streams).toHaveLength(1);
  await vi.waitFor(() => expect(streams[0].destroyed).toBe(true));
});
