// @vitest-environment node
// A client that a chat holds (a lease) and uses for a tool call stays open when another caller drops it (#198).
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MCPStdioConfig } from '../../src/types/mcp';
import {
  closeAllMCPClients,
  getMCPServerStatus,
  getMCPTools,
  setMCPConnectTimeoutForTests,
} from '../mcp-manager';

const SERVER = fileURLToPath(new URL('./fixtures/tool-call-mcp-server.mjs', import.meta.url));

type Tool = { execute: (input: unknown, options: object) => Promise<unknown> };

let dir: string;
const config = (option = '', env: Record<string, string> = {}): MCPStdioConfig => ({
  id: 'srv',
  name: 'srv',
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [SERVER, join(dir, 'pids'), dir, option],
  env,
});

async function waitFor(check: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return check();
}

const readPids = () => {
  const pidFile = join(dir, 'pids');
  return existsSync(pidFile)
    ? readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number)
    : [];
};
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Chat A: get the tools, start a tool call, and wait until the server has the call */
async function startToolCall(option: string) {
  const chat = await getMCPTools([config(option)]);
  const call = (chat.tools.srv__wait as Tool).execute({}, { toolCallId: 'a', messages: [] });
  call.catch(() => {}); // read below
  expect(await waitFor(() => existsSync(join(dir, 'call-started')))).toBe(true);
  return { chat, call };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-lease-'));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  await closeAllMCPClients();
  setMCPConnectTimeoutForTests();
  vi.restoreAllMocks();
  const pidFile = join(dir, 'pids');
  const pids = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').split('\n').filter(Boolean) : [];
  for (const pid of pids.map(Number)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('a leased client is not closed while its tool call runs', () => {
  it('(a) a config change from a status check does not close the client of a running tool call', async () => {
    const { chat, call } = await startToolCall('');

    // The user changes the server env in Preferences: the check starts the new config
    const [status] = await getMCPServerStatus([config('', { CHANGED: '1' })]);
    expect(status.status).toBe('connected');

    writeFileSync(join(dir, 'release'), '');
    await expect(call).resolves.toMatchObject({ content: [{ type: 'text', text: 'done' }] });
    await chat.cleanup();
  }, 10_000);

  it('(b) a listTools timeout of a second chat does not close the client of a running tool call', async () => {
    const { chat, call } = await startToolCall('serial');

    // A second chat starts while the serial server is busy: its listing times out
    setMCPConnectTimeoutForTests(300);
    const second = await getMCPTools([config('serial')]);
    expect(second.tools).toEqual({});

    writeFileSync(join(dir, 'release'), '');
    await expect(call).resolves.toMatchObject({ content: [{ type: 'text', text: 'done' }] });
    await second.cleanup();
    await chat.cleanup();
  }, 10_000);

  it('(c) the old client closes when the chat that used it ends', async () => {
    const { chat, call } = await startToolCall('');
    const [oldPid] = readPids();

    await getMCPServerStatus([config('', { CHANGED: '1' })]);
    expect(isAlive(oldPid)).toBe(true);

    writeFileSync(join(dir, 'release'), '');
    await call;
    // The chat holds the lease until its cleanup
    expect(isAlive(oldPid)).toBe(true);
    await chat.cleanup();
    expect(await waitFor(() => !isAlive(oldPid))).toBe(true);
    // The new client of the changed settings still runs
    const newPid = readPids().find((pid) => pid !== oldPid);
    expect(newPid).toBeDefined();
    expect(isAlive(newPid!)).toBe(true);
  }, 10_000);

  it('(d) closeAllMCPClients closes a client at once, also when a chat still uses it', async () => {
    const { chat, call } = await startToolCall('');
    const [oldPid] = readPids();
    await getMCPServerStatus([config('', { CHANGED: '1' })]);

    await closeAllMCPClients();
    await expect(call).rejects.toThrow();
    expect(await waitFor(() => readPids().every((pid) => !isAlive(pid)))).toBe(true);
    expect(isAlive(oldPid)).toBe(false);
    await chat.cleanup();
  }, 10_000);
});
