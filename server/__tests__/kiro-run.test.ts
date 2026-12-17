// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { runKiro } from '../kiro/run.ts';

describe('runKiro', () => {
  it('gives the error code of a program that cannot start, not its host path', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kiro-run-'));
    try {
      const file = join(dir, 'kiro-cli');
      await writeFile(file, '#!/bin/sh\n', { mode: 0o600 }); // not executable: EACCES
      const run = runKiro(file, ['--version'], { timeoutMs: 5000, env: {} });
      await expect(run).rejects.toThrow('could not run (EACCES)');
      await expect(run).rejects.not.toThrow(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('resolves with code null when a signal ends the program', async () => {
    const run = runKiro(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"], {
      timeoutMs: 5000,
      env: {},
    });
    await expect(run).resolves.toMatchObject({ code: null });
  });
});
