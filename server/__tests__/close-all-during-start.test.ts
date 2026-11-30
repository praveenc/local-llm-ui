// @vitest-environment node
// closeAllMCPClients (for example on a dev server restart) also stops a server that starts
// at that time (#199).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { MCPStdioConfig } from '../../src/types/mcp';
import { closeAllMCPClients, getMCPTools } from '../mcp-manager';

const SLOW = fileURLToPath(new URL('./fixtures/slow-mcp-server.mjs', import.meta.url));

let dir: string;
const pidFile = () => join(dir, 'pids');
const readPids = () =>
  existsSync(pidFile())
    ? readFileSync(pidFile(), 'utf8').split('\n').filter(Boolean).map(Number)
    : [];
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitFor(check: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return check();
}

// The server answers its first request (the connect) after 1 s
const slowServer = (): MCPStdioConfig => ({
  id: 'slow',
  name: 'slow',
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [SLOW, '1000', 'modern', pidFile()],
  env: {},
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-close-start-'));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  await closeAllMCPClients();
  vi.restoreAllMocks();
  for (const pid of readPids()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

it('closeAllMCPClients during a start stops the server when the start ends', async () => {
  const chat = getMCPTools([slowServer()]);
  expect(await waitFor(() => readPids().length === 1)).toBe(true);
  const [pid] = readPids();

  // The dev server restarts while the MCP server starts
  await closeAllMCPClients();

  const { tools, cleanup } = await chat;
  expect(tools).toEqual({});
  expect(await waitFor(() => !isAlive(pid))).toBe(true);
  await cleanup();
}, 10_000);
