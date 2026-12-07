/**
 * One standalone server at a time (design 0001, D1-10): `~/.local-llm-ui/server.lock` (0600,
 * created with O_EXCL) holds `{ pid, port, version, startedAt }`. A lock whose process is gone is
 * replaced. The server removes the lock when it stops.
 */
import { open, readFile, rm } from 'node:fs/promises';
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

  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(file, 'wx', 0o600);
      try {
        await handle.writeFile(body);
      } finally {
        await handle.close();
      }
      return () => rm(file, { force: true });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST' || attempt > 0) throw error;
      const other = await readLock(file);
      if (other && isAlive(other.pid)) throw new ServerLockError(other.port, other.pid);
      await rm(file, { force: true });
    }
  }
}
