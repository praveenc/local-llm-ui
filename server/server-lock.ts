/**
 * One standalone server at a time (design 0001, D1-10): `~/.local-llm-ui/server.lock` (0600)
 * holds `{ pid, port, version, startedAt }`. It is written to a temp file, then linked in place,
 * so it is never half written. A lock whose process is gone is replaced. The server removes the
 * lock when it stops, but only while the lock holds its own pid.
 */
import { randomUUID } from 'node:crypto';
import { link, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ensurePrivateDir, errorCode } from './private-files.ts';

/** Another server holds the lock. The message has no path. */
export class ServerLockError extends Error {
  readonly port: number;
  readonly pid: number;
  constructor(port: number, pid: number) {
    super(`Local LLM UI already runs on port ${port} (pid ${pid}). Stop it first.`);
    this.port = port;
    this.pid = pid;
  }
}

/** The pid and port of the lock, or undefined when the file is not a lock that we can read */
async function readLock(file: string): Promise<{ pid: number; port: number } | undefined> {
  try {
    const { pid, port } = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    if (Number.isInteger(pid) && Number(pid) > 0 && typeof port === 'number') {
      return { pid: Number(pid), port };
    }
  } catch {
    // Not readable or not JSON: a lock that a crash left half written
  }
  return undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process runs as another user, so it is alive
    return errorCode(error) !== 'ESRCH';
  }
}

/** Takes the lock, or throws ServerLockError. Returns the function that removes the lock. */
export async function acquireServerLock(
  home: string,
  info: { port: number; version: string }
): Promise<() => Promise<void>> {
  const dir = path.join(home, '.local-llm-ui');
  await ensurePrivateDir(dir, process.getuid?.());
  const file = path.join(dir, 'server.lock');
  const body = JSON.stringify({ pid: process.pid, ...info, startedAt: new Date().toISOString() });
  // The whole lock goes in place at once (link fails when a lock is there), so another process
  // never reads a lock that is half written, and a failed write leaves no lock
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, body, { mode: 0o600, flag: 'wx' });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await link(temp, file);
        return async () => {
          // Only our own lock: after a stale-lock takeover, another server can hold it
          if ((await readLock(file))?.pid === process.pid) await rm(file, { force: true });
        };
      } catch (error) {
        if (errorCode(error) !== 'EEXIST') throw error;
        const other = await readLock(file);
        if (other && isAlive(other.pid)) throw new ServerLockError(other.port, other.pid);
        if (attempt > 0) throw error;
        // shortcut: two servers that replace one stale lock at the same moment can both start;
        // move to an OS file lock (flock) if this is seen
        await rm(file, { force: true });
      }
    }
  } finally {
    await rm(temp, { force: true });
  }
}
