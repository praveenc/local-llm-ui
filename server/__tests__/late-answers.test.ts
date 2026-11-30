// @vitest-environment node
// After an ACP request times out, the client drops the late answer, but the agent still
// did the work. The app's view of the sessions must not stay wrong.
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AcpAgent } from '../acp/agent.ts';
import type { AcpHarness, AgentErrorKind, SessionGuard } from '../acp/harness.ts';
import type { ConfigOption } from '../acp/types.ts';

// A tiny ACP agent: it holds session/load, a session/new after the first one, and
// set_config_option until it gets SIGUSR2. Then it answers them late and sends `_test/flushed`.
const FAKE = `
import { appendFileSync } from 'node:fs';
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const log = (m) => appendFileSync(process.env.LOG, JSON.stringify(m) + '\\n');
const options = (model) => [{ type: 'select', id: 'model', currentValue: model,
  options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }] }];
const held = [];
let n = 0;
process.on('SIGUSR2', () => {
  for (const answer of held.splice(0)) send(answer);
  send({ method: '_test/flushed', params: {} });
});
let buf = '';
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    log(msg);
    const { id, method, params } = msg;
    if (method === 'initialize')
      send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true,
        sessionCapabilities: { close: {}, list: {} } } } });
    else if (method === 'session/new') {
      n += 1;
      const answer = { id, result: { sessionId: 's' + n, configOptions: options('a') } };
      if (n === 1) send(answer); else held.push(answer);
    } else if (method === 'session/load') {
      const answer = { id, result: { configOptions: options('a') } };
      if (process.env.LOAD_NOW) send(answer); else held.push(answer);
    }
    else if (method === 'session/set_config_option')
      held.push({ id, result: { configOptions: options(params.value) } });
    else if (id !== undefined) send({ id, result: {} });
  }
});
`;

class TestError extends Error {
  readonly kind: AgentErrorKind;
  constructor(kind: AgentErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

let root: string;
const agents: AcpAgent<object>[] = [];
beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'late-answers-'));
  await writeFile(path.join(root, 'fake.mjs'), FAKE);
});
afterAll(() => rm(root, { recursive: true, force: true }));
afterEach(async () => {
  await Promise.all(agents.splice(0).map((a) => a.stop()));
  vi.restoreAllMocks();
});

