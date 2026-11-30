// @vitest-environment node
// the chat route releases (session/close) a Kiro session that it loaded on every way out,
// not only after a prompt that ended normally.
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createServer, request as httpRequest } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

/** Can hold the next session/list of one folder (the chat's readStamp) */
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

const base = { history: [], seenMessages: 0, model: 'claude-fake-1' };

/** The proxy on the fake kiro-cli, and a session that one reply made and the route closed */
async function setup(env: Record<string, string> = {}, firstModel = base.model) {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'kiro-release-'));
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
      ...env,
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
  const handled: Promise<unknown>[] = [];
  const closed = { count: 0 };
  const server = createServer((req, res) => {
    res.on('close', () => (closed.count += 1));
    handled.push(Promise.resolve(proxy(req, res, () => res.end())));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kiro/chat`;
  cleanups.push(async () => {
    proxy.close();
    await agent.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });
  const chat = async (body: Record<string, unknown>) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, ...body }),
    });
    return (await res.text())
      .split('\n\n')
      .map((b) => b.trim())
      .filter((b) => b.startsWith('data: ') && b !== 'data: [DONE]')
      .map((b) => JSON.parse(b.slice(6)) as Record<string, unknown>);
  };
  const first = await chat({ prompt: 'one', model: firstModel });
  const id = (first.find((e) => 'session' in e)!.session as { id: string }).id;
  await vi.waitFor(async () =>
    expect(await readFile(logFile, 'utf8')).toMatch(/"method":"session\/close"/)
  );
  expect(agent.isLive(id)).toBe(false);
  const next = {
    sessionId: id,
    history: [
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'echo: one' },
    ],
    seenMessages: 2,
  };
  /** Waits until the route has finished every request */
  const settled = () => Promise.all(handled);
  return { agent, url, id, next, chat, settled, closed };
}

describe('the chat route releases the session on each way out', () => {
  it('after an option error', async () => {
    const c = await setup();
    const events = await c.chat({ ...c.next, model: 'gone-model', prompt: 'two' });
    await c.settled();
    expect(events.filter((e) => 'error' in e).map((e) => e.error)).toEqual([
      'Kiro does not offer the model gone-model any more. Select a different model.',
    ]);
    expect(c.agent.isLive(c.id), 'the session is still loaded in Kiro').toBe(false);
    expect(c.agent.isBusy(c.id), 'the session is still reserved').toBe(false);
    // The Kiro sessions list can open the session again: no busy answer (409)
    const open = await fetch(c.url.replace(/\/chat$/, '/sessions/open'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: c.id }),
    });
    expect(open.status).toBe(200);
  });

  it('after an error in the catch block (Kiro does not take the model)', async () => {
    const c = await setup({ FAKE_KIRO_STUCK_OPTION: 'model' }, 'auto');
    const events = await c.chat({ ...c.next, model: 'think-fake', prompt: 'two' });
    await c.settled();
    expect(events.filter((e) => 'error' in e).map((e) => e.error)).toEqual([
      'Kiro did not change model to think-fake',
    ]);
    expect(c.agent.isLive(c.id), 'the session is still loaded in Kiro').toBe(false);
    expect(c.agent.isBusy(c.id), 'the session is still reserved').toBe(false);
  });

  it('after a Stop while the route reads the session time', async () => {
    const c = await setup();
    let reached!: () => void;
    let release!: () => void;
    const atGate = new Promise<void>((r) => (reached = r));
    c.agent.gate = { reached, wait: new Promise<void>((r) => (release = r)) };
    const req = httpRequest(c.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    req.on('error', () => undefined);
    req.end(JSON.stringify({ ...base, ...c.next, prompt: 'two' }));
    await atGate;
    const before = c.closed.count;
    req.destroy();
    await vi.waitFor(() => expect(c.closed.count).toBe(before + 1));
    release();
    await c.settled();
    expect(c.agent.isLive(c.id), 'the session is still loaded in Kiro').toBe(false);
    expect(c.agent.isBusy(c.id), 'the session is still reserved').toBe(false);
  });

  it('after a request that waited while the first reply skipped the close', async () => {
    const c = await setup();
    // A: a reply that runs until Stop
    const stopA = new AbortController();
    const a = await fetch(c.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, ...c.next, prompt: 'WAIT' }),
      signal: stopA.signal,
    });
    const reader = a.body!.getReader();
    let seen = '';
    while (!seen.includes('"reasoning"'))
      seen += new TextDecoder().decode((await reader.read()).value);
    // B: the same chat in a second tab, with a model that Kiro no longer offers; B waits for A
    const original = c.agent.waitForIdle.bind(c.agent);
    let waiting!: () => void;
    const bWaits = new Promise<void>((r) => (waiting = r));
    vi.spyOn(c.agent, 'waitForIdle').mockImplementation((id, ms) => {
      waiting();
      return original(id, ms);
    });
    const b = c.chat({ ...c.next, model: 'gone-model', prompt: 'two' });
    await bWaits;
    // Stop A: A skips the close because B uses the session; then B fails on its option
    stopA.abort();
    await reader.cancel().catch(() => undefined);
    expect((await b).filter((e) => 'error' in e).map((e) => e.error)).toEqual([
      'Kiro does not offer the model gone-model any more. Select a different model.',
    ]);
    await c.settled();
    expect(c.agent.isLive(c.id), 'the session is still loaded in Kiro').toBe(false);
    expect(c.agent.isBusy(c.id), 'the session is still reserved').toBe(false);
  });
});
