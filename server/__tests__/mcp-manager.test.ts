// @vitest-environment node
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative as relativePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MCPServerConfig, MCPStdioConfig } from '../../src/types/mcp';
import {
  closeAllMCPClients,
  getMCPServerStatus,
  getMCPTools,
  setMCPConnectTimeoutForTests,
  setMCPKillGraceForTests,
} from '../mcp-manager';

/** The cleanup that the manager registers for the end of the dev server */
const processEnd = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));
vi.mock('../acp/process-end.ts', () => ({
  onProcessEnd: (cleanup: () => void) => {
    processEnd.cleanups.push(cleanup);
    return () => {};
  },
}));

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const SLOW = fixture('slow-mcp-server.mjs');
const EXIT = fixture('exit-mcp-server.mjs');
const SILENT = fixture('silent-mcp-server.mjs');
const WRAPPER = fixture('wrapper-mcp-server.mjs');

/**
 * True when the temp folder is on a case-insensitive file system (APFS on macOS by default),
 * where `MY-NODE` finds `my-node`. Probed once at run time.
 */
const caseInsensitive = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-manager-test-case-'));
  try {
    writeFileSync(join(dir, 'x'), '');
    return existsSync(join(dir, 'X'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

/** Longer than the 1 s that the AI SDK waits for `server/discover` on stdio */
const SLOW_START_MS = 1500;

const stdio = (id: string, args: string[], env: Record<string, string> = {}): MCPStdioConfig => ({
  id,
  name: id,
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args,
  env,
});

let tempDir: string;
/** Fixture processes that were still alive after a test; checked in afterAll */
const leftovers: number[] = [];

const pidFile = (suffix = '') => join(tempDir, `pids${suffix}`);

/** The lines that the manager copied to the terminal */
const terminalLines = () =>
  vi.mocked(process.stderr.write).mock.calls.map((call) => String(call[0]));

function readPids(file: string): number[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return check();
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mcp-manager-test-'));
  // The fixtures' error output is copied to the terminal; keep the test output short
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(async () => {
  await closeAllMCPClients();
  setMCPConnectTimeoutForTests();
  setMCPKillGraceForTests();
  vi.restoreAllMocks();
  const pids = readdirSync(tempDir)
    .filter((name) => name.startsWith('pids'))
    .flatMap((name) => readPids(join(tempDir, name)));
  await waitFor(() => pids.every((pid) => !isAlive(pid)));
  for (const pid of pids.filter(isAlive)) {
    leftovers.push(pid);
    process.kill(pid, 'SIGKILL');
  }
  rmSync(tempDir, { recursive: true, force: true });
});

afterAll(() => {
  expect(leftovers).toEqual([]);
});

describe('getMCPServerStatus with a slow stdio server', () => {
  it('connects to a 2026-07-28 server that answers server/discover after 1 s', async () => {
    const [status] = await getMCPServerStatus([
      stdio('slow-modern', [SLOW, String(SLOW_START_MS), 'modern']),
    ]);

    expect(status).toEqual({
      name: 'slow-modern',
      id: 'slow-modern',
      status: 'connected',
      tools: ['echo'],
    });
  }, 10_000);

  it('falls back to initialize for a legacy server that rejects server/discover', async () => {
    const [status] = await getMCPServerStatus([
      stdio('slow-legacy', [SLOW, String(SLOW_START_MS), 'legacy']),
    ]);

    expect(status).toEqual({
      name: 'slow-legacy',
      id: 'slow-legacy',
      status: 'connected',
      tools: ['echo'],
    });
  }, 10_000);
});

describe('a server that stops before it answers', () => {
  it('says the exit code and shows the end of its error output', async () => {
    const [status] = await getMCPServerStatus([stdio('npm', [EXIT, pidFile(), 'npm'])]);

    expect(status.status).toBe('error');
    expect(status.error).toMatch(/^The server stopped before it answered \(exit code 1\): /);
    expect(status.error).toContain('npm error final line E401');
    expect(status.error).not.toContain('closed client');
    expect(status.error).not.toContain('Connection closed');
    // ANSI escapes stripped, empty lines dropped, only the last 6 lines kept
    expect(status.error).not.toContain('\x1b');
    expect(status.error).not.toContain('first line that the summary drops');
    expect(status.error).toContain('npm error code E401 npm error Unable to authenticate');
    // Each line also goes to the terminal, with the server name in front
    expect(process.stderr.write).toHaveBeenCalledWith('[MCP npm] npm error final line E401\n');
  }, 10_000);

  it('puts no control characters in the terminal prefix, and cuts the name', async () => {
    const name = `evil\n[MCP other] forged\x1b[2J${'n'.repeat(100)}`;
    await getMCPServerStatus([{ ...stdio('evil', [EXIT, pidFile(), 'npm']), name }]);

    const prefix = `[MCP ${`evil [MCP other] forged [2J${'n'.repeat(100)}`.slice(0, 60)}] `;
    expect(terminalLines()).toContain(`${prefix}npm error final line E401\n`);
    expect(terminalLines().every((line) => !line.slice(0, -1).includes('\n'))).toBe(true);
  }, 10_000);

  it('keeps a character whole when its bytes come in two chunks', async () => {
    await getMCPServerStatus([stdio('split', [EXIT, pidFile(), 'split'])]);

    expect(terminalLines()).toContain('[MCP split] café\n');
    expect(terminalLines().join('')).not.toContain('\uFFFD');
  }, 10_000);

  it('says when the server wrote no error output', async () => {
    const [status] = await getMCPServerStatus([stdio('quiet', [EXIT, pidFile(), 'quiet'])]);

    expect(status.error).toBe(
      'The server stopped before it answered (exit code 1). It wrote no error output.'
    );
  }, 10_000);

  it('says the signal when the server was stopped by one', async () => {
    const [status] = await getMCPServerStatus([stdio('signal', [EXIT, pidFile(), 'signal'])]);

    expect(status.error).toBe(
      'The server stopped before it answered (signal SIGTERM). It wrote no error output.'
    );
  }, 10_000);

  it('cuts long output to 400 characters', async () => {
    const [status] = await getMCPServerStatus([stdio('long', [EXIT, pidFile(), 'long'])]);
    const output = status.error!.replace(/^.*?\): /, '');

    expect(output).toHaveLength(400);
    expect(output.endsWith('…')).toBe(true);
  }, 10_000);

  it('logs the same text in getMCPTools', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { tools } = await getMCPTools([stdio('npm-tools', [EXIT, pidFile(), 'npm'])]);

    expect(tools).toEqual({});
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('"npm-tools": The server stopped before it answered (exit code 1)')
    );
  }, 10_000);
});

describe('a server that stops after it connected', () => {
  it('starts again on the next status call', async () => {
    const config = stdio('recover', [SLOW, '0', 'modern', pidFile(), 'exit-after-list']);

    const [first] = await getMCPServerStatus([config]);
    expect(first.status).toBe('connected');

    const [firstPid] = readPids(pidFile());
    expect(await waitFor(() => !isAlive(firstPid))).toBe(true);

    // The close event may not have reached the manager yet: a client from the cache that
    // fails is started once more, so the check connects either way
    const [second] = await getMCPServerStatus([config]);
    expect(second).toMatchObject({ status: 'connected', tools: ['echo'] });
    expect(readPids(pidFile())).toHaveLength(2);
  }, 10_000);
});

describe('a server that never answers', () => {
  it('times out and leaves no process', async () => {
    setMCPConnectTimeoutForTests(500);

    const [status] = await getMCPServerStatus([stdio('silent', [SILENT, pidFile()])]);

    expect(status.status).toBe('error');
    expect(status.error).toBe(
      'The server did not answer in 0.5 s. Last output: silent server is starting'
    );
    const [pid] = readPids(pidFile());
    expect(pid).toBeGreaterThan(0);
    expect(await waitFor(() => !isAlive(pid), 2000)).toBe(true);
  }, 10_000);
});

describe('one start for each server', () => {
  it('starts one process for two parallel calls with the same config', async () => {
    const config = stdio('parallel', [SLOW, '300', 'modern', pidFile()]);

    const [[a], [b]] = await Promise.all([
      getMCPServerStatus([config]),
      getMCPServerStatus([config]),
    ]);

    expect(a.status).toBe('connected');
    expect(b.status).toBe('connected');
    expect(readPids(pidFile())).toHaveLength(1);
  }, 10_000);

  it('closes the old process when the config changes', async () => {
    const oldPids = join(tempDir, 'pids-old');
    await getMCPServerStatus([stdio('change', [SLOW, '0', 'modern', oldPids])]);
    const [oldPid] = readPids(oldPids);

    const [status] = await getMCPServerStatus([stdio('change', [SLOW, '0', 'legacy', pidFile()])]);

    expect(status.status).toBe('connected');
    expect(await waitFor(() => !isAlive(oldPid), 2000)).toBe(true);
  }, 10_000);

  it('forgets a failed start at once, also while its process still closes', async () => {
    setMCPConnectTimeoutForTests(300);
    const config = stdio('retry', [SILENT, pidFile()]);

    // The second call comes right after the timeout, before the first process is gone
    const [first] = await getMCPServerStatus([config]);
    const second = getMCPServerStatus([config]);

    expect(first.status).toBe('error');
    expect((await second)[0].status).toBe('error');
    expect(readPids(pidFile())).toHaveLength(2);
  }, 10_000);

  it('waits for the start of an older config and keeps only the newest client', async () => {
    const older = stdio('race', [SLOW, '600', 'modern', pidFile('-older')]);
    const newer = stdio('race', [SLOW, '0', 'modern', pidFile('-newer')]);

    // The newer config starts while the older one runs, and a third call has the older one
    const [[a], [b], [c]] = await Promise.all([
      getMCPServerStatus([older]),
      getMCPServerStatus([newer]),
      getMCPServerStatus([older]),
    ]);

    expect(readPids(pidFile('-older'))).toHaveLength(1);
    expect(b).toMatchObject({ status: 'connected', tools: ['echo'] });
    // The newer start overtook the older one: the older process ends
    expect(a.error).toBe('The server settings changed while it started.');
    expect(c.error).toBe('The server settings changed while it started.');
    const [olderPid] = readPids(pidFile('-older'));
    expect(await waitFor(() => !isAlive(olderPid))).toBe(true);
    // The newer client stays in the cache
    await getMCPServerStatus([newer]);
    expect(readPids(pidFile('-newer'))).toHaveLength(1);
    expect(isAlive(readPids(pidFile('-newer'))[0])).toBe(true);
  }, 10_000);
});

describe('a server that stops right after it connected', () => {
  it('says so, and the next call starts it again', async () => {
    const config = stdio('gone', [SLOW, '0', 'modern', pidFile(), 'exit-after-connect']);

    const [status] = await getMCPServerStatus([config]);

    expect(status.error).toBe(
      'The server stopped before it answered (exit code 0). It wrote no error output.'
    );
    await getMCPServerStatus([config]);
    expect(readPids(pidFile())).toHaveLength(2);
  }, 10_000);
});

describe('a server that does not list its tools', () => {
  it('says the listing timed out and leaves no process', async () => {
    setMCPConnectTimeoutForTests(500);

    const [status] = await getMCPServerStatus([
      stdio('no-list', [SLOW, '0', 'modern', pidFile(), 'no-list']),
    ]);

    expect(status.error).toBe('The server did not list its tools in 0.5 s.');
    const [pid] = readPids(pidFile());
    expect(await waitFor(() => !isAlive(pid))).toBe(true);
  }, 10_000);
});

describe('a server that ignores SIGTERM', () => {
  it('gets SIGKILL after the grace time', async () => {
    setMCPConnectTimeoutForTests(300);
    setMCPKillGraceForTests(300);

    const [status] = await getMCPServerStatus([
      stdio('stubborn', [SILENT, pidFile(), 'ignore-term']),
    ]);

    expect(status.error).toMatch(/^The server did not answer in 0.3 s\./);
    const [pid] = readPids(pidFile());
    expect(await waitFor(() => !isAlive(pid), 2000)).toBe(true);
  }, 10_000);
});

describe('a wrapper that starts the server as its own child, like npx', () => {
  it('leaves no process after a timeout when the wrapper passes SIGTERM on', async () => {
    setMCPConnectTimeoutForTests(500);

    const [status] = await getMCPServerStatus([
      stdio('npx-like', [WRAPPER, pidFile('-wrapper'), 'forward', SILENT, pidFile()]),
    ]);

    expect(status.error).toBe(
      'The server did not answer in 0.5 s. Last output: silent server is starting'
    );
    const pids = [...readPids(pidFile('-wrapper')), ...readPids(pidFile())];
    expect(pids).toHaveLength(2);
    expect(await waitFor(() => pids.every((pid) => !isAlive(pid)))).toBe(true);
  }, 10_000);

  it('leaves no process after a config change when the wrapper passes SIGTERM on', async () => {
    const wrapped = (mode: string, suffix: string) =>
      stdio('npx-change', [
        WRAPPER,
        pidFile(`-wrapper${suffix}`),
        'forward',
        SLOW,
        '0',
        mode,
        pidFile(suffix),
      ]);
    const [first] = await getMCPServerStatus([wrapped('modern', '-old')]);
    expect(first.status).toBe('connected');
    const oldPids = [...readPids(pidFile('-wrapper-old')), ...readPids(pidFile('-old'))];
    expect(oldPids).toHaveLength(2);

    const [second] = await getMCPServerStatus([wrapped('legacy', '-new')]);

    expect(second.status).toBe('connected');
    expect(await waitFor(() => oldPids.every((pid) => !isAlive(pid)))).toBe(true);
  }, 10_000);

  // A limit, not a goal: the SDK spawns with no process group, so the app can stop only
  // the wrapper. A wrapper that does not pass SIGTERM on leaves the server running.
  it('leaves the server running when the wrapper does not pass SIGTERM on', async () => {
    setMCPConnectTimeoutForTests(500);

    await getMCPServerStatus([
      stdio('no-forward', [WRAPPER, pidFile('-wrapper'), 'no-forward', SILENT, pidFile()]),
    ]);

    const [wrapperPid] = readPids(pidFile('-wrapper'));
    const [serverPid] = readPids(pidFile());
    expect(await waitFor(() => !isAlive(wrapperPid))).toBe(true);
    expect(isAlive(serverPid)).toBe(true);
    process.kill(serverPid, 'SIGKILL');
    expect(await waitFor(() => !isAlive(serverPid))).toBe(true);
  }, 10_000);
});

describe('which clients a check closes', () => {
  it('closes a disabled server after its check, and keeps its tools in the result', async () => {
    const config = { ...stdio('off', [SLOW, '0', 'modern', pidFile()]), enabled: false };

    const [status] = await getMCPServerStatus([config]);

    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
    const [pid] = readPids(pidFile());
    expect(await waitFor(() => !isAlive(pid))).toBe(true);
  }, 10_000);

  it('with closeOthers, closes a server that is no longer in the list', async () => {
    const kept = stdio('kept', [SLOW, '0', 'modern', pidFile('-kept')]);
    const removed = stdio('removed', [SLOW, '0', 'modern', pidFile('-removed')]);
    await getMCPServerStatus([kept, removed]);
    const [removedPid] = readPids(pidFile('-removed'));

    const [status] = await getMCPServerStatus([kept], { closeOthers: true });

    expect(status.status).toBe('connected');
    expect(await waitFor(() => !isAlive(removedPid))).toBe(true);
    // The kept server was reused, not started again
    expect(readPids(pidFile('-kept'))).toHaveLength(1);
    expect(isAlive(readPids(pidFile('-kept'))[0])).toBe(true);
  }, 10_000);

  it('without closeOthers, leaves the other cached servers running', async () => {
    const one = stdio('one', [SLOW, '0', 'modern', pidFile('-one')]);
    const other = stdio('other', [SLOW, '0', 'modern', pidFile('-other')]);
    await getMCPServerStatus([one, other]);

    // The Check button of one server
    await getMCPServerStatus([one]);

    const [otherPid] = readPids(pidFile('-other'));
    expect(isAlive(otherPid)).toBe(true);
    await getMCPServerStatus([other]);
    expect(readPids(pidFile('-other'))).toHaveLength(1);
  }, 10_000);
});

describe('a check while a chat uses another server', () => {
  it('with closeOthers, keeps a server that the chat leased during the check', async () => {
    const listed = stdio('listed', [
      SLOW,
      '500',
      'modern',
      pidFile('-listed'),
      'slow-list',
      join(tempDir, 'listing'),
    ]);
    const chatOnly = stdio('chat-only', [SLOW, '0', 'modern', pidFile('-chat')]);
    const check = getMCPServerStatus([listed], { closeOthers: true });
    expect(await waitFor(() => existsSync(join(tempDir, 'listing')))).toBe(true);

    // The user turned on a server, and a chat used it while the check ran
    const chat = await getMCPTools([chatOnly]);
    await chat.cleanup();
    await check;

    // The check left the client in the cache, so the next call reuses it
    await getMCPServerStatus([chatOnly]);
    expect(readPids(pidFile('-chat'))).toHaveLength(1);
  }, 10_000);
});

describe('a check of a list with a null entry', () => {
  it('reports an error for that entry', async () => {
    const statuses = await getMCPServerStatus([null as unknown as MCPServerConfig]);

    expect(statuses).toEqual([
      expect.objectContaining({ name: '', id: '', status: 'error', tools: [] }),
    ]);
  });
});

describe('a server whose tool list never ends', () => {
  it('fails after 100 pages', async () => {
    const [status] = await getMCPServerStatus([
      stdio('loop', [SLOW, '0', 'modern', pidFile(), 'cursor-loop']),
    ]);

    expect(status.error).toBe('The server sent more than 100 pages of tools.');
  }, 10_000);
});

describe('a close of all servers while a new config replaces the old client', () => {
  it('fails, and leaves no process', async () => {
    await getMCPServerStatus([stdio('race', [SLOW, '0', 'modern', pidFile('-old')])]);
    const close = Experimental_StdioMCPTransport.prototype.close;
    // The close of the old client: a dev server restart starts at that time
    vi.spyOn(Experimental_StdioMCPTransport.prototype, 'close').mockImplementationOnce(function (
      this: Experimental_StdioMCPTransport
    ) {
      void closeAllMCPClients();
      return close.call(this);
    });

    const [status] = await getMCPServerStatus([
      stdio('race', [SLOW, '0', 'modern', pidFile('-new')]),
    ]);

    expect(status.error).toBe('The app closed the MCP servers while this server started.');
    const [newPid] = readPids(pidFile('-new'));
    expect(await waitFor(() => !isAlive(newPid))).toBe(true);
  }, 10_000);
});

describe('the end of the dev server', () => {
  it('sends SIGTERM to the stdio servers that run', async () => {
    await getMCPServerStatus([stdio('end', [SLOW, '0', 'modern', pidFile()])]);
    const [pid] = readPids(pidFile());
    expect(isAlive(pid)).toBe(true);

    for (const cleanup of processEnd.cleanups) cleanup();

    expect(await waitFor(() => !isAlive(pid))).toBe(true);
  }, 10_000);
});

describe('a client that another path closes while it lists its tools', () => {
  const busy = () =>
    stdio('busy', [SLOW, '500', 'modern', pidFile(), 'slow-list', join(tempDir, 'listing')]);

  it('is not closed by the cleanup of a chat', async () => {
    const check = getMCPServerStatus([busy()]);
    expect(await waitFor(() => existsSync(join(tempDir, 'listing')))).toBe(true);

    // A chat with no MCP servers ends while the check lists the tools
    const { cleanup } = await getMCPTools([]);
    await cleanup();

    expect((await check)[0]).toMatchObject({ status: 'connected', tools: ['echo'] });
    expect(readPids(pidFile())).toHaveLength(1);
  }, 10_000);

  it('starts once more when its client was closed', async () => {
    const check = getMCPServerStatus([busy()]);
    expect(await waitFor(() => existsSync(join(tempDir, 'listing')))).toBe(true);

    await closeAllMCPClients();

    const [status] = await check;
    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
    expect(status.error).toBeUndefined();
    expect(readPids(pidFile())).toHaveLength(2);
  }, 10_000);
});

describe('an AI SDK whose stdio transport has no process field', () => {
  it('warns once, and fails with a clear error', async () => {
    vi.spyOn(Experimental_StdioMCPTransport.prototype, 'start').mockResolvedValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const message =
      'The AI SDK stdio transport changed: the error output of MCP servers cannot be read.';

    const [first] = await getMCPServerStatus([stdio('changed-a', [SLOW, '0', 'modern'])]);
    const [second] = await getMCPServerStatus([stdio('changed-b', [SLOW, '0', 'modern'])]);

    expect(first.error).toBe(message);
    expect(second.error).toBe(message);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(`[MCP Manager] ${message}`);
  });
});

describe('a command that is not found', () => {
  // `node` exists wherever the tests run, so a PATH with only an empty folder makes the
  // lookup on the child's PATH find nothing on every host.
  it('says the command was not found', async () => {
    const emptyDir = join(tempDir, 'empty');
    const [status] = await getMCPServerStatus([
      stdio('missing', ['server.js'], { PATH: mkdtempSync(emptyDir) }),
    ]);

    expect(status).toMatchObject({ status: 'error', error: 'Command not found: node' });
  }, 10_000);

  it.skipIf(caseInsensitive)(
    'does not lowercase the command: MY-NODE is not my-node on a case-sensitive file system',
    async () => {
      const bin = join(tempDir, 'bin');
      mkdirSync(bin);
      symlinkSync(process.execPath, join(bin, 'my-node'));

      const [status] = await getMCPServerStatus([
        { ...stdio('upper', [SLOW, '0', 'modern'], { PATH: bin }), command: 'MY-NODE' },
      ]);

      expect(status).toMatchObject({ status: 'error', error: 'Command not found: MY-NODE' });
    },
    10_000
  );
});

describe('a standalone program as the command (D15 (a))', () => {
  it('starts a program by its full path', async () => {
    const [status] = await getMCPServerStatus([
      { ...stdio('full-path', [SLOW, '0', 'modern']), command: process.execPath },
    ]);

    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
  }, 10_000);

  it('starts a program by a name on the PATH of the server env', async () => {
    const bin = join(tempDir, 'bin');
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, 'my-node'));

    const [status] = await getMCPServerStatus([
      { ...stdio('by-name', [SLOW, '0', 'modern'], { PATH: bin }), command: 'my-node' },
    ]);

    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
  }, 10_000);

  it('spawns the resolved path, not the typed name', async () => {
    // Node's spawn searches the child's PATH itself and also tries relative entries, which
    // the resolver skips. A decoy `my-node` in a relative entry that comes first runs only
    // when the manager passes the typed name to the transport.
    const decoyDir = join(tempDir, 'decoy');
    mkdirSync(decoyDir);
    const marker = join(tempDir, 'decoy-ran');
    writeFileSync(join(decoyDir, 'my-node'), `#!/bin/sh\necho ran > '${marker}'\nexit 3\n`, {
      mode: 0o755,
    });
    const bin = join(tempDir, 'bin');
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, 'my-node'));
    const decoyEntry = relativePath(process.cwd(), decoyDir);
    expect(decoyEntry.startsWith('/')).toBe(false);

    const [status] = await getMCPServerStatus([
      {
        ...stdio('resolved', [SLOW, '0', 'modern'], { PATH: `${decoyEntry}:${bin}` }),
        command: 'my-node',
      },
    ]);

    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
    expect(existsSync(marker)).toBe(false);
  }, 10_000);

  it('shows the typed command, not the resolved host path, when the spawn fails', async () => {
    const bin = join(tempDir, 'bin');
    mkdirSync(bin);
    const resolved = join(bin, 'my-node');
    symlinkSync(process.execPath, resolved);
    // The mode changed between the check and the spawn: Node rejects with the host path
    const spawnError = Object.assign(new Error(`spawn ${resolved} EACCES`), {
      code: 'EACCES',
      errno: -13,
      syscall: `spawn ${resolved}`,
      path: resolved,
    });
    vi.spyOn(Experimental_StdioMCPTransport.prototype, 'start').mockRejectedValue(spawnError);

    const [status] = await getMCPServerStatus([
      { ...stdio('eacces', [SLOW, '0', 'modern'], { PATH: bin }), command: 'my-node' },
    ]);

    expect(status).toMatchObject({ status: 'error', error: 'my-node is not a program' });
    expect(status.error).not.toContain(tempDir);
  }, 10_000);

  it('trims the spaces around the command', async () => {
    const [status] = await getMCPServerStatus([
      { ...stdio('spaces', [SLOW, '0', 'modern']), command: ' node ' },
    ]);

    expect(status).toMatchObject({ status: 'connected', tools: ['echo'] });
  }, 10_000);

  it('refuses a relative path, and a path that is not a program', async () => {
    const [relative, folder] = await getMCPServerStatus([
      { ...stdio('relative', [SLOW]), command: './server' },
      { ...stdio('folder', [SLOW]), command: tempDir },
    ]);

    expect(relative.error).toBe('Use a program name or a full path that starts with / or ~/');
    expect(folder.error).toBe(`${tempDir} is not a program`);
  });
});

