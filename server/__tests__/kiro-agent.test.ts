// @vitest-environment node
import { spawn } from 'child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionUpdate } from '../acp/types.ts';
import { createKiroProxy } from '../kiro-proxy.ts';
import {
  KiroAgent,
  KiroBusyError,
  KiroCancelTimeoutError,
  KiroCrashedError,
  KiroError,
  KiroNotInstalledError,
  KiroOptionError,
  KiroSessionError,
  KiroSignedOutError,
  getKiroAgent,
  optionIdForKind,
  shutdownKiroAgent,
} from '../kiro/agent.ts';
import type { KiroAgentOptions, PermissionEnd, PermissionQuestion } from '../kiro/agent.ts';
import type { KiroEnvironment } from '../kiro/binary.ts';
import { KIRO_FOLDER_UNAVAILABLE, KiroFolderError } from '../kiro/settings.ts';

const FAKE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'fake-kiro-acp.mjs'
);

let root: string;
let binary: string;
let counter = 0;
const agents: KiroAgent[] = [];

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'kiro-agent-test-'));
  binary = path.join(root, 'kiro-cli');
  // An absolute shebang: the fake runs without a shell and without PATH
  await writeFile(
    binary,
    `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(FAKE).href)});\n`
  );
  await chmod(binary, 0o755);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(async () => {
  await Promise.all(agents.splice(0).map((a) => a.stop()));
  vi.restoreAllMocks();
});

interface Case {
  agent: KiroAgent;
  dir: string;
  log(): Promise<{ pid: number; msg: Record<string, unknown> }[]>;
  pids(): Promise<{ pid: number; grandchild?: number }>;
}

async function caseDir() {
  counter += 1;
  const dir = path.join(root, `case-${counter}`);
  const home = path.join(dir, 'home');
  await mkdir(home, { recursive: true });
  const logFile = path.join(dir, 'messages.log');
  const pidsFile = path.join(dir, 'pids.json');
  const env = {
    HOME: home,
    PATH: '',
    LOCAL_LLM_UI_KIRO_CLI: binary,
    FAKE_KIRO_LOG: logFile,
    FAKE_KIRO_PIDS: pidsFile,
    FAKE_KIRO_STATE_DIR: dir,
  };
  return { dir, home, logFile, pidsFile, env };
}

async function setup(
  env: Record<string, string> = {},
  options: KiroAgentOptions = {}
): Promise<Case> {
  const { dir, home, logFile, pidsFile, env: base } = await caseDir();
  const agent = new KiroAgent({
    environment: {
      env: { ...base, ...env },
      home,
      platform: 'linux',
    },
    stopTimings: { graceMs: 200, killMs: 1000 },
    ...options,
    timeouts: { cancelWait: 2000, ...options.timeouts },
  });
  agents.push(agent);
  return {
    agent,
    dir,
    async log() {
      try {
        const text = await readFile(logFile, 'utf8');
        return text
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { pid: number; msg: Record<string, unknown> });
      } catch {
        return [];
      }
    },
    async pids() {
      return JSON.parse(await readFile(pidsFile, 'utf8')) as { pid: number; grandchild?: number };
    },
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

const text = (t: string) => [{ type: 'text' as const, text: t }];
const methods = (log: { msg: Record<string, unknown> }[]) =>
  log.map((l) => l.msg.method).filter(Boolean);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const collect = () => {
  const updates: SessionUpdate[] = [];
  return { updates, onUpdate: (u: SessionUpdate) => void updates.push(u) };
};

describe('KiroAgent start', () => {
  it('throws KiroSignedOutError when signed out and leaves no process', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'signed-out' });
    await expect(c.agent.newSession()).rejects.toBeInstanceOf(KiroSignedOutError);
    const { pid } = await c.pids();
    expect(alive(pid)).toBe(false);
    expect(c.agent.state().running).toBe(false);
    expect(methods(await c.log())).toEqual(['initialize']);
  });

  it('throws KiroNotInstalledError without a binary', async () => {
    const c = await setup({}, { resolveBinary: async () => null });
    await expect(c.agent.newSession()).rejects.toBeInstanceOf(KiroNotInstalledError);
  });

  it('shares one start between concurrent callers and creates the workspace folder', async () => {
    const workspaceDir = path.join(root, `ws-${counter + 1}`, 'kiro');
    const c = await setup({}, { workspaceDir });
    const sessions = await Promise.all([
      c.agent.newSession(),
      c.agent.newSession(),
      c.agent.newSession(),
    ]);
    expect(new Set(sessions.map((s) => s.sessionId)).size).toBe(3);
    const log = await c.log();
    expect(log.filter((l) => l.msg.method === 'initialize')).toHaveLength(1);
    expect(new Set(log.map((l) => l.pid)).size).toBe(1);
    expect((await stat(workspaceDir)).mode & 0o777).toBe(0o700);
    const init = log.find((l) => l.msg.method === 'initialize')!.msg.params;
    expect(init).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'local-llm-ui' },
    });
    const created = log.find((l) => l.msg.method === 'session/new')!.msg.params;
    expect(created).toEqual({ cwd: workspaceDir, mcpServers: [] });
  });

  it('retries session/new once on a new process after a timeout', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'hang-new' }, { timeouts: { newSession: 300 } });
    const { sessionId } = await c.agent.newSession();
    expect(sessionId).toMatch(/^sess_/);
    const log = await c.log();
    const pids = [...new Set(log.filter((l) => l.msg.method === 'initialize').map((l) => l.pid))];
    expect(pids).toHaveLength(2);
    expect(alive(pids[0])).toBe(false);
    expect(c.agent.state().pid).toBe(pids[1]);
  });
});

