// @vitest-environment node
// A restart of the dev server stops the stdio MCP servers that it started (#199).
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';

// Vite cannot start inside the Vitest VM pool, so the dev server runs in a child process
const SCRIPT = fileURLToPath(new URL('./fixtures/vite-restart.mjs', import.meta.url));

let home: string;
let dir: string;
let child: ChildProcess | undefined;

afterEach(() => {
  // A test that fails on its timeout must not leave the Vite process
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  const pidFile = join(dir, 'pids');
  const pids = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').split('\n').filter(Boolean) : [];
  for (const pid of pids.map(Number)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  rmSync(home, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
});

it('a dev server restart stops the stdio MCP servers that it started', async () => {
  home = mkdtempSync(join(tmpdir(), 'mcp-restart-home-'));
  dir = mkdtempSync(join(tmpdir(), 'mcp-restart-'));
  child = spawn(process.execPath, [SCRIPT, join(dir, 'pids')], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    // A temporary home: the real ~/.local-llm-ui/ is never read. `node` for the MCP server is
    // the node that runs this test
    env: { ...process.env, HOME: home, PATH: `${dirname(process.execPath)}:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const running = child;
  await new Promise((resolve) => running.once('close', resolve));

  const line = output.split('\n').find((l) => l.startsWith('MCP_RESTART '));
  expect(line, output).toBeDefined();
  const result = JSON.parse(line!.slice('MCP_RESTART '.length)) as {
    firstCheck: string;
    aliveAfterRestart: boolean;
  };

  expect(result.firstCheck).toBe('connected');
  expect(result.aliveAfterRestart).toBe(false);
}, 60_000);