describe('security error texts', () => {
  it('name the argument number and not the value', async () => {
    const [status] = await getMCPServerStatus([stdio('arg', [SLOW, 'secret$value'])]);

    expect(status.error).toBe('Argument 2 contains characters that the app does not allow');
    expect(status.error).not.toContain('secret');
  });

  it('show no part of a URL that does not parse', async () => {
    const [status] = await getMCPServerStatus([
      {
        id: 'bad-url',
        name: 'bad-url',
        enabled: true,
        transport: 'http',
        url: 'not a url?token=url-secret-value',
        headers: {},
      },
    ]);

    expect(status.error).toBe('[MCP Security] The URL is not valid');
  });

  it('show no query and no user info of a blocked URL', async () => {
    const [status] = await getMCPServerStatus([
      {
        id: 'private',
        name: 'private',
        enabled: true,
        transport: 'http',
        url: 'http://someone:pass-secret@10.0.0.1/mcp?token=query-secret',
        headers: {},
      },
    ]);

    expect(status.status).toBe('error');
    expect(status.error).not.toContain('pass-secret');
    expect(status.error).not.toContain('query-secret');
    expect(status.error).not.toContain('someone');
  });
});

describe('SEC-11 invalid config', () => {
  it('names the server and its id, and no config values', async () => {
    const config = {
      id: 'bad-id',
      name: 'Bad server',
      enabled: true,
      transport: 'stdio',
      command: 'node',
      args: 'not-an-array',
      env: { SECRET_TOKEN: 'env-secret-value' },
      headers: { Authorization: 'Bearer header-secret-value' },
    } as unknown as MCPServerConfig;

    const [status] = await getMCPServerStatus([config]);

    expect(status.error).toBe('[MCP Security] Invalid MCP config for server "Bad server" (bad-id)');
    expect(status.error).not.toContain('env-secret-value');
    expect(status.error).not.toContain('header-secret-value');
  });

  it.each([
    ['an env that is an array', { env: ['A=1'] }],
    ['an env value that is not text', { env: { PORT: 1 } }],
    [
      'a header value that is not text',
      { transport: 'http', url: 'https://x.test', headers: { A: 1 } },
    ],
  ])('refuses %s', async (_label, fields) => {
    const config = { ...stdio('typed', [SLOW, '0', 'modern', pidFile()]), ...fields };

    const [status] = await getMCPServerStatus([config as unknown as MCPServerConfig]);

    expect(status.error).toBe('[MCP Security] Invalid MCP config for server "typed" (typed)');
    expect(readPids(pidFile())).toEqual([]);
  });

  it('does not throw for a config with no name or id', async () => {
    const config = { transport: 'stdio' } as unknown as MCPServerConfig;

    const [status] = await getMCPServerStatus([config]);

    expect(status.error).toBe('[MCP Security] Invalid MCP config for server "" ()');
  });
});