describe('KiroAgent folder for new chats (D6, SEC-21)', () => {
  const processCwd = (pid: number) => readlink(`/proc/${pid}/cwd`);

  it('starts new sessions in the stored folder and keeps the process in the default one', async () => {
    const chosen = path.join(root, `chosen-${counter + 1}`);
    await mkdir(chosen, { recursive: true });
    const settings = { workspaceDir: vi.fn(async () => chosen as string | undefined) };
    const c = await setup({}, { settings });
    const { sessionId } = await c.agent.newSession();
    const created = (await c.log()).find((l) => l.msg.method === 'session/new')!.msg.params;
    expect(created).toEqual({ cwd: chosen, mcpServers: [] });
    expect(settings.workspaceDir).toHaveBeenCalled();
    const home = path.join(c.dir, 'home');
    const defaultDir = path.join(home, '.local-llm-ui', 'kiro');
    expect((await stat(defaultDir)).mode & 0o777).toBe(0o700);
    if (process.platform === 'linux') {
      expect(await processCwd(c.agent.state().pid!)).toBe(defaultDir);
    }

    // A loaded session keeps its own folder, not the stored one
    const own = path.join(root, `own-${counter}`);
    await mkdir(own, { recursive: true });
    await c.agent.stop();
    await c.agent.ensureSession(sessionId, own);
    const load = (await c.log()).find((l) => l.msg.method === 'session/load')!.msg.params;
    expect(load).toMatchObject({ sessionId, cwd: own });
  });

  it('uses the default folder when no folder is stored', async () => {
    const settings = { workspaceDir: vi.fn(async () => undefined) };
    const c = await setup({}, { settings });
    await c.agent.newSession();
    const created = (await c.log()).find((l) => l.msg.method === 'session/new')!.msg.params;
    expect(created).toEqual({
      cwd: path.join(c.dir, 'home', '.local-llm-ui', 'kiro'),
      mcpServers: [],
    });
  });

  it('reads the settings file of the home folder by default', async () => {
    const { home } = await caseDir().then(async (d) => {
      const chosen = path.join(d.home, 'projects', 'demo');
      await mkdir(chosen, { recursive: true });
      await mkdir(path.join(d.home, '.local-llm-ui'), { recursive: true, mode: 0o700 });
      await writeFile(
        path.join(d.home, '.local-llm-ui', 'kiro-settings.json'),
        JSON.stringify({ workspaceDir: await realpath(chosen) }),
        { mode: 0o600 }
      );
      return d;
    });
    const agent = new KiroAgent({
      environment: {
        env: {
          HOME: home,
          PATH: '',
          LOCAL_LLM_UI_KIRO_CLI: binary,
          FAKE_KIRO_LOG: path.join(home, '..', 'messages.log'),
          FAKE_KIRO_PIDS: path.join(home, '..', 'pids.json'),
          FAKE_KIRO_STATE_DIR: path.join(home, '..'),
        },
        home,
        platform: 'linux',
      },
      stopTimings: { graceMs: 200, killMs: 1000 },
    });
    agents.push(agent);
    await agent.newSession();
    const log = (await readFile(path.join(home, '..', 'messages.log'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { msg: Record<string, unknown> });
    const created = log.find((l) => l.msg.method === 'session/new')!.msg.params;
    expect(created).toEqual({
      cwd: await realpath(path.join(home, 'projects', 'demo')),
      mcpServers: [],
    });
  });

  it('fails a new session with the plain message when the stored folder is gone', async () => {
    const settings = {
      workspaceDir: vi.fn(async (): Promise<string | undefined> => {
        throw new KiroFolderError(KIRO_FOLDER_UNAVAILABLE);
      }),
    };
    const c = await setup({}, { settings });
    await expect(c.agent.newSession()).rejects.toThrow(KIRO_FOLDER_UNAVAILABLE);
    expect(methods(await c.log())).not.toContain('session/new');
  });
});

describe('KiroAgent sessions', () => {
  it("keeps Kiro's own defaults in a new session: no option is set (D17)", async () => {
    const c = await setup();
    const { sessionId, configOptions } = await c.agent.newSession();
    expect(configOptions.find((o) => o.id === 'autopilot')?.currentValue).toBe('on');
    expect(c.agent.configOptions(sessionId)?.find((o) => o.id === 'autopilot')?.currentValue).toBe(
      'on'
    );
    expect(methods(await c.log())).not.toContain('session/set_config_option');
  });

  it('sets only listed options and values, and checks the value read back', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    await expect(c.agent.setOption(sessionId, 'nope', 'x')).rejects.toBeInstanceOf(KiroOptionError);
    await expect(c.agent.setOption(sessionId, 'model', 'gpt-0')).rejects.toBeInstanceOf(
      KiroOptionError
    );
    await expect(c.agent.setOption(sessionId, 'model', 'stuck-model')).rejects.toBeInstanceOf(
      KiroOptionError
    );
    const options = await c.agent.setOption(sessionId, 'model', 'claude-fake-1');
    expect(options.find((o) => o.id === 'model')?.currentValue).toBe('claude-fake-1');
    const sets = (await c.log()).filter((l) => l.msg.method === 'session/set_config_option');
    // stuck-model, claude-fake-1: the invalid ones were never sent
    expect(sets.map((s) => (s.msg.params as { value: string }).value)).toEqual([
      'stuck-model',
      'claude-fake-1',
    ]);
  });

  it('holds two sessions on one process and routes concurrent replies', async () => {
    const c = await setup();
    const a = await c.agent.newSession();
    const b = await c.agent.newSession();
    expect(c.agent.state()).toMatchObject({ running: true, liveSessions: 2 });
    const ua = collect();
    const ub = collect();
    const [ra, rb] = await Promise.all([
      c.agent.prompt(a.sessionId, text('SLOW alpha'), { onUpdate: ua.onUpdate }),
      c.agent.prompt(b.sessionId, text('SLOW beta'), { onUpdate: ub.onUpdate }),
    ]);
    expect([ra, rb]).toEqual(['end_turn', 'end_turn']);
    const reply = (u: SessionUpdate[], kind: string) =>
      u
        .filter((x) => x.sessionUpdate === kind)
        .map((x) => (x as { content: { text: string } }).content.text)
        .join('');
    expect(reply(ua.updates, 'agent_message_chunk')).toBe('echo: SLOW alpha');
    expect(reply(ub.updates, 'agent_message_chunk')).toBe('echo: SLOW beta');
    expect(reply(ua.updates, 'agent_thought_chunk')).toBe(`thinking about ${a.sessionId}`);
    expect(reply(ub.updates, 'agent_thought_chunk')).toBe(`thinking about ${b.sessionId}`);
    const kinds = ua.updates
      .filter((u) => u.sessionUpdate === 'session_info_update')
      .map((u) => (u._meta as { kiro: { kind: string } }).kiro.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['turn_completion', 'context_usage', 'focus_update'])
    );
    expect(new Set((await c.log()).map((l) => l.pid)).size).toBe(1);
  });

  it('allows one prompt per session, and cancel ends it with cancelled', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const first = c.agent.prompt(sessionId, text('WAIT'), collect());
    await expect(c.agent.prompt(sessionId, text('again'), collect())).rejects.toBeInstanceOf(
      KiroBusyError
    );
    await sleep(30);
    await c.agent.cancel(sessionId);
    expect(await first).toBe('cancelled');
    expect(methods(await c.log())).toContain('session/cancel');
    // The session can answer again
    expect(await c.agent.prompt(sessionId, text('hi'), collect())).toBe('end_turn');
  });

  it('cancels when the signal aborts', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const controller = new AbortController();
    const reply = c.agent.prompt(sessionId, text('WAIT'), {
      ...collect(),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    expect(await reply).toBe('cancelled');
  });

  it('rejects a prompt on a session that is not live', async () => {
    const c = await setup();
    await expect(c.agent.prompt('sess_x', text('hi'), collect())).rejects.toBeInstanceOf(
      KiroSessionError
    );
  });

  it('deletes a session', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    await c.agent.deleteSession(sessionId);
    expect(c.agent.isLive(sessionId)).toBe(false);
    expect(methods(await c.log())).toContain('session/delete');
  });
});