let counter = 0;
function setup({
  loadSession = 100,
  loadNow = false,
  guard,
}: {
  loadSession?: number;
  /** The fake answers session/load at once */
  loadNow?: boolean;
  guard?: SessionGuard;
} = {}) {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const logFile = path.join(root, `log-${(counter += 1)}.jsonl`);
  const harness: AcpHarness<object> = {
    names: { agent: 'Test', cli: 'Test CLI', log: 'test' },
    launch: async () => ({
      command: process.execPath,
      args: [path.join(root, 'fake.mjs')],
      cwd: root,
      env: { PATH: '', LOG: logFile, ...(loadNow ? { LOAD_NOW: '1' } : {}) },
    }),
    workspaceDir: async () => root,
    signedOut: () => false,
    isSignedOutError: () => false,
    createError: (kind, message) => new TestError(kind, message),
    extensionMethods: [],
    sessionInfo: { fromUpdate: () => undefined, fromLoad: () => undefined },
    guard,
  };
  const agent = new AcpAgent(harness, {
    stopTimings: { graceMs: 200, killMs: 1000 },
    // Short timeouts for the test. The real ones are 30 s to 120 s.
    timeouts: { loadSession, newSession: 100, configOption: 100 },
  });
  agents.push(agent);
  /** The fake answers its held requests; resolves once the app has read those answers */
  const answerLate = async () => {
    const flushed = new Promise<void>((resolve) =>
      agent.onAgentNotification((method) => method === '_test/flushed' && resolve())
    );
    process.kill(agent.state().pid!, 'SIGUSR2');
    await flushed;
  };
  const sent = async (method: string) =>
    (await readFile(logFile, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { method?: string; params?: { sessionId?: string } })
      .filter((m) => m.method === method)
      .map((m) => m.params?.sessionId);
  return { agent, answerLate, sent };
}

describe('late answers after an ACP timeout', () => {
  it('a late session/load: the app closes the session or counts it as loaded', async () => {
    const c = setup();
    await c.agent.newSession();
    await expect(c.agent.ensureSession('old', root)).rejects.toThrow(/timed out|session\/load/);
    await c.answerLate();
    // Kiro now holds 'old' loaded
    await vi.waitFor(async () =>
      expect(
        c.agent.isLive('old') || (await c.sent('session/close')).includes('old'),
        'Kiro holds the session loaded; the app thinks it is not and never closes it'
      ).toBe(true)
    );
  });

  it('a late session/new on a busy process: the app closes or deletes the orphan session', async () => {
    const c = setup();
    await c.agent.newSession(); // s1 is live, so a timeout does not restart the process
    await expect(c.agent.newSession()).rejects.toThrow('Test is slow to open a chat. Try again.');
    await c.answerLate(); // Kiro made s2
    await vi.waitFor(async () =>
      expect(
        [...(await c.sent('session/close')), ...(await c.sent('session/delete'))],
        'session/close or session/delete of the orphan s2'
      ).toContain('s2')
    );
  });

  it('a late set_config_option: the app does not keep the old value as current', async () => {
    const c = setup();
    const { sessionId } = await c.agent.newSession();
    await expect(c.agent.setOption(sessionId, 'model', 'b')).rejects.toThrow(
      /timed out|set_config_option/
    );
    await c.answerLate(); // Kiro now uses model b
    const model = c.agent.configOptions(sessionId)?.find((o) => o.id === 'model')?.currentValue;
    expect(
      c.agent.isLive(sessionId) ? model : 'b (reloaded on next use)',
      "the app's model of the live session; Kiro uses b"
    ).toMatch(/^b/);
  });

  it('a late session/load of a replay: the app closes the session', async () => {
    const c = setup();
    await c.agent.newSession();
    await expect(c.agent.replaySession('old', root, () => undefined)).rejects.toThrow(
      /timed out|session\/load|did not answer/
    );
    await c.answerLate();
    await vi.waitFor(async () => expect(await c.sent('session/close')).toContain('old'));
  });

  it('a late session/load while a new load of the same session runs: the app does not close it', async () => {
    // A longer timeout: the second load must still wait when the fake answers
    const c = setup({ loadSession: 1000 });
    await c.agent.newSession();
    await expect(c.agent.ensureSession('old', root)).rejects.toThrow(/did not answer/);
    const again = c.agent.ensureSession('old', root);
    await vi.waitFor(async () => expect(await c.sent('session/load')).toHaveLength(2));
    await c.answerLate(); // answers both loads
    await again;
    expect(c.agent.isLive('old')).toBe(true);
    expect(await c.sent('session/close')).not.toContain('old');
  });

  it('a late set_config_option: the guard checks the late options', async () => {
    const checked: unknown[] = [];
    const guard: SessionGuard = {
      isLocked: () => false,
      afterOpen: async () => undefined,
      check: (_ctx, options: ConfigOption[]) => {
        checked.push(options.find((o) => o.id === 'model')?.currentValue);
        return undefined;
      },
      refused: () => new TestError('option', 'refused'),
    };
    const c = setup({ guard });
    const { sessionId } = await c.agent.newSession();
    await expect(c.agent.setOption(sessionId, 'model', 'b')).rejects.toThrow(
      /timed out|set_config_option/
    );
    await c.answerLate();
    expect(checked, 'the guard must see the options that Kiro uses now').toContain('b');
  });

  it('a late set_config_option after the session opened again: the new options stay', async () => {
    const c = setup({ loadNow: true });
    const { sessionId } = await c.agent.newSession();
    await expect(c.agent.setOption(sessionId, 'model', 'b')).rejects.toThrow(
      /timed out|set_config_option/
    );
    await c.agent.closeSession(sessionId);
    await c.agent.ensureSession(sessionId, root); // the new load says model a
    await c.answerLate(); // the answer for the closed session
    const model = c.agent.configOptions(sessionId)?.find((o) => o.id === 'model')?.currentValue;
    expect(model, 'the late answer of the closed session must not change the new load').toBe('a');
  });
});
