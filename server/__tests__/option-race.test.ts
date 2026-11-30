// @vitest-environment node
// two chat requests on one session are not serialized. B's model change passes the
// "no prompt runs" check, then lands while A's reply runs, so A's reply runs on B's model.
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, expect, it, vi } from 'vitest';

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

it("a model change from a second tab does not land during the first tab's reply", async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'kiro-option-race-'));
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
  const agent = new KiroAgent({ environment, stopTimings: { graceMs: 200, killMs: 1000 } });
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
  });
  const server = createServer((req, res) => void proxy(req, res, () => res.end()));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kiro/chat`;
  cleanups.push(async () => {
    proxy.close();
    await agent.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });
  const send = (extra: Record<string, unknown>, signal?: AbortSignal) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history: [], seenMessages: 0, model: 'claude-fake-1', ...extra }),
      signal,
    });

  const first = await (await send({ prompt: 'one' })).text();
  const id = /"session":\{"id":"(sess_[^"]+)"/.exec(first)![1];
  await vi.waitFor(async () =>
    expect(await readFile(logFile, 'utf8')).toMatch(/"method":"session\/close"/)
  );
  const next = {
    sessionId: id,
    history: [
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'echo: one' },
    ],
    seenMessages: 2,
  };

  // Hold B's set_config_option (model) after setOption has checked that no prompt runs
  const inner = agent as unknown as {
    setConfig: (gen: unknown, sid: string, configId: string, value: string) => Promise<unknown>;
  };
  const setConfig = inner.setConfig.bind(agent);
  let reached!: () => void;
  let release!: () => void;
  let changed!: () => void;
  const bAtGate = new Promise<void>((r) => (reached = r));
  const bGate = new Promise<void>((r) => (release = r));
  const bChanged = new Promise<void>((r) => (changed = r));
  inner.setConfig = async (gen, sid, configId, value) => {
    if (configId === 'model' && value === 'think-fake') {
      reached();
      await bGate;
      return setConfig(gen, sid, configId, value).finally(changed);
    }
    return setConfig(gen, sid, configId, value);
  };

  // Tab B: a new model for the same chat
  const b = send({ ...next, model: 'think-fake', prompt: 'two' }).then((r) => r.text());
  await bAtGate;

  // Record the model when A's prompt (WAIT) starts and when it ends
  const modelNow = () => agent.configOptions(id)?.find((o) => o.id === 'model')?.currentValue;
  const prompt = agent.prompt.bind(agent);
  let modelsOfA: unknown;
  let modelOfB: unknown;
  vi.spyOn(agent, 'prompt').mockImplementation(async (...args) => {
    const start = modelNow();
    if (JSON.stringify(args[1]).includes('two')) modelOfB = start;
    try {
      return await prompt(...args);
    } finally {
      if (JSON.stringify(args[1]).includes('WAIT')) modelsOfA = [start, modelNow()];
    }
  });

  // Tab A: a reply with the session's model that runs until Stop
  const stopA = new AbortController();
  const a = await send({ ...next, prompt: 'WAIT' }, stopA.signal);
  const reader = a.body!.getReader();
  let seen = '';
  while (!seen.includes('"reasoning"')) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += new TextDecoder().decode(value);
  }

  // B's change goes on; then A's reply ends (Stop) before the test waits for B
  release();
  await bChanged;
  stopA.abort();
  await reader.cancel().catch(() => undefined);
  await vi.waitFor(() => expect(agent.isBusy(id)).toBe(false));
  const replyOfB = await b;
  // A's prompt ran on the model that A asked for from start to end
  expect(modelsOfA).toEqual(['claude-fake-1', 'claude-fake-1']);
  // Tab A gets the busy text: its reply does not run on B's model
  expect(seen).toContain('Kiro is still answering in this chat');
  // B's change lands, and B's reply runs on B's model with no error
  expect(replyOfB).not.toContain('"error"');
  expect(modelOfB).toBe('think-fake');
});