describe('KiroAgent permissions', () => {
  const answers = async (c: Case) =>
    (await c.log())
      .filter((l) => l.msg.method === undefined && l.msg.id !== undefined)
      .map((l) => l.msg.result);
  const toolStatus = (updates: SessionUpdate[]) =>
    updates.find((u) => u.sessionUpdate === 'tool_call_update')?.status;

  it('denies by default with the reject_once option', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const u = collect();
    expect(await c.agent.prompt(sessionId, text('TOOL'), u)).toBe('end_turn');
    expect(await answers(c)).toEqual([{ outcome: { outcome: 'selected', optionId: 'o2' } }]);
    expect(toolStatus(u.updates)).toBe('failed');
  });

  it('chooses the option by kind', async () => {
    const handler = vi.fn(({ request }) => ({ optionId: optionIdForKind(request, 'allow_once')! }));
    const c = await setup({}, { permissionHandler: handler });
    const { sessionId } = await c.agent.newSession();
    const u = collect();
    await c.agent.prompt(sessionId, text('TOOL'), u);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId, signal: expect.any(AbortSignal) })
    );
    expect(await answers(c)).toEqual([{ outcome: { outcome: 'selected', optionId: 'o3' } }]);
    expect(toolStatus(u.updates)).toBe('completed');
  });

  it('denies when the handler throws or names an unknown option', async () => {
    let call = 0;
    const c = await setup(
      {},
      {
        permissionHandler: () => {
          call += 1;
          if (call === 1) throw new Error('boom');
          return { optionId: 'not-listed' };
        },
      }
    );
    const { sessionId } = await c.agent.newSession();
    await c.agent.prompt(sessionId, text('TOOL'), collect());
    await c.agent.prompt(sessionId, text('TOOL'), collect());
    expect(await answers(c)).toEqual([
      { outcome: { outcome: 'selected', optionId: 'o2' } },
      { outcome: { outcome: 'selected', optionId: 'o2' } },
    ]);
  });

  it('answers cancelled when the prompt is cancelled while the handler waits', async () => {
    let asked = false;
    const c = await setup(
      {},
      {
        permissionHandler: ({ signal }) =>
          new Promise((resolve) => {
            asked = true;
            signal.addEventListener('abort', () => resolve({ optionId: 'o3' }));
          }),
      }
    );
    const { sessionId } = await c.agent.newSession();
    const reply = c.agent.prompt(sessionId, text('TOOL'), collect());
    // The question must be open before the cancel
    await vi.waitFor(() => expect(asked).toBe(true), { timeout: 4000 });
    await c.agent.cancel(sessionId);
    expect(await reply).toBe('cancelled');
    expect(await answers(c)).toEqual([{ outcome: { outcome: 'cancelled' } }]);
  });
});

