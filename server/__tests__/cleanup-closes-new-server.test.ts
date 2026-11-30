// @vitest-environment node
// The cleanup of a chat does not close a server that the user turned on during that chat (#201).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { MCPStdioConfig } from '../../src/types/mcp';
import { closeAllMCPClients, getMCPServerStatus, getMCPTools } from '../mcp-manager';

const SLOW = fileURLToPath(new URL('./fixtures/slow-mcp-server.mjs', import.meta.url));
const TOOL_CALL = fileURLToPath(new URL('./fixtures/tool-call-mcp-server.mjs', import.meta.url));

let dir: string;
const pidFile = (id: string) => join(dir, `pids-${id}`);
const readPids = (id: string) =>
  existsSync(pidFile(id)) ? readFileSync(pidFile(id), 'utf8').split('\n').filter(Boolean) : [];
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const server = (id: string): MCPStdioConfig => ({
  id,
  name: id,
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [SLOW, '0', 'modern', pidFile(id)],
  env: {},
});

/** A server that starts, but answers `tools/list` with an error */
const listErrorServer = (id: string): MCPStdioConfig => ({
  id,
  name: id,
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [TOOL_CALL, pidFile(id), dir, 'list-error'],
  env: {},
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-cleanup-'));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  await closeAllMCPClients();
  vi.restoreAllMocks();
  for (const pid of [...readPids('a'), ...readPids('b'), ...readPids('c')].map(Number)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

it('a server turned on during a chat stays running after that chat ends', async () => {
  // A chat starts with server a only
  const chat = await getMCPTools([server('a')]);

  // While it streams, the user turns on server b and closes Preferences: the check starts b
  const statuses = await getMCPServerStatus([server('a'), server('b')], { closeOthers: true });
  expect(statuses.map((s) => s.status)).toEqual(['connected', 'connected']);

  // The chat ends, and the next chat uses a and b
  await chat.cleanup();
  const next = await getMCPTools([server('a'), server('b')]);

  expect(Object.keys(next.tools).sort()).toEqual(['a__echo', 'b__echo']);
  // b was reused, not started a second time
  expect(readPids('b')).toHaveLength(1);
  await next.cleanup();
}, 10_000);

it('the cleanup still closes a server that was turned off before the chat started', async () => {
  // a and b run. Then the user turns off b, and a chat starts with a only
  await getMCPServerStatus([server('a'), server('b')]);
  const [bPid] = readPids('b').map(Number);
  const chat = await getMCPTools([server('a')]);

  await chat.cleanup();

  const end = Date.now() + 3000;
  while (isAlive(bPid) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  expect(isAlive(bPid)).toBe(false);
}, 10_000);

it('the cleanup of a chat closes a server that the chat started but could not list', async () => {
  // The chat starts c, but the tool list of c fails: the chat has no tools of c
  const chat = await getMCPTools([listErrorServer('c')]);
  expect(chat.tools).toEqual({});
  const [cPid] = readPids('c').map(Number);
  expect(isAlive(cPid)).toBe(true);

  await chat.cleanup();

  const end = Date.now() + 3000;
  while (isAlive(cPid) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  expect(isAlive(cPid)).toBe(false);
}, 10_000);
