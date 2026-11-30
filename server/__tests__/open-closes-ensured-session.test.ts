// @vitest-environment node
// POST /api/kiro/sessions/open must not close a session that a chat request has opened
// for its prompt (after ensureSession, before session/prompt).
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, expect, it, vi } from 'vitest';

import type { ListSessionsParams } from '../acp/types.ts';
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

/** Holds the next session/list of one folder (the chat's readStamp) until `release` */
class GatedAgent extends KiroAgent {
  gate: { reached: () => void; wait: Promise<void> } | undefined;
  override async listSessions(params: ListSessionsParams = {}) {
    const gate = params.cwd ? this.gate : undefined;
    if (gate) {
      this.gate = undefined;
      gate.reached();
      await gate.wait;
    }
    return super.listSessions(params);
  }
}

it('a sessions/open between ensureSession and prompt does not break the chat', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'kiro-open-busy-'));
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
      FAKE_KIRO_SESSIONS: '1',
    },
    home,
    platform: 'linux',
  };
  const agent = new GatedAgent({ environment, stopTimings: { graceMs: 200, killMs: 1000 } });
  const proxy = createKiroProxy({
    reader: {
      read: async () => ({
        state: 'signed-in',
        path: 'kiro-cli',
        version: '3.6.1',
        account: { type: 'builder-id', email: 'you@example.com' },
      }),
    },
    environment,
    agent,
    stampWaitMs: 30_000,
  });
  const server = createServer((req, res) => void proxy(req, res, () => res.end()));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(async () => {
    proxy.close();
    await agent.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });
  const post = (route: string, body: unknown) =>
    fetch(`${url}/api/kiro/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const events = (text: string) =>
    text
      .split('\n\n')
      .map((b) => b.trim())
      .filter((b) => b.startsWith('data: ') && b !== 'data: [DONE]')
      .map((b) => JSON.parse(b.slice(6)) as Record<string, unknown>);
  const base = { history: [], seenMessages: 0, model: 'claude-fake-1' };

  // A first reply makes the session; the route closes it after the reply
  const first = events(await (await post('chat', { ...base, prompt: 'one' })).text());
  const id = (first.find((e) => 'session' in e)!.session as { id: string }).id;
  await vi.waitFor(async () =>
    expect(await readFile(logFile, 'utf8')).toMatch(/"method":"session\/close"/)
  );

  // The second message: hold it after ensureSession, in the readStamp list
  let reached!: () => void;
  let release!: () => void;
  const atGate = new Promise<void>((r) => (reached = r));
  agent.gate = { reached, wait: new Promise<void>((r) => (release = r)) };
  const second = post('chat', {
    ...base,
    sessionId: id,
    history: [
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'echo: one' },
    ],
    seenMessages: 2,
    prompt: 'two',
  }).then((r) => r.text());
  await atGate;
  expect(agent.isLive(id)).toBe(true);

  // Another tab opens the same session from the Kiro sessions list
  const open = await post('sessions/open', { sessionId: id });
  release();
  const reply = events(await second);

  // Either the open waits or says busy, or the chat still gets its answer. Never both broken.
  const errors = reply.filter((e) => 'error' in e).map((e) => e.error);
  expect({ open: open.status, errors }).toEqual({ open: 409, errors: [] });
});