describe('KiroAgent failures and stop', () => {
  it('stops the process when cancel is ignored, then reloads the session', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'ignore-cancel' }, { timeouts: { cancelWait: 200 } });
    const { sessionId } = await c.agent.newSession();
    const firstPid = c.agent.state().pid!;
    const reply = c.agent.prompt(sessionId, text('WAIT'), collect());
    const result = reply.catch((e: unknown) => e);
    await sleep(30);
    await c.agent.cancel(sessionId);
    expect(await result).toBeInstanceOf(KiroCancelTimeoutError);
    expect(c.agent.state().running).toBe(false);
    expect(alive(firstPid)).toBe(false);
    await c.agent.ensureSession(sessionId, c.dir);
    expect(c.agent.state().pid).not.toBe(firstPid);
    const load = (await c.log()).find((l) => l.msg.method === 'session/load');
    expect(load?.msg.params).toEqual({
      sessionId,
      cwd: c.dir,
      mcpServers: [],
      _meta: { kiro: { noReplay: true } },
    });
    // A live session needs no load
    await c.agent.ensureSession(sessionId, c.dir);
    expect(methods(await c.log()).filter((m) => m === 'session/load')).toHaveLength(1);
  });

  it('rejects with KiroCrashedError when Kiro exits during a reply, then loads again', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'crash-on-prompt' });
    const { sessionId } = await c.agent.newSession();
    await c.agent.setOption(sessionId, 'model', 'claude-fake-1');
    const firstPid = c.agent.state().pid!;
    const u = collect();
    await expect(c.agent.prompt(sessionId, text('hi'), u)).rejects.toBeInstanceOf(KiroCrashedError);
    expect(u.updates.length).toBeGreaterThan(0);
    expect(c.agent.isLive(sessionId)).toBe(false);
    await vi.waitFor(() => expect(c.agent.state().lastExit?.code).toBe(3), { timeout: 4000 });
    await c.agent.ensureSession(sessionId, c.dir);
    expect(c.agent.state().pid).not.toBe(firstPid);
    // The model that the user set comes back after the load
    expect(c.agent.configOptions(sessionId)?.find((o) => o.id === 'model')?.currentValue).toBe(
      'claude-fake-1'
    );
  });

  it('stops when idle and starts a new process on the next use', async () => {
    const c = await setup({}, { idleMs: 150 });
    await c.agent.newSession();
    const firstPid = c.agent.state().pid!;
    await vi.waitFor(() => expect(alive(firstPid)).toBe(false), { timeout: 3000 });
    expect(c.agent.state()).toMatchObject({ running: false, liveSessions: 0 });
    await c.agent.newSession();
    expect(c.agent.state().pid).not.toBe(firstPid);
  });

  it('does not stop for idle while a reply runs', async () => {
    const c = await setup({}, { idleMs: 100 });
    const { sessionId } = await c.agent.newSession();
    const reply = c.agent.prompt(sessionId, text('WAIT'), collect());
    await sleep(300);
    expect(c.agent.state().running).toBe(true);
    await c.agent.cancel(sessionId);
    expect(await reply).toBe('cancelled');
  });

  it('stop() ends the child and a grandchild in its own process group', async () => {
    const c = await setup({ FAKE_KIRO_SPAWN_GRANDCHILD: '1' });
    await c.agent.newSession();
    const { pid, grandchild } = await c.pids();
    expect(grandchild).toBeGreaterThan(0);
    expect(alive(pid)).toBe(true);
    expect(alive(grandchild!)).toBe(true);
    await c.agent.stop();
    await c.agent.stop();
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    expect(() => process.kill(grandchild!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    // The grace time starts before the process snapshot (`ps`), so on a busy host the child can
    // get SIGTERM before it exits by itself: either way it stopped
    const { running, lastExit } = c.agent.state();
    expect(running).toBe(false);
    expect(
      lastExit?.code === 0 || lastExit?.signal === 'SIGTERM' || lastExit?.signal === 'SIGKILL'
    ).toBe(true);
  });
});

const SIGNAL_SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'kiro-agent-signal.ts'
);

