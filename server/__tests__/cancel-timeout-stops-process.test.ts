// @vitest-environment node
// a cancel that kiro-cli ignores stops the whole shared process. A request that waited for
// the cancelled reply then goes on with no session.
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

/** A KiroAgent on the fake kiro-cli that ignores session/cancel */
async function setup() {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'kiro-cancel-stop-'));
  const home = path.join(root, 'home');
  await mkdir(home, { recursive: true });
  const binary = path.join(root, 'kiro-cli');
  await writeFile(
    binary,
    `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(FAKE).href)});\n`
  );
  await chmod(binary, 0o755);
  const environment: KiroEnvironment = {
    env: {
      HOME: home,
      PATH: '',
      LOCAL_LLM_UI_KIRO_CLI: binary,
      FAKE_KIRO_CHAT: '1',
      FAKE_KIRO_MODE: 'ignore-cancel',
    },
    home,
    platform: 'linux',
  };
  const agent = new KiroAgent({
    environment,
    stopTimings: { graceMs: 200, killMs: 1000 },
    timeouts: { cancelWait: 300 },
  });
  cleanups.push(async () => {
    await agent.stop();
    await rm(root, { recursive: true, force: true });
  });
  return { agent, environment };
}

describe('a cancel that Kiro ignores', () => {
  it('a second message that waited for the stopped reply gets an answer', async () => {
    const { agent, environment } = await setup();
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
      chatBusyWaitMs: 10_000,
    });
    const server = createServer((req, res) => void proxy(req, res, () => res.end()));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleanups.unshift(async () => {
      proxy.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kiro/chat`;
    const body = (extra: Record<string, unknown>) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history: [], seenMessages: 0, model: 'claude-fake-1', ...extra }),
    });
    const events = (t: string) =>
      t
        .split('\n\n')
        .map((x) => x.trim())
        .filter((x) => x.startsWith('data: ') && x !== 'data: [DONE]')
        .map((x) => JSON.parse(x.slice(6)) as Record<string, unknown>);

    // A: a reply that runs until Stop
    const stopA = new AbortController();
    const a = await fetch(url, { ...body({ prompt: 'WAIT' }), signal: stopA.signal });
    const reader = a.body!.getReader();
    let seen = '';
    while (!seen.includes('"reasoning"'))
      seen += new TextDecoder().decode((await reader.read()).value);
    const id = (events(seen).find((e) => 'session' in e)!.session as { id: string }).id;

    // B: the next message in the same chat waits for A
    const original = agent.waitForIdle.bind(agent);
    let waiting!: () => void;
    const bWaits = new Promise<void>((r) => (waiting = r));
    vi.spyOn(agent, 'waitForIdle').mockImplementation((sid, ms) => {
      waiting();
      return original(sid, ms);
    });
    const b = fetch(
      url,
      body({
        sessionId: id,
        history: [{ role: 'user', content: 'WAIT' }],
        seenMessages: 1,
        prompt: 'two',
      })
    ).then((r) => r.text());
    await bWaits;

    // Stop A: Kiro ignores the cancel, so the app stops the process after cancelWait
    stopA.abort();
    await reader.cancel().catch(() => undefined);
    const reply = events(await b);
    expect(reply.filter((e) => 'error' in e).map((e) => e.error)).toEqual([]);
    expect(
      reply
        .filter((e) => 'content' in e)
        .map((e) => e.content)
        .join('')
    ).toContain('two');
    // A cancel time-out stops and starts kiro-cli: slow on a busy computer
  }, 20_000);
});
