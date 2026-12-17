// @vitest-environment node
import * as childProcess from 'child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { spawnAgentProcess, stopProcessTree } from '../acp/process.ts';

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return { ...actual, execFile: vi.fn(actual.execFile) };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('stopProcessTree', () => {
  it('runs no ps for a child that has exited: its pid can belong to another process', async () => {
    const proc = spawnAgentProcess(process.execPath, ['-e', ''], { cwd: process.cwd(), env: {} });
    await proc.exited;
    await stopProcessTree(proc.child, { graceMs: 0, killMs: 200 });
    expect(vi.mocked(childProcess.execFile)).not.toHaveBeenCalledWith(
      'ps',
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
  });
});