const waitGone = (pid: number, timeout = 3000) =>
  vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout, interval: 25 });
const autopilot = (c: Case, sessionId: string) =>
  c.agent.configOptions(sessionId)?.find((o) => o.id === 'autopilot')?.currentValue;
const configSets = async (c: Case) =>
  (await c.log())
    .filter((l) => l.msg.method === 'session/set_config_option')
    .map((l) => l.msg.params as { configId: string; value: string });

describe('KiroAgent review fixes', () => {
  // M1
  it('stops the recorded process groups after a crash', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'crash-on-prompt', FAKE_KIRO_SPAWN_GRANDCHILD: '1' });
    const { sessionId } = await c.agent.newSession();
    const { pid, grandchild } = await c.pids();
    expect(alive(grandchild!)).toBe(true);
    await expect(c.agent.prompt(sessionId, text('hi'), collect())).rejects.toBeInstanceOf(
      KiroCrashedError
    );
    await waitGone(pid);
    await waitGone(grandchild!);
  });

  it('has no option lock: Kiro owns Autopilot and the agent mode (D17)', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const options = await c.agent.setOption(sessionId, 'autopilot', 'off');
    expect(options.find((o) => o.id === 'autopilot')?.currentValue).toBe('off');
    expect((await configSets(c)).map((p) => [p.configId, p.value])).toEqual([['autopilot', 'off']]);
  });

  // M3
  it('answers cancelled at once on cancel when the handler never answers', async () => {
    let asked = false;
    const c = await setup(
      {},
      {
        permissionHandler: () => {
          asked = true;
          return new Promise(() => undefined);
        },
        // "At once" is measured against this wait, which a busy host does not reach
        timeouts: { cancelWait: 20_000 },
      }
    );
    const { sessionId } = await c.agent.newSession();
    const pid = c.agent.state().pid;
    const reply = c.agent.prompt(sessionId, text('TOOL'), collect());
    // The question must be open before the cancel
    await vi.waitFor(() => expect(asked).toBe(true), { timeout: 4000 });
    const start = Date.now();
    await c.agent.cancel(sessionId);
    expect(await reply).toBe('cancelled');
    expect(Date.now() - start).toBeLessThan(4000);
    expect(c.agent.state()).toMatchObject({ running: true, pid });
    const answers = (await c.log())
      .filter((l) => l.msg.method === undefined && l.msg.id !== undefined)
      .map((l) => l.msg.result);
    expect(answers).toEqual([{ outcome: { outcome: 'cancelled' } }]);
  });

  it('answers reject_once when the handler does not answer in time', async () => {
    const c = await setup(
      {},
      { permissionHandler: () => new Promise(() => undefined), permissionTimeoutMs: 200 }
    );
    const { sessionId } = await c.agent.newSession();
    const u = collect();
    expect(await c.agent.prompt(sessionId, text('TOOL'), u)).toBe('end_turn');
    const answers = (await c.log())
      .filter((l) => l.msg.method === undefined && l.msg.id !== undefined)
      .map((l) => l.msg.result);
    expect(answers).toEqual([{ outcome: { outcome: 'selected', optionId: 'o2' } }]);
    expect(u.updates.find((x) => x.sessionUpdate === 'tool_call_update')?.status).toBe('failed');
  });

  // M4
  it('does not restart for a slow session/new while another session is live', async () => {
    const c = await setup(
      { FAKE_KIRO_MODE: 'hang-new', FAKE_KIRO_HANG_NEW_AT: '2' },
      { timeouts: { newSession: 300 } }
    );
    const first = await c.agent.newSession();
    const pid = c.agent.state().pid;
    await expect(c.agent.newSession()).rejects.toThrow(
      new KiroSessionError('Kiro is slow to open a chat. Try again.')
    );
    expect(c.agent.state().pid).toBe(pid);
    expect(c.agent.isLive(first.sessionId)).toBe(true);
    expect(methods(await c.log()).filter((m) => m === 'initialize')).toHaveLength(1);
  });

  // M5
  it('kills Kiro and its groups when the app gets SIGINT', async () => {
    const { home, env, pidsFile } = await caseDir();
    const child = spawn(process.execPath, ['--experimental-strip-types', SIGNAL_SCRIPT], {
      // The app needs PATH for `ps`
      env: { ...env, HOME: home, PATH: process.env.PATH ?? '', FAKE_KIRO_SPAWN_GRANDCHILD: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = new Promise<NodeJS.Signals | null>((resolve) =>
      child.once('exit', (_code, signal) => resolve(signal))
    );
    try {
      await new Promise<void>((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString();
          if (out.includes('ready')) resolve();
        });
        child.once('exit', () => reject(new Error('the child ended before it was ready')));
      });
      const { pid, grandchild } = JSON.parse(await readFile(pidsFile, 'utf8')) as {
        pid: number;
        grandchild: number;
      };
      expect(alive(pid)).toBe(true);
      expect(alive(grandchild)).toBe(true);
      child.kill('SIGINT');
      expect(await exited).toBe('SIGINT');
      await waitGone(pid);
      await waitGone(grandchild);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  });

  // minor: stop() and close()
  it('stop() during a session/new retry leaves no process', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'hang-new' }, { timeouts: { newSession: 300 } });
    const created = c.agent.newSession().catch((e: unknown) => e);
    // The start and the first session/new can take more than a second on a busy host
    await vi.waitFor(() => readFile(path.join(c.dir, 'hung-once'), 'utf8'), { timeout: 4000 });
    await sleep(320);
    await c.agent.stop();
    await created;
    await sleep(100);
    expect(c.agent.state().running).toBe(false);
    const pids = [...new Set((await c.log()).map((l) => l.pid))];
    for (const pid of pids) expect(alive(pid)).toBe(false);
  });

  it('close() and shutdownKiroAgent() stop for good', async () => {
    const c = await setup();
    await c.agent.newSession();
    const pid = c.agent.state().pid!;
    await c.agent.close();
    expect(alive(pid)).toBe(false);
    await expect(c.agent.newSession()).rejects.toThrow(new KiroError('Kiro is stopping'));

    const shared = getKiroAgent();
    await shutdownKiroAgent();
    await expect(shared.newSession()).rejects.toThrow(new KiroError('Kiro is stopping'));
    // A new server in the same process gets a new agent
    expect(getKiroAgent()).not.toBe(shared);
    await shutdownKiroAgent();
  });

  // minor: workspace folder
  it('sets mode 0700 on an existing workspace folder', async () => {
    const workspaceDir = path.join(root, `ws-open-${counter + 1}`);
    await mkdir(workspaceDir, { recursive: true, mode: 0o755 });
    await chmod(workspaceDir, 0o755);
    const c = await setup({}, { workspaceDir });
    await c.agent.newSession();
    const info = await stat(workspaceDir);
    expect(info.mode & 0o777).toBe(0o700);
    expect(info.uid).toBe(process.getuid?.());
  });

  it('follows a symlinked workspace folder but keeps the mode of its target (D28)', async () => {
    const target = path.join(root, `ws-target-${counter + 1}`);
    await mkdir(target, { recursive: true });
    await chmod(target, 0o755);
    const workspaceDir = path.join(root, `ws-link-${counter + 1}`);
    await symlink(target, workspaceDir);
    const c = await setup({}, { workspaceDir });
    await c.agent.newSession();
    expect((await stat(target)).mode & 0o777).toBe(0o755);
    const created = (await c.log()).find((l) => l.msg.method === 'session/new')!.msg.params;
    expect(created).toEqual({ cwd: workspaceDir, mcpServers: [] });
  });

  it('keeps the mode of a symlinked ~/.local-llm-ui and makes kiro in it with 0700', async () => {
    const d = await caseDir();
    const target = path.join(d.home, 'dotfiles', 'lli');
    await mkdir(target, { recursive: true });
    await chmod(target, 0o755);
    await symlink(target, path.join(d.home, '.local-llm-ui'));
    const agent = new KiroAgent({
      environment: { env: d.env, home: d.home, platform: 'linux' },
      settings: { workspaceDir: async () => undefined },
      stopTimings: { graceMs: 200, killMs: 1000 },
    });
    agents.push(agent);
    await agent.newSession();
    expect((await stat(target)).mode & 0o777).toBe(0o755);
    expect((await stat(path.join(target, 'kiro'))).mode & 0o777).toBe(0o700);
  });

  it('fails with an error, not a crash, for a dangling workspace folder link (D28)', async () => {
    const workspaceDir = path.join(root, `ws-dangling-${counter + 1}`);
    await symlink(path.join(root, `ws-missing-${counter + 1}`), workspaceDir);
    const c = await setup({}, { workspaceDir });
    await expect(c.agent.newSession()).rejects.toThrow();
    expect(c.agent.state().pid).toBeUndefined();
    expect(await c.log()).toEqual([]);
  });

  it('fails for a workspace folder that is a file, and the error names the folder (terminal only)', async () => {
    const workspaceDir = path.join(root, `ws-file-${counter + 1}`);
    await writeFile(workspaceDir, 'x');
    const c = await setup({}, { workspaceDir });
    await expect(c.agent.newSession()).rejects.toThrow(workspaceDir);
    expect(c.agent.state().pid).toBeUndefined();
  });

  it('uses the folder saved through a proxy with the same environment (S11)', async () => {
    const d = await caseDir();
    const chosen = path.join(d.home, 'projects', 'demo');
    await mkdir(chosen, { recursive: true });
    const environment: KiroEnvironment = { env: d.env, home: d.home, platform: 'linux' };
    const agent = new KiroAgent({ environment, stopTimings: { graceMs: 200, killMs: 1000 } });
    agents.push(agent);
    // The agent reads the setting first: the default folder, cached
    await agent.newSession();
    const proxy = createKiroProxy({
      environment,
      agent,
      reader: { read: async () => ({ state: 'not-installed' }) },
    });
    const server = createServer((req, res) => void proxy(req, res, () => res.end()));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/kiro/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceDir: '~/projects/demo' }),
      });
      expect(res.status).toBe(200);
    } finally {
      proxy.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await agent.newSession();
    const created = (await readFile(d.logFile, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { msg: Record<string, unknown> })
      .filter((l) => l.msg.method === 'session/new')
      .map((l) => l.msg.params);
    expect(created).toEqual([
      { cwd: path.join(d.home, '.local-llm-ui', 'kiro'), mcpServers: [] },
      { cwd: await realpath(chosen), mcpServers: [] },
    ]);
  });

  // minor: ensureSession
  it('ensureSession on a live session refreshes the idle timer', async () => {
    // A delay that no other timer uses marks the idle timer; no wait depends on the host's load
    const idleMs = 987_654;
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const idleTimers = () =>
      setSpy.mock.calls.flatMap((call, i) =>
        call[1] === idleMs ? [setSpy.mock.results[i]?.value as NodeJS.Timeout] : []
      );
    const c = await setup({}, { idleMs });
    const { sessionId } = await c.agent.newSession();
    const pid = c.agent.state().pid;
    const before = idleTimers();
    expect(before.length).toBeGreaterThan(0);
    await c.agent.ensureSession(sessionId, c.dir);
    const after = idleTimers();
    // The old timer is cleared and a new one starts
    expect(after.length).toBeGreaterThan(before.length);
    expect(clearSpy).toHaveBeenCalledWith(before.at(-1));
    expect(after.at(-1)).not.toBe(before.at(-1));
    expect(c.agent.state().pid).toBe(pid);
    expect(await c.agent.prompt(sessionId, text('hi'), collect())).toBe('end_turn');
  });

  it('shares one session/load between concurrent ensureSession calls', async () => {
    const c = await setup();
    await Promise.all([
      c.agent.ensureSession('sess_a', c.dir),
      c.agent.ensureSession('sess_a', c.dir),
      c.agent.ensureSession('sess_a', c.dir),
    ]);
    expect(methods(await c.log()).filter((m) => m === 'session/load')).toHaveLength(1);
    expect(c.agent.isLive('sess_a')).toBe(true);
  });

  it('deleteSession throws KiroBusyError while that session answers', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const reply = c.agent.prompt(sessionId, text('WAIT'), collect());
    await expect(c.agent.deleteSession(sessionId)).rejects.toBeInstanceOf(KiroBusyError);
    await c.agent.cancel(sessionId);
    expect(await reply).toBe('cancelled');
    expect(methods(await c.log())).not.toContain('session/delete');
  });

  it('isBusy, waitForIdle, and setOption while a reply runs or is cancelling', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    expect(c.agent.isBusy(sessionId)).toBe(false);
    expect(await c.agent.waitForIdle(sessionId, 10)).toBe(true);
    const reply = c.agent.prompt(sessionId, text('WAIT'), collect());
    expect(c.agent.isBusy(sessionId)).toBe(true);
    await expect(c.agent.setOption(sessionId, 'model', 'claude-fake-1')).rejects.toBeInstanceOf(
      KiroBusyError
    );
    expect(await c.agent.waitForIdle(sessionId, 50)).toBe(false);
    // A cancel that is ending still counts as busy until the reply ends
    void c.agent.cancel(sessionId);
    expect(c.agent.isBusy(sessionId)).toBe(true);
    expect(await c.agent.waitForIdle(sessionId, 2000)).toBe(true);
    expect(await reply).toBe('cancelled');
    expect(c.agent.isBusy(sessionId)).toBe(false);
    await c.agent.setOption(sessionId, 'model', 'claude-fake-1');
  });

  it('reserve makes a session busy until each release, and replaySession refuses it', async () => {
    const c = await setup();
    const { sessionId, cwd } = await c.agent.newSession();
    c.agent.reserve(sessionId);
    c.agent.reserve(sessionId);
    expect(c.agent.isBusy(sessionId)).toBe(true);
    // No prompt runs: a request that holds the session does not wait for itself
    expect(await c.agent.waitForIdle(sessionId, 10)).toBe(true);
    await expect(c.agent.replaySession(sessionId, cwd, () => undefined)).rejects.toBeInstanceOf(
      KiroBusyError
    );
    c.agent.release(sessionId);
    expect(c.agent.isBusy(sessionId)).toBe(true);
    c.agent.release(sessionId);
    expect(c.agent.isBusy(sessionId)).toBe(false);
    expect(c.agent.isLive(sessionId)).toBe(true);
    expect(methods(await c.log())).not.toContain('session/close');
  });

  it('prompt refuses while an option change of the session runs', async () => {
    const c = await setup({ FAKE_KIRO_CHAT: '1', FAKE_KIRO_SLOW_CONFIG_MS: '300' });
    const { sessionId } = await c.agent.newSession();
    const change = c.agent.setOption(sessionId, 'model', 'think-fake');
    await expect(c.agent.prompt(sessionId, text('hi'), collect())).rejects.toBeInstanceOf(
      KiroBusyError
    );
    await change;
    expect(await c.agent.prompt(sessionId, text('hi'), collect())).toBe('end_turn');
    expect(methods(await c.log()).filter((m) => m === 'session/prompt')).toHaveLength(1);
  });

  // minor: initialize checks
  it('maps -32000 Authentication required to KiroSignedOutError', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'auth-required' });
    await expect(c.agent.newSession()).rejects.toBeInstanceOf(KiroSignedOutError);
  });

  it('throws KiroSessionError when Kiro cannot load sessions', async () => {
    const c = await setup({ FAKE_KIRO_MODE: 'no-load' });
    await expect(c.agent.newSession()).rejects.toThrow(
      new KiroSessionError('This Kiro CLI cannot load sessions')
    );
    expect(c.agent.state().running).toBe(false);
    const { pid } = await c.pids();
    await waitGone(pid);
  });
});

