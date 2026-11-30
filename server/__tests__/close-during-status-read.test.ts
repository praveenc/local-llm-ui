// @vitest-environment node
// when the browser leaves while the chat route still reads the Kiro status, no prompt
// may run afterwards (the route attaches its `close` listener only after the status read).
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createServer, request as httpRequest } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, expect, it, vi } from 'vitest';

import type { KiroStatus } from '../../src/utils/kiroStatus.ts';
import { createKiroProxy } from '../kiro-proxy.ts';
import { KiroAgent } from '../kiro/agent.ts';
import type { KiroEnvironment } from '../kiro/binary.ts';

const FAKE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'fake-kiro-acp.mjs'
);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
  vi.restoreAllMocks();
});

it('a browser that leaves during the status read starts no prompt', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'kiro-status-close-'));
  const home = path.join(root, 'home');
  await mkdir(home, { recursive: true });
  const binary = path.join(root, 'kiro-cli');
  await writeFile(
    binary,
    `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(FAKE).href)});\n`
  );
  await chmod(binary, 0o755);
  const logFile = path.join(root, 'messages.log');
  const environment: KiroEnvironment = {
    env: {
      HOME: home,
      PATH: '',
      LOCAL_LLM_UI_KIRO_CLI: binary,
      FAKE_KIRO_LOG: logFile,
      FAKE_KIRO_CHAT: '1',
    },
    home,
    platform: 'linux',
  };
  const agent = new KiroAgent({ environment, stopTimings: { graceMs: 200, killMs: 1000 } });

  // The status read is slow (kiro-cli on a cache miss): it ends when the test says so
  let readStarted!: () => void;
  let finishRead!: (s: KiroStatus) => void;
  const reading = new Promise<void>((r) => (readStarted = r));
  const status = new Promise<KiroStatus>((r) => (finishRead = r));
  const reader = {
    read: () => {
      readStarted();
      return status;
    },
  };
  const proxy = createKiroProxy({ reader, environment, agent });
  let serverSawClose!: () => void;
  const closed = new Promise<void>((r) => (serverSawClose = r));
  let handled: Promise<unknown> | undefined;
  const server = createServer((req, res) => {
    res.on('close', () => serverSawClose());
    handled = Promise.resolve(proxy(req, res, () => res.end()));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(async () => {
    proxy.close();
    await agent.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });

  const req = httpRequest(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kiro/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }
  );
  req.on('error', () => undefined);
  req.end(
    JSON.stringify({ history: [], seenMessages: 0, model: 'claude-fake-1', prompt: 'hello' })
  );

  // The browser leaves while the status read runs
  await reading;
  req.destroy();
  await closed;
  finishRead({
    state: 'signed-in',
    path: 'kiro-cli',
    version: '3.6.1',
    account: { type: 'builder-id', email: 'you@example.com' },
  });

  // The route has finished with this request
  await handled;
  const methods = (await readFile(logFile, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((l) => String((JSON.parse(l) as { msg: { method?: string } }).msg.method));
  expect(methods.filter((m) => m === 'session/prompt')).toEqual([]);
  // The route returns after the status read: it starts no Kiro session at all
  expect(methods.filter((m) => m === 'session/new')).toEqual([]);
});
