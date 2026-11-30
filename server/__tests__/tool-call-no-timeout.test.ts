// @vitest-environment node
// An MCP tool call that the server never answers ends with an error after a time limit (#200).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MCPStdioConfig } from '../../src/types/mcp';
import { MCP_TOOL_CALL_TIMEOUT_MS, closeAllMCPClients, getMCPTools } from '../mcp-manager';

const SERVER = fileURLToPath(new URL('./fixtures/tool-call-mcp-server.mjs', import.meta.url));

type Tool = { execute: (input: unknown, options: object) => Promise<unknown> };

let dir: string;

const config = (): MCPStdioConfig => ({
  id: 'hang',
  name: 'hang',
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [SERVER, join(dir, 'pids'), dir, 'hang'],
  env: {},
});

/** Start a call of the tool that never answers, and wait until the server has it */
async function startHangingCall(input: unknown, options: object) {
  const chat = await getMCPTools([config()]);
  // Only setTimeout is fake: the child process I/O still runs
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const state: { settled: boolean; error: unknown } = { settled: false, error: undefined };
  const call = (chat.tools.hang__wait as Tool).execute(input, options);
  call.then(
    () => (state.settled = true),
    (error: unknown) => {
      state.settled = true;
      state.error = error;
    }
  );
  while (!existsSync(join(dir, 'call-started'))) await new Promise((r) => setImmediate(r));
  return { chat, state };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-tool-timeout-'));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(async () => {
  vi.useRealTimers();
  await closeAllMCPClients();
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

describe('MCP tool call time limit', () => {
  it('a tool call that the server never answers ends with an error', async () => {
    // No abortSignal: the user does not click Stop
    const { chat, state } = await startHangingCall({}, { toolCallId: 'a', messages: [] });

    // Half an hour later, the call must have ended (with an error), not still run
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(state.settled, 'the tool call still runs after 30 minutes').toBe(true);
    await chat.cleanup();
  }, 10_000);

  it('runs until the limit of 5 minutes, then says that the tool did not answer in time', async () => {
    expect(MCP_TOOL_CALL_TIMEOUT_MS).toBe(5 * 60_000);
    const { chat, state } = await startHangingCall(
      { token: 'secret-value' },
      { toolCallId: 'a', messages: [] }
    );

    await vi.advanceTimersByTimeAsync(MCP_TOOL_CALL_TIMEOUT_MS - 1000);
    expect(state.settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    expect(state.settled).toBe(true);
    const message = (state.error as Error).message;
    expect(message).toBe('The tool did not answer in 5 minutes.');
    expect(message).not.toContain('secret-value');
    await chat.cleanup();
  }, 10_000);

  it('Stop still ends the call before the limit', async () => {
    const stop = new AbortController();
    const { chat, state } = await startHangingCall(
      {},
      { toolCallId: 'a', messages: [], abortSignal: stop.signal }
    );

    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.settled).toBe(true);
    expect((state.error as Error).message).not.toBe('The tool did not answer in 5 minutes.');
    await chat.cleanup();
  }, 10_000);
});
