// @vitest-environment node
import { mkdtemp, rm } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RunResult } from '../kiro/run.ts';

// Each whoami run waits for the test to settle it, so the order of events is fixed.
const whoamiRuns: Array<(result: RunResult) => void> = [];

vi.mock('../kiro/binary.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../kiro/binary.ts')>()),
  resolveKiroBinary: async () => ({ path: '/fake/kiro-cli' }),
}));
vi.mock('../kiro/run.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../kiro/run.ts')>()),
  runKiro: (_file: string, args: string[]): Promise<RunResult> =>
    args[0] === '--version'
      ? Promise.resolve({ code: 0, stdout: 'kiro-cli 3.5.0\n', stderr: '' })
      : args[0] === 'logout'
        ? Promise.resolve({ code: 0, stdout: 'You are now logged out\n', stderr: '' })
        : new Promise((resolve) => whoamiRuns.push(resolve)),
}));

const { createKiroStatusReader } = await import('../kiro/status.ts');
const { createKiroProxy } = await import('../kiro-proxy.ts');

const SIGNED_OUT: RunResult = { code: 0, stdout: '{"account":null}\n', stderr: '' };
const SIGNED_IN: RunResult = {
  code: 0,
  stdout: '{"accountType":"IamIdentityCenter","email":"you@example.com"}\n',
  stderr: '',
};
const flush = () => new Promise((resolve) => setImmediate(resolve));
const newReader = () =>
  createKiroStatusReader({ environment: { env: {}, home: '/home/user', platform: 'linux' } });

describe('a fresh status read after an account change', () => {
  beforeEach(() => {
    whoamiRuns.length = 0;
  });

  it('runs a new whoami instead of joining a read that started before sign-in', async () => {
    const reader = newReader();

    // A page-focus read starts while the user is still signed out.
    const early = reader.read();
    await flush();
    expect(whoamiRuns).toHaveLength(1);

    // The sign-in finishes. The login code calls readFresh() and needs the new account.
    const afterSignIn = reader.readFresh();
    await flush();
    expect(whoamiRuns).toHaveLength(2);

    // The old whoami ends with the old answer.
    whoamiRuns[0](SIGNED_OUT);
    expect((await early).state).toBe('signed-out');
    whoamiRuns[1](SIGNED_IN);

    expect((await afterSignIn).state).toBe('signed-in');
    // The 30 s cache must not keep the old state either.
    expect((await reader.read()).state).toBe('signed-in');
    expect(whoamiRuns).toHaveLength(2);
  });

  it('does not let an old read that ends last write the cache', async () => {
    const reader = newReader();
    const early = reader.read();
    await flush();
    const afterSignIn = reader.readFresh();
    await flush();

    // The fresh run ends first, then the old run ends with the old answer.
    whoamiRuns[1](SIGNED_IN);
    expect((await afterSignIn).state).toBe('signed-in');
    whoamiRuns[0](SIGNED_OUT);
    await early;

    expect((await reader.read()).state).toBe('signed-in');
    expect(whoamiRuns).toHaveLength(2);
  });

  it('lets a later read join the fresh run, not the old one', async () => {
    const reader = newReader();
    void reader.read();
    await flush();
    const fresh = reader.readFresh();
    const later = reader.read(true);
    await flush();
    expect(whoamiRuns).toHaveLength(2);

    whoamiRuns[0](SIGNED_OUT);
    whoamiRuns[1](SIGNED_IN);
    expect(await later).toBe(await fresh);
    expect((await later).state).toBe('signed-in');
  });
});

describe('a sign-out through the Kiro proxy', () => {
  beforeEach(() => {
    whoamiRuns.length = 0;
  });

  it('gives the status of a new whoami, not of a status read that started before', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'kiro-status-fresh-'));
    // No injected reader: the proxy wires its own status reader into the sign-out
    const proxy = createKiroProxy({ environment: { env: {}, home, platform: 'linux' } });
    const server = createServer((req, res) => void proxy(req, res, () => res.end()));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // A page-focus status read starts while the user is still signed in.
    const early = fetch(`${base}/api/kiro/status`);
    const logout = (async () => {
      await vi.waitFor(() => expect(whoamiRuns).toHaveLength(1));
      return fetch(`${base}/api/kiro/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    })();
    try {
      // The sign-out must start its own whoami after kiro-cli logout.
      await vi.waitFor(() => expect(whoamiRuns).toHaveLength(2));

      whoamiRuns[0](SIGNED_IN);
      expect(((await (await early).json()) as { state: string }).state).toBe('signed-in');
      whoamiRuns[1](SIGNED_OUT);
      const response = await logout;
      expect(response.status).toBe(200);
      expect(((await response.json()) as { state: string }).state).toBe('signed-out');
    } finally {
      // A failed test must not leave a request open
      for (const settle of whoamiRuns) settle(SIGNED_OUT);
      await Promise.allSettled([early, logout]);
      proxy.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
    }
  });
});