describe('KiroAgent API for K5 and K6', () => {
  it('sessionInfo keeps context, title, and credits, also outside prompts', async () => {
    const c = await setup();
    expect(c.agent.sessionInfo('sess_x')).toBeUndefined();
    const { sessionId } = await c.agent.newSession();
    await vi.waitFor(() => expect(c.agent.sessionInfo(sessionId)?.contextPercent).toBe(1.5));
    await c.agent.prompt(sessionId, text('hi'), collect());
    expect(c.agent.sessionInfo(sessionId)).toEqual({
      contextPercent: 4.2,
      title: 'Fake title',
      credits: 0.05,
    });

    await c.agent.ensureSession('sess_loaded', c.dir);
    expect(c.agent.sessionInfo('sess_loaded')).toEqual({ contextPercent: 3.5 });
  });

  it('prompt onPermission gets the question and its answer is sent', async () => {
    const c = await setup();
    const { sessionId } = await c.agent.newSession();
    const questions: PermissionQuestion[] = [];
    const ends: PermissionEnd[] = [];
    const u = collect();
    const result = await c.agent.prompt(sessionId, text('TOOL'), {
      onUpdate: u.onUpdate,
      onPermission: (q) => {
        questions.push(q);
        expect(q.signal.aborted).toBe(false);
        return { optionId: q.options.find((o) => o.kind === 'allow_once')!.optionId };
      },
      onPermissionEnd: (end) => {
        // The question has ended before its end is reported
        expect(questions[0].signal.aborted).toBe(true);
        ends.push(end);
      },
    });
    expect(result).toBe('end_turn');
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      toolCallId: expect.stringMatching(/^run_command_/),
      title: 'echo hi > hello.txt',
      meta: { kiro: { toolId: 'run_command', command: 'echo hi > hello.txt' } },
      signal: expect.any(AbortSignal),
    });
    expect(ends).toEqual([
      {
        requestId: questions[0].requestId,
        toolCallId: questions[0].toolCallId,
        end: 'answered',
        optionId: 'o3',
        kind: 'allow_once',
      },
    ]);
    expect(questions[0].options.map((o) => o.kind)).toEqual([
      'allow_always',
      'reject_once',
      'allow_once',
      'reject_always',
    ]);
    expect(u.updates.find((x) => x.sessionUpdate === 'tool_call_update')?.status).toBe('completed');
  });

  it('reports a timeout and a cancel as the end of a question', async () => {
    const c = await setup({}, { permissionTimeoutMs: 200 });
    const { sessionId } = await c.agent.newSession();
    const ends: PermissionEnd[] = [];
    const never = { onPermission: () => new Promise<never>(() => undefined) };
    const onPermissionEnd = (end: PermissionEnd) => void ends.push(end);
    const u = collect();
    expect(await c.agent.prompt(sessionId, text('TOOL'), { ...u, ...never, onPermissionEnd })).toBe(
      'end_turn'
    );
    expect(ends).toEqual([expect.objectContaining({ end: 'timeout', kind: 'reject_once' })]);
    expect(u.updates.find((x) => x.sessionUpdate === 'tool_call_update')?.status).toBe('failed');

    const reply = c.agent.prompt(sessionId, text('TOOL'), {
      ...collect(),
      onPermission: () => {
        void c.agent.cancel(sessionId);
        return new Promise<never>(() => undefined);
      },
      onPermissionEnd,
    });
    expect(await reply).toBe('cancelled');
    expect(ends.at(-1)).toEqual(expect.objectContaining({ end: 'cancelled' }));
    expect(ends.at(-1)).not.toHaveProperty('kind');
    expect(ends).toHaveLength(2);
  });

  it('extension() calls only the allowed Kiro methods', async () => {
    const c = await setup();
    await expect(
      c.agent.extension<{ data: { planName: string } }>('_kiro/account/getUsage', {})
    ).resolves.toMatchObject({ success: true, data: { planName: 'FAKE' } });
    await expect(c.agent.extension('_kiro/other', {})).rejects.toBeInstanceOf(KiroError);
    expect(methods(await c.log())).not.toContain('_kiro/other');
  });

  it('ensureSession applies only the options that the session lists', async () => {
    const c = await setup();
    await c.agent.ensureSession('sess_opts', c.dir, {
      options: { model: 'claude-fake-1', nope: 'x', autopilot: 'on', mode: 'vibe' },
    });
    expect(c.agent.configOptions('sess_opts')?.find((o) => o.id === 'model')?.currentValue).toBe(
      'claude-fake-1'
    );
    // autopilot and mode already have these values: only the model is set
    expect(autopilot(c, 'sess_opts')).toBe('on');
    expect((await configSets(c)).map((p) => [p.configId, p.value])).toEqual([
      ['model', 'claude-fake-1'],
    ]);
  });
});
