// @vitest-environment node
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createProviderSettings } from '../provider-settings.ts';

// Wrap lstat so a test can make one call fail. Everything else is the real fs.
const lstatSpy = vi.hoisted(() => ({
  fail: undefined as NodeJS.ErrnoException | undefined,
  /** When set, the failing call waits for this promise before it fails */
  hold: undefined as Promise<void> | undefined,
  calls: 0,
}));
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  return {
    ...actual,
    lstat: ((...args: Parameters<typeof actual.lstat>) => {
      lstatSpy.calls += 1;
      const error = lstatSpy.fail;
      const hold = lstatSpy.hold;
      lstatSpy.fail = undefined;
      lstatSpy.hold = undefined;
      if (!error) return actual.lstat(...args);
      return hold ? hold.then(() => Promise.reject(error)) : Promise.reject(error);
    }) as typeof actual.lstat,
  };
});

let home: string;
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  lstatSpy.calls = 0;
  home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sm-f31-')));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

it('reads the saved choice again after a one-time read error (EIO)', async () => {
  const dir = path.join(home, '.local-llm-ui');
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'providers.json'),
    JSON.stringify({ version: 1, enabled: ['ollama'] })
  );
  const settings = createProviderSettings({ home });

  // First read: the disk fails once with an error that is not ENOENT
  lstatSpy.fail = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  await settings.read();

  // Second read: the file is fine now, so the saved choice must come back.
  // On main the first failure is cached: "not set up, every provider on" until a save or restart.
  expect(await settings.read()).toEqual({ configured: true, enabled: ['ollama'] });
});

it('keeps "not set up" when the file does not exist (ENOENT), without reading the disk again', async () => {
  const settings = createProviderSettings({ home });

  const first = await settings.read();
  const second = await settings.read();

  expect(first.configured).toBe(false);
  expect(second).toEqual(first);
  expect(lstatSpy.calls).toBe(1);
});

it('keeps a broken providers file as "not set up", without reading the disk again', async () => {
  const dir = path.join(home, '.local-llm-ui');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'providers.json'), '{ "version": 1, "enab');
  const settings = createProviderSettings({ home });

  const first = await settings.read();
  const second = await settings.read();

  // A broken file gives the same result on every read, so one warning is enough
  expect(first.configured).toBe(false);
  expect(second).toEqual(first);
  expect(lstatSpy.calls).toBe(1);
});

it('keeps "not set up" when the file is not readable (EACCES), without reading the disk again', async () => {
  const settings = createProviderSettings({ home });

  lstatSpy.fail = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
  const first = await settings.read();
  const second = await settings.read();

  expect(first.configured).toBe(false);
  expect(second).toEqual(first);
  expect(lstatSpy.calls).toBe(1);
});

it('keeps the saved choice when a read that started before the save fails', async () => {
  const settings = createProviderSettings({ home });

  // The read starts, and its disk call fails later (EIO)
  let failRead!: () => void;
  lstatSpy.hold = new Promise<void>((resolve) => (failRead = resolve));
  lstatSpy.fail = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  const slowRead = settings.read();

  // A save replaces the kept value while the read waits
  await settings.write(['ollama']);
  failRead();
  await slowRead;

  // The old read must not erase the saved choice: no new disk read, and the saved list
  const callsBefore = lstatSpy.calls;
  expect(await settings.read()).toEqual({ configured: true, enabled: ['ollama'] });
  expect(lstatSpy.calls).toBe(callsBefore);
});
