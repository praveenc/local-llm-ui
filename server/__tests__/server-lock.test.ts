// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ServerLockError, acquireServerLock } from '../server-lock.ts';

describe('acquireServerLock', () => {
  let home: string;
  const lockFile = () => join(home, '.local-llm-ui', 'server.lock');
  const writeLock = (content: string) => {
    mkdirSync(join(home, '.local-llm-ui'), { recursive: true, mode: 0o700 });
    writeFileSync(lockFile(), content, { mode: 0o600 });
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'server-lock-'));
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('writes a private lock with the pid and port, and release removes it', async () => {
    const release = await acquireServerLock(home, { port: 5173, version: '1.2.3' });
    expect(JSON.parse(readFileSync(lockFile(), 'utf8'))).toMatchObject({
      pid: process.pid,
      port: 5173,
      version: '1.2.3',
      startedAt: expect.any(String),
    });
    expect(statSync(lockFile()).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, '.local-llm-ui')).mode & 0o777).toBe(0o700);
    await release();
    expect(existsSync(lockFile())).toBe(false);
  });

  it('refuses a second server while the first one runs, with no path in the message', async () => {
    writeLock(JSON.stringify({ pid: process.pid, port: 5174 }));
    const error = await acquireServerLock(home, { port: 5173, version: '1' }).catch((e) => e);
    expect(error).toBeInstanceOf(ServerLockError);
    expect(error.message).toBe(
      'Local LLM UI already runs on port 5174 (pid ' + process.pid + '). Stop it first.'
    );
    expect(error.message).not.toContain(home);
  });

  it('replaces the lock of a process that is gone', async () => {
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    writeLock(JSON.stringify({ pid: gone, port: 5174 }));
    const release = await acquireServerLock(home, { port: 5173, version: '1' });
    expect(JSON.parse(readFileSync(lockFile(), 'utf8'))).toMatchObject({
      pid: process.pid,
      port: 5173,
    });
    await release();
  });

  it('release keeps a lock that another server holds now', async () => {
    const release = await acquireServerLock(home, { port: 5173, version: '1' });
    writeLock(JSON.stringify({ pid: process.pid + 1, port: 5174 }));
    await release();
    expect(JSON.parse(readFileSync(lockFile(), 'utf8')).port).toBe(5174);
  });

  it('leaves no temp file next to the lock', async () => {
    const release = await acquireServerLock(home, { port: 5173, version: '1' });
    expect(readdirSync(join(home, '.local-llm-ui'))).toEqual(['server.lock']);
    await release();
  });

  it('replaces a lock that a crash left half written', async () => {
    writeLock('{"pid":');
    const release = await acquireServerLock(home, { port: 5173, version: '1' });
    expect(JSON.parse(readFileSync(lockFile(), 'utf8')).pid).toBe(process.pid);
    await release();
  });
});
