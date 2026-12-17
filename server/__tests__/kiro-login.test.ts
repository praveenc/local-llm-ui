// @vitest-environment node
import { spawn } from 'child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createServer } from 'http';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroLoginEvent } from '../../src/utils/kiroLogin.ts';
import type { KiroStatus } from '../../src/utils/kiroStatus.ts';
import { createKiroProxy } from '../kiro-proxy.ts';
import type { KiroEnvironment } from '../kiro/binary.ts';
import { KiroLoginBusyError, createKiroLogin } from '../kiro/login.ts';
import type { KiroLogin } from '../kiro/login.ts';

const STARTED = { state: 'started', runId: expect.any(String) as string };
const CODE = 'FVVW-JCBH';
const GOOD_URL = `https://view.awsapps.com/start/#/device?user_code=${CODE}`;

// A fake kiro-cli. `login` prints a code and a URL (with color codes and spinner noise), writes
// its pid, and waits for the file FAKE_APPROVE before it exits with 0. FAKE_MODE changes that.
const FAKE_SCRIPT = `#!${process.execPath}
const fs = require('fs');
const { spawn } = require('child_process');
const args = process.argv.slice(2);
const env = process.env;
if (env.FAKE_LOG) fs.appendFileSync(env.FAKE_LOG, args.join(' ') + '\\n');
if (args[0] === '--version') {
  process.stdout.write('kiro-cli 3.6.0\\n');
} else if (args[0] === 'logout') {
  setTimeout(() => {
    process.stdout.write('You are now logged out\\n');
    process.exitCode = Number(env.FAKE_LOGOUT_CODE ?? 0);
  }, Number(env.FAKE_LOGOUT_DELAY ?? 0));
} else if (args[0] === 'login') {
  fs.writeFileSync(env.FAKE_PID_FILE, String(process.pid));
  // A kiro-cli that takes a moment to stop after SIGTERM
  if (env.FAKE_TERM_DELAY) {
    process.on('SIGTERM', () => setTimeout(() => process.exit(143), Number(env.FAKE_TERM_DELAY)));
  }
  if (env.FAKE_NO_COLOR_CHECK) fs.writeFileSync(env.FAKE_NO_COLOR_CHECK, String(env.NO_COLOR));
  if (env.FAKE_GRANDCHILD) {
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(env.FAKE_GRANDCHILD, String(grandchild.pid));
  }
  const url = env.FAKE_URL ?? '${GOOD_URL}';
  const prompt = '\\n\\x1b[1mConfirm the following code in the browser\\x1b[0m\\n';
  if (env.FAKE_MODE === 'print-then-fail') {
    process.stdout.write(prompt + 'Code: ${CODE}\\n\\nOpen this URL: ' + url + '\\n');
    setTimeout(() => process.exit(1), 100);
  } else if (env.FAKE_MODE === 'url-first') {
    process.stdout.write(prompt + 'Open this URL: ' + url + '\\n');
    setTimeout(() => process.stdout.write('Code: ${CODE}\\n'), 100);
    setInterval(() => {}, 1000);
  } else if (env.FAKE_MODE === 'second-url') {
    process.stdout.write(prompt + 'Code: ${CODE}\\nOpen this URL: ' + url + '\\n');
    setTimeout(() => process.stdout.write('Open this URL: ' + env.FAKE_SECOND_URL + '\\n'), 200);
    setInterval(() => {}, 1000);
  } else if (env.FAKE_MODE === 'fail') {
    process.stdout.write('\\x1b[2K\\r▰▱▱ Logging in...');
    setTimeout(() => {
      process.stderr.write('\\x1b[31m' + (env.FAKE_ERROR ?? 'error: InvalidRequestException') + '\\x1b[0m\\n');
      process.exit(1);
    }, 100);
  } else {
    process.stdout.write(prompt + 'Code: ${CODE}\\n\\nOpen this URL: ' + url + '\\n');
    process.stdout.write('\\r\\x1b[2K\\x1b[36m▰▱▱\\x1b[0m Logging in...');
    const timer = setInterval(() => {
      if (env.FAKE_APPROVE && fs.existsSync(env.FAKE_APPROVE)) {
        clearInterval(timer);
        process.stdout.write('\\r\\x1b[2KLogged in\\n');
        process.exit(0);
      }
    }, 50);
  }
}
`;

const SIGNED_OUT: KiroStatus = {
  state: 'signed-out',
  path: '~/.local/bin/kiro-cli',
  version: '3.6.0',
};
const SIGNED_IN: KiroStatus = {
  state: 'signed-in',
  path: '~/.local/bin/kiro-cli',
  version: '3.6.0',
  account: { type: 'builder-id', email: 'me@example.com' },
};

let root: string;
let counter = 0;

interface Setup {
  environment: KiroEnvironment;
  log: string;
  pidFile: string;
  approve: string;
  grandchild: string;
  /** What the fake status reader returns */
  status: { current: KiroStatus };
  reader: {
    read: ReturnType<typeof vi.fn<(refresh?: boolean) => Promise<KiroStatus>>>;
    /** Gives what `read` gives, so a test sets one mock for both */
    readFresh: ReturnType<typeof vi.fn<() => Promise<KiroStatus>>>;
  };
}

async function setup(env: Record<string, string> = {}, withBinary = true): Promise<Setup> {
  counter += 1;
  const dir = path.join(root, `case-${counter}`);
  const home = path.join(dir, 'home');
  const binDir = path.join(dir, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(binDir, { recursive: true });
  if (withBinary) {
    const file = path.join(binDir, 'kiro-cli');
    await writeFile(file, FAKE_SCRIPT);
    await chmod(file, 0o755);
  }
  const log = path.join(dir, 'runs.log');
  const pidFile = path.join(dir, 'pid');
  const approve = path.join(dir, 'approve');
  const grandchild = path.join(dir, 'grandchild');
  const status = { current: SIGNED_OUT };
  const read = vi.fn<(refresh?: boolean) => Promise<KiroStatus>>(async () => status.current);
  return {
    log,
    pidFile,
    approve,
    grandchild,
    status,
    reader: { read, readFresh: vi.fn(() => read(true)) },
    environment: {
      env: {
        PATH: binDir,
        HOME: home,
        FAKE_LOG: log,
        FAKE_PID_FILE: pidFile,
        FAKE_APPROVE: approve,
        ...env,
      },
      home,
      platform: 'linux',
    },
  };
}

async function runs(log: string): Promise<string[]> {
  try {
    return (await readFile(log, 'utf8')).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => Promise<T | undefined> | T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > end) throw new Error('timed out waiting for a condition');
    await sleep(20);
  }
}

/**
 * The pid in `file`, once the fake has written it. `writeFileSync` makes the file empty before it
 * writes, so a read in between gets "": that is not a pid. `Number("")` is 0, and a check of pid 0
 * asks about the test's own process group, which never goes away (a busy host widens the gap).
 */
async function readPid(file: string): Promise<number> {
  return until(async () => {
    const pid = Number((await readFile(file, 'utf8').catch(() => '')).trim());
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  });
}

/** A sign-in timeout that only the test fires (see holdTimeouts) */
const HELD_TIMEOUT_MS = 3_600_000;

/**
 * Catches the sign-in timer of `HELD_TIMEOUT_MS`, and returns a function that fires the newest one.
 * A short real timeout races the spawn of the fake kiro-cli: on a busy host it fires before the
 * fake writes its pid or prints its code. The test fires the timer when the fake is ready.
 */
function holdTimeouts(): () => void {
  const realSetTimeout = globalThis.setTimeout;
  const held: Array<() => void> = [];
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms?: number) => {
    if (ms === HELD_TIMEOUT_MS) held.push(callback);
    return realSetTimeout(callback, ms);
  }) as typeof setTimeout);
  return () => {
    const fire = held.at(-1);
    if (!fire) throw new Error('no sign-in timeout is set');
    fire();
  };
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function expectGone(pid: number): Promise<void> {
  expect(pid).toBeGreaterThan(0);
  await until(() => !isAlive(pid) || undefined, 6000);
  expect(isAlive(pid)).toBe(false);
}

const pids: number[] = [];
afterEach(() => {
  // Never leave a fake process behind when a test fails
  for (const pid of pids.splice(0)) {
    // Never pid 0 or less: that is the test's own process group
    if (!(pid > 0)) continue;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // Gone
    }
  }
});

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'kiro-login-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function newLogin(s: Setup, timeoutMs?: number): KiroLogin {
  return createKiroLogin({ environment: s.environment, statusReader: s.reader, timeoutMs });
}

/** Starts a sign-in and collects its events */
function begin(
  login: KiroLogin,
  method: Parameters<KiroLogin['start']>[0] = { method: 'builder-id' }
) {
  const events: KiroLoginEvent[] = [];
  const finished = login.start(method, (event) => events.push(event));
  const has = (state: KiroLoginEvent['state']) => events.some((event) => event.state === state);
  return { events, finished, has };
}

describe('the pid helper of these tests', () => {
  it('waits for the pid, not for the empty file that a write makes first', async () => {
    const file = path.join(root, 'pid-race');
    await writeFile(file, '');
    const read = readPid(file);
    await sleep(60);
    await writeFile(file, '4242');
    expect(await read).toBe(4242);
  });
});

describe('kiro login', () => {
  it('runs login with the Builder ID arguments, and nothing else', async () => {
    const s = await setup();
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    expect(await runs(s.log)).toEqual(['login --license free --use-device-flow']);
  });

  it('runs login with the Identity Center arguments', async () => {
    const s = await setup({
      FAKE_URL: 'https://amzn.awsapps.com/start/#/device?user_code=FVVW-JCBH',
    });
    const login = newLogin(s);
    const run = begin(login, {
      method: 'identity-center',
      startUrl: 'https://amzn.awsapps.com/start',
      region: 'us-east-1',
    });
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    expect(await runs(s.log)).toEqual([
      'login --license pro --identity-provider https://amzn.awsapps.com/start --region us-east-1 --use-device-flow',
    ]);
  });

  it('allows the host of the start URL when it is not on awsapps.com', async () => {
    const s = await setup({
      FAKE_URL: `https://ssoins-1.portal.us-east-1.app.aws/#/device?user_code=${CODE}`,
    });
    const login = newLogin(s);
    const run = begin(login, {
      method: 'identity-center',
      startUrl: 'https://ssoins-1.portal.us-east-1.app.aws',
      region: 'us-east-1',
    });
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    expect(run.events.map((event) => event.state)).toEqual(['started', 'code', 'done']);
  });

  it('sends started, one code event, and done with the refreshed status', async () => {
    const s = await setup({ FAKE_NO_COLOR_CHECK: path.join(root, `nocolor-${counter + 1}`) });
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    expect(login.isBusy()).toBe(true);
    // The code is sent once, though the output also has spinner lines and color codes
    await sleep(200);
    expect(run.events).toEqual([STARTED, { state: 'code', code: CODE, url: GOOD_URL }]);

    s.status.current = SIGNED_IN;
    await writeFile(s.approve, '');
    await run.finished;
    expect(run.events.at(-1)).toEqual({ state: 'done', status: SIGNED_IN });
    expect(run.events).toHaveLength(3);
    expect(s.reader.readFresh).toHaveBeenCalledTimes(1);
    expect(login.isBusy()).toBe(false);
    expect(await readFile(path.join(root, `nocolor-${counter}`), 'utf8')).toBe('1');
  });

  it('does not log the code or the URL', async () => {
    const s = await setup();
    const info = vi.spyOn(console, 'info');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    const logged = JSON.stringify([...info.mock.calls, ...warn.mock.calls]);
    expect(logged).toContain('[kiro] sign-in started');
    expect(logged).toContain('[kiro] sign-in ended: done');
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain('awsapps');
  });

  it('stops a login whose URL is not trusted', async () => {
    const s = await setup({ FAKE_URL: `https://awsapps.com.evil.example/?user_code=${CODE}` });
    const login = newLogin(s);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await run.finished;
    expect(run.events).toEqual([
      STARTED,
      { state: 'error', message: 'Kiro CLI sent a sign-in page that the app does not trust' },
    ]);
    await expectGone(pid);
  });

  it('does not trust an app.aws URL that is not the start URL', async () => {
    const s = await setup({ FAKE_URL: `https://other.portal.us-east-1.app.aws/?c=${CODE}` });
    const login = newLogin(s);
    const run = begin(login, {
      method: 'identity-center',
      startUrl: 'https://ssoins-1.portal.us-east-1.app.aws',
      region: 'us-east-1',
    });
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await run.finished;
    expect(run.events.at(-1)).toMatchObject({ state: 'error' });
    expect(run.has('code')).toBe(false);
    await expectGone(pid);
  });

  it('maps InvalidRequestException to a message about the start URL and the Region', async () => {
    const s = await setup({ FAKE_MODE: 'fail' });
    const run = begin(newLogin(s), {
      method: 'identity-center',
      startUrl: 'https://x.awsapps.com/start',
      region: 'us-east-1',
    });
    await run.finished;
    expect(run.events.at(-1)).toEqual({
      state: 'error',
      message: 'The start URL or the Region is not correct',
    });
  });

  it('shows the last line of output that is not a spinner line, without "error: "', async () => {
    const s = await setup({ FAKE_MODE: 'fail', FAKE_ERROR: `error: ${'x'.repeat(300)}` });
    const run = begin(newLogin(s));
    await run.finished;
    const last = run.events.at(-1);
    expect(last).toEqual({ state: 'error', message: 'x'.repeat(200) });
  });

  it('does not start when already signed in, or when Kiro CLI is old', async () => {
    const s = await setup();
    s.status.current = SIGNED_IN;
    const run = begin(newLogin(s));
    await run.finished;
    expect(run.events).toEqual([{ state: 'error', message: 'Already signed in' }]);
    expect(await runs(s.log)).toEqual([]);

    s.status.current = { state: 'unsupported', path: '~/kiro-cli', version: '2.37.1' };
    const old = begin(newLogin(s));
    await old.finished;
    expect(old.events).toEqual([{ state: 'error', message: 'Update Kiro CLI to version 3' }]);
    expect(await runs(s.log)).toEqual([]);
  });

  it('says so when Kiro CLI is not installed', async () => {
    const s = await setup({}, false);
    const run = begin(newLogin(s));
    await run.finished;
    expect(run.events).toEqual([{ state: 'error', message: 'Kiro CLI is not installed' }]);
  });

  it('times out, and the process group is gone', async () => {
    const fireTimeout = holdTimeouts();
    const s = await setup({ FAKE_GRANDCHILD: path.join(root, 'gc-timeout') });
    const login = newLogin(s, HELD_TIMEOUT_MS);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    const grandchild = await readPid(path.join(root, 'gc-timeout'));
    fireTimeout();
    await run.finished;
    expect(run.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in timed out' });
    await expectGone(pid);
    await expectGone(grandchild);
    expect(login.isBusy()).toBe(false);
  });

  it('cancels once, and the process group is gone', async () => {
    const s = await setup({ FAKE_GRANDCHILD: path.join(root, 'gc-cancel') });
    const login = newLogin(s);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await until(() => run.has('code') || undefined);
    expect(login.cancel()).toBe(true);
    expect(login.cancel()).toBe(false);
    await run.finished;
    expect(run.events.filter((event) => event.state === 'error')).toEqual([
      { state: 'error', message: 'Sign-in cancelled' },
    ]);
    await expectGone(pid);
    await expectGone(await readPid(path.join(root, 'gc-cancel')));
    expect(login.cancel()).toBe(false);
  });

  it('cancels a login that has not started its process yet', async () => {
    const s = await setup();
    const login = newLogin(s);
    const run = begin(login);
    expect(login.cancel()).toBe(true);
    await run.finished;
    expect(run.events).toEqual([{ state: 'error', message: 'Sign-in cancelled' }]);
    expect(await runs(s.log)).toEqual([]);
  });

  it('refuses a second sign-in while one runs', async () => {
    const s = await setup();
    const login = newLogin(s);
    const first = begin(login);
    // The slot is taken at once, before any await
    await expect(login.start({ method: 'builder-id' }, () => {})).rejects.toBeInstanceOf(
      KiroLoginBusyError
    );
    await expect(login.logout()).rejects.toBeInstanceOf(KiroLoginBusyError);
    pids.push(await readPid(s.pidFile));
    await until(() => first.has('code') || undefined);
    login.cancel();
    await first.finished;
    // After the end, a new sign-in can start
    const again = begin(login);
    await until(() => again.has('code') || undefined);
    login.cancel();
    await again.finished;
  });

  it('starts a new sign-in at once after the error of the old one, without the busy error', async () => {
    const fireTimeout = holdTimeouts();
    const s = await setup();
    const login = newLogin(s, HELD_TIMEOUT_MS);
    let second: ReturnType<typeof begin> | undefined;
    const events: KiroLoginEvent[] = [];
    const first = login.start({ method: 'builder-id' }, (event) => {
      events.push(event);
      // The caller asks again in the same moment as the error: the old run still holds its slot,
      // but it is not busy any more
      if (event.state === 'error' && !second) {
        expect(login.isBusy()).toBe(false);
        second = begin(login);
      }
    });
    pids.push(await readPid(s.pidFile));
    fireTimeout();
    await until(() => second);
    expect(events.at(-1)).toEqual({ state: 'error', message: 'Sign-in timed out' });

    await until(() => second?.has('code') || undefined);
    expect(second?.events.some((event) => event.state === 'error')).toBe(false);
    pids.push(await readPid(s.pidFile));
    login.cancel();
    await second?.finished;
    await first;
    expect(await runs(s.log)).toHaveLength(2);
  });

  it('starts no kiro-cli when close() runs while a start waits for the old run', async () => {
    const fireTimeout = holdTimeouts();
    const s = await setup({ FAKE_TERM_DELAY: '2000' });
    const login = newLogin(s, HELD_TIMEOUT_MS);
    const first = begin(login);
    const oldPid = await readPid(s.pidFile);
    pids.push(oldPid);
    // The fake prints the code after it sets its slow SIGTERM handler
    await until(() => first.has('code') || undefined);
    fireTimeout();
    expect(first.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in timed out' });
    // The old run sent its error, and its kiro-cli still stops
    expect(isAlive(oldPid)).toBe(true);

    // start() waits for the old run before its first await returns
    const second = begin(login);
    login.close();
    await second.finished;
    await first.finished;

    expect(await runs(s.log)).toEqual(['login --license free --use-device-flow']);
    expect(second.events).toEqual([]);
    expect(login.isBusy()).toBe(false);
  }, 10_000);

  it('returns at once, with no wait and no new kiro-cli, when the signal is already aborted', async () => {
    const fireTimeout = holdTimeouts();
    const s = await setup({ FAKE_TERM_DELAY: '2000' });
    const login = newLogin(s, HELD_TIMEOUT_MS);
    const first = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => first.has('code') || undefined);
    fireTimeout();
    expect(first.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in timed out' });

    const gone = new AbortController();
    gone.abort();
    const began = Date.now();
    await login.start({ method: 'builder-id' }, () => {}, gone.signal);
    expect(Date.now() - began).toBeLessThan(500);
    login.cancel();
    await first.finished;
    expect(await runs(s.log)).toHaveLength(1);
  }, 10_000);

  it('close() stops the process group and sends no events', async () => {
    const s = await setup({ FAKE_GRANDCHILD: path.join(root, 'gc-close') });
    const login = newLogin(s);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await until(() => run.has('code') || undefined);
    const seen = run.events.length;
    login.close();
    await run.finished;
    await expectGone(pid);
    await expectGone(await readPid(path.join(root, 'gc-close')));
    expect(run.events).toHaveLength(seen);
    expect(login.isBusy()).toBe(false);
  });

  it('sends the code when the URL comes before it', async () => {
    const s = await setup({ FAKE_MODE: 'url-first' });
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    expect(run.events).toEqual([STARTED, { state: 'code', code: CODE, url: GOOD_URL }]);
    login.cancel();
    await run.finished;
  });

  it('stops the login when an untrusted URL comes after the code was sent', async () => {
    const s = await setup({
      FAKE_MODE: 'second-url',
      FAKE_SECOND_URL: `https://evil.example/?user_code=${CODE}`,
      FAKE_GRANDCHILD: path.join(root, 'gc-second-url'),
    });
    const login = newLogin(s);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await run.finished;
    expect(run.events).toEqual([
      STARTED,
      { state: 'code', code: CODE, url: GOOD_URL },
      { state: 'error', message: 'Kiro CLI sent a sign-in page that the app does not trust' },
    ]);
    await expectGone(pid);
    await expectGone(await readPid(path.join(root, 'gc-second-url')));
  });

  it('trusts the SSO OIDC device page of the Region of the method', async () => {
    const s = await setup({
      FAKE_URL: `https://device.sso.eu-west-1.amazonaws.com/?user_code=${CODE}`,
    });
    const login = newLogin(s);
    const run = begin(login, {
      method: 'identity-center',
      startUrl: 'https://amzn.awsapps.com/start',
      region: 'eu-west-1',
    });
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    expect(run.events.map((event) => event.state)).toEqual(['started', 'code', 'done']);
  });

  it('does not trust the device page of another Region', async () => {
    const s = await setup({
      FAKE_URL: `https://device.sso.us-east-1.amazonaws.com/?user_code=${CODE}`,
    });
    const run = begin(newLogin(s), {
      method: 'identity-center',
      startUrl: 'https://amzn.awsapps.com/start',
      region: 'eu-west-1',
    });
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await run.finished;
    expect(run.has('code')).toBe(false);
    expect(run.events.at(-1)).toMatchObject({ state: 'error' });
    await expectGone(pid);
  });

  it('never shows an instruction line as the error', async () => {
    const s = await setup({ FAKE_MODE: 'print-then-fail' });
    const run = begin(newLogin(s));
    pids.push(await readPid(s.pidFile));
    await run.finished;
    expect(run.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in failed' });
  });

  it('shows a line that names an exception, and maps "Already logged in"', async () => {
    const s = await setup({ FAKE_MODE: 'fail', FAKE_ERROR: 'AccessDeniedException: no' });
    const run = begin(newLogin(s));
    await run.finished;
    expect(run.events.at(-1)).toEqual({ state: 'error', message: 'AccessDeniedException: no' });

    const again = await setup({ FAKE_MODE: 'fail', FAKE_ERROR: 'error: Already logged in' });
    const second = begin(newLogin(again));
    await second.finished;
    expect(second.events.at(-1)).toEqual({ state: 'error', message: 'Already signed in' });

    const plain = await setup({ FAKE_MODE: 'fail', FAKE_ERROR: 'Something happened' });
    const third = begin(newLogin(plain));
    await third.finished;
    expect(third.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in failed' });
  });

  it('kills the group when kiro-cli exits with an error and leaves a process behind', async () => {
    const gc = path.join(root, 'gc-fail');
    const s = await setup({ FAKE_MODE: 'fail', FAKE_GRANDCHILD: gc });
    const run = begin(newLogin(s));
    pids.push(await readPid(s.pidFile));
    const grandchild = await readPid(gc);
    await run.finished;
    expect(run.events.at(-1)).toMatchObject({ state: 'error' });
    await expectGone(grandchild);
  });

  it('kills the group after a sign-in that works, too', async () => {
    const gc = path.join(root, 'gc-done');
    const s = await setup({ FAKE_GRANDCHILD: gc });
    const run = begin(newLogin(s));
    pids.push(await readPid(s.pidFile));
    const grandchild = await readPid(gc);
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await run.finished;
    expect(run.events.at(-1)).toMatchObject({ state: 'done' });
    await expectGone(grandchild);
  });

  it('cancels only the run with the given id', async () => {
    const s = await setup();
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    const started = run.events[0] as { runId: string };
    expect(login.cancel('another-run')).toBe(false);
    expect(login.isBusy()).toBe(true);
    expect(login.cancel(started.runId)).toBe(true);
    await run.finished;
    expect(run.events.at(-1)).toEqual({ state: 'error', message: 'Sign-in cancelled' });
  });

  it('signals no exited group when a cancel comes during the status read after the exit', async () => {
    const s = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    s.reader.readFresh.mockImplementation(async () => {
      await gate;
      return SIGNED_IN;
    });
    const login = newLogin(s);
    const run = begin(login);
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    await until(() => run.has('code') || undefined);
    await writeFile(s.approve, '');
    await until(() => s.reader.readFresh.mock.calls.length > 0 || undefined);
    const kill = vi.spyOn(process, 'kill');
    expect(login.cancel()).toBe(true);
    release();
    await run.finished;
    expect(kill).not.toHaveBeenCalledWith(-pid, 'SIGTERM');
    // kiro-cli signed in before the cancel: the run says so
    expect(run.events.at(-1)).toEqual({ state: 'done', status: SIGNED_IN });
  });

  it('signs out after a sign-in that ended but still stops its process', async () => {
    const s = await setup({ FAKE_TERM_DELAY: '500' });
    const login = newLogin(s);
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    expect(login.cancel()).toBe(true);
    // The run sent its end event; its kiro-cli stops in 500 ms
    await expect(login.logout()).resolves.toEqual(SIGNED_OUT);
    await run.finished;
    expect((await runs(s.log)).at(-1)).toBe('logout');
  });

  it('refuses a sign-in while kiro-cli logout runs, and a second logout', async () => {
    const s = await setup({ FAKE_LOGOUT_DELAY: '400' });
    const login = newLogin(s);
    const logout = login.logout();
    expect(login.isSigningOut()).toBe(true);
    await expect(login.start({ method: 'builder-id' }, () => {})).rejects.toThrow(
      'Signing out. Try again in a moment.'
    );
    await expect(login.logout()).rejects.toThrow('Signing out. Try again in a moment.');
    await logout;
    expect(login.isSigningOut()).toBe(false);
    expect(await runs(s.log)).toEqual(['logout']);
    // Free again
    const run = begin(login);
    pids.push(await readPid(s.pidFile));
    await until(() => run.has('code') || undefined);
    login.cancel();
    await run.finished;
  });

  it('signs out with kiro-cli logout and returns the refreshed status', async () => {
    const s = await setup();
    s.status.current = SIGNED_IN;
    const login = newLogin(s);
    s.reader.read.mockImplementation(async () => {
      // The status is read after logout ran
      return (await runs(s.log)).includes('logout') ? SIGNED_OUT : SIGNED_IN;
    });
    await expect(login.logout()).resolves.toEqual(SIGNED_OUT);
    expect(await runs(s.log)).toEqual(['logout']);
    expect(s.reader.readFresh).toHaveBeenCalledTimes(1);
  });

  it('gives an error when logout fails and the account is still signed in', async () => {
    const s = await setup({ FAKE_LOGOUT_CODE: '1' });
    s.status.current = SIGNED_IN;
    await expect(newLogin(s).logout()).rejects.toThrow('Kiro CLI could not sign out');
  });
});

// ─── The end of the server ───────────────────────────────────────────────────

const LOGIN_MODULE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../kiro/login.ts');

describe('kiro login when the server process ends', () => {
  it.each(['SIGINT', 'SIGHUP'] as const)(
    'kills the login group on %s (Ctrl+C, a closed terminal)',
    async (signal) => {
      const s = await setup({ FAKE_GRANDCHILD: path.join(root, `gc-${signal}`) });
      const script = path.join(root, `server-${signal}.mjs`);
      await writeFile(
        script,
        `import { createKiroLogin } from ${JSON.stringify(LOGIN_MODULE)};
const login = createKiroLogin({
  environment: ${JSON.stringify(s.environment)},
  statusReader: { read: async () => (${JSON.stringify(SIGNED_OUT)}) },
});
console.info = () => {};
void login.start({ method: 'builder-id' }, (event) => {
  if (event.state === 'code') process.stdout.write('code\\n');
});
`
      );
      const server = spawn(
        process.execPath,
        ['--experimental-strip-types', '--no-warnings', script],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      const exited = new Promise<NodeJS.Signals | null>((resolve) =>
        server.once('exit', (_code, sig) => resolve(sig))
      );
      try {
        await new Promise<void>((resolve, reject) => {
          server.stdout.on('data', (chunk: Buffer) => {
            if (chunk.toString().includes('code')) resolve();
          });
          void exited.then(() => reject(new Error('the server ended early')));
        });
        const pid = await readPid(s.pidFile);
        const grandchild = await readPid(path.join(root, `gc-${signal}`));
        pids.push(pid);
        server.kill(signal);
        expect(await exited).toBe(signal);
        await until(() => (!isAlive(pid) && !isAlive(grandchild)) || undefined, 2000);
      } finally {
        server.kill('SIGKILL');
      }
    }
  );
});

// ─── HTTP ────────────────────────────────────────────────────────────────────

/** Reads the SSE events of a response one at a time */
function eventStream(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next(): Promise<KiroLoginEvent | 'DONE' | undefined> {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          // A `: ping` comment can come at any time; the browser skips it too
          if (block.startsWith(':')) continue;
          const data = block.replace(/^data: /, '');
          return data === '[DONE]' ? 'DONE' : (JSON.parse(data) as { login: KiroLoginEvent }).login;
        }
        const { value, done } = await reader.read();
        if (done) return undefined;
        buffer += decoder.decode(value, { stream: true });
      }
    },
    async all() {
      const events: Array<KiroLoginEvent | 'DONE'> = [];
      for (let event = await this.next(); event; event = await this.next()) events.push(event);
      return events;
    },
  };
}

describe('/api/kiro login routes', () => {
  let server: Server;
  let base: string;
  let s: Setup;
  let proxy: ReturnType<typeof createKiroProxy>;
  /** The runId of the started event of a stream */
  const runIdOf = (event: KiroLoginEvent | 'DONE' | undefined) =>
    (event as { runId: string }).runId;

  const post = (route: string, body?: unknown, signal?: AbortSignal) =>
    fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal,
    });

  async function listen(extra: { loginTimeoutMs?: number } = {}) {
    proxy = createKiroProxy({
      reader: s.reader,
      environment: s.environment,
      loginHeartbeatMs: 100,
      ...extra,
    });
    server = createServer((req, res) => {
      void proxy(req, res, () => {
        res.statusCode = 418;
        res.end('next');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async function stop() {
    proxy.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  beforeEach(async () => {
    s = await setup();
    await listen();
  });

  afterEach(stop);

  /**
   * Serves the routes with a sign-in timeout that the test fires and a kiro-cli that stops 2 s
   * after SIGTERM. Then runs a sign-in until its timeout error: its run still holds the slot.
   */
  async function signInUntilTimeout() {
    await stop();
    s.environment.env.FAKE_TERM_DELAY = '2000';
    const fireTimeout = holdTimeouts();
    await listen({ loginTimeoutMs: HELD_TIMEOUT_MS });
    const first = eventStream(await post('/api/kiro/login', { method: 'builder-id' }));
    expect(await first.next()).toEqual(STARTED);
    expect(await first.next()).toEqual({ state: 'code', code: CODE, url: GOOD_URL });
    const oldPid = await readPid(s.pidFile);
    pids.push(oldPid);
    fireTimeout();
    expect(await first.next()).toEqual({ state: 'error', message: 'Sign-in timed out' });
    // The old kiro-cli did not stop yet, so the test covers the wait
    expect(isAlive(oldPid)).toBe(true);
    return { first, oldPid };
  }

  it('streams the events of a sign-in, then [DONE]', async () => {
    const response = await post('/api/kiro/login', { method: 'builder-id' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const stream = eventStream(response);
    expect(await stream.next()).toEqual(STARTED);
    expect(await stream.next()).toEqual({ state: 'code', code: CODE, url: GOOD_URL });
    pids.push(await readPid(s.pidFile));
    s.status.current = SIGNED_IN;
    await writeFile(s.approve, '');
    expect(await stream.all()).toEqual([{ state: 'done', status: SIGNED_IN }, 'DONE']);
  });

  it('answers 400 for a body that is not valid', async () => {
    for (const body of [
      { method: 'nope' },
      { method: 'identity-center', startUrl: 'https://evil.example', region: 'us-east-1' },
      { method: 'identity-center', startUrl: 'https://x.awsapps.com/start', region: '--help' },
    ]) {
      const response = await post('/api/kiro/login', body);
      expect(response.status).toBe(400);
      expect(typeof ((await response.json()) as { error: unknown }).error).toBe('string');
    }
    const notJson = await fetch(`${base}/api/kiro/login`, { method: 'POST', body: '{' });
    expect(notJson.status).toBe(400);
    expect(await runs(s.log)).toEqual([]);
  });

  it('answers 413 for a body over 16 KB', async () => {
    const response = await post('/api/kiro/login', { method: 'x'.repeat(20_000) });
    expect(response.status).toBe(413);
  });

  it('answers 413 for a sign-out body over 1 KB and does not run kiro-cli logout', async () => {
    s.status.current = SIGNED_IN;
    const response = await post('/api/kiro/logout', { x: 'a'.repeat(3000) });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Request body too large' });
    expect(await runs(s.log)).toEqual([]);
  });

  it('answers 405 with Allow: POST for other methods', async () => {
    for (const route of ['/api/kiro/login', '/api/kiro/login/cancel', '/api/kiro/logout']) {
      const response = await fetch(`${base}${route}`);
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
    expect((await fetch(`${base}/api/kiro/other`, { method: 'POST' })).status).toBe(404);
  });

  it('answers 409 while a sign-in runs', async () => {
    const first = await post('/api/kiro/login', { method: 'builder-id' });
    const stream = eventStream(first);
    await stream.next();
    await stream.next();
    pids.push(await readPid(s.pidFile));
    const second = await post('/api/kiro/login', { method: 'builder-id' });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'A sign-in is already running' });
    const logout = await post('/api/kiro/logout');
    expect(logout.status).toBe(409);
    expect(await logout.json()).toEqual({ error: 'A sign-in is running. Cancel it first.' });
    proxy.close();
    await stream.all();
  });

  it('answers 409 to a sign-in while a sign-out runs', async () => {
    s.environment.env.FAKE_LOGOUT_DELAY = '500';
    s.status.current = SIGNED_IN;
    const logout = post('/api/kiro/logout');
    await until(async () => (await runs(s.log)).includes('logout') || undefined);
    const login = await post('/api/kiro/login', { method: 'builder-id' });
    expect(login.status).toBe(409);
    expect(await login.json()).toEqual({ error: 'Signing out. Try again in a moment.' });
    expect((await logout).status).toBe(200);
    expect(await runs(s.log)).toEqual(['logout']);
  });

  it('starts a new sign-in after the error of the old one while the old kiro-cli stops, without 409', async () => {
    const { first, oldPid } = await signInUntilTimeout();

    // Try again, then Continue
    const again = await post('/api/kiro/login', { method: 'builder-id' });
    expect(again.status).toBe(200);
    const second = eventStream(again);
    expect(await second.next()).toEqual(STARTED);
    expect(await second.next()).toEqual({ state: 'code', code: CODE, url: GOOD_URL });
    pids.push(
      await until(async () => {
        const pid = await readPid(s.pidFile);
        return pid !== oldPid ? pid : undefined;
      })
    );
    expect(isAlive(oldPid)).toBe(false);
    expect(await runs(s.log)).toHaveLength(2);
    expect(await first.all()).toEqual(['DONE']);
    // afterEach stops the second sign-in
  }, 10_000);

  it('starts no kiro-cli when the request closes while it waits for the old sign-in', async () => {
    const { oldPid } = await signInUntilTimeout();

    const gone = new AbortController();
    const again = await post('/api/kiro/login', { method: 'builder-id' }, gone.signal);
    // The headers come before start(), so the route waits for the old run now
    expect(again.status).toBe(200);
    gone.abort();
    await expectGone(oldPid);

    // The slot is free: a sign-out does not get 409. The old run frees it after its pipes close.
    // A wrong new kiro-cli would hold the slot, so the sign-out would get 409 to the end.
    await until(async () => (await post('/api/kiro/logout')).status === 200 || undefined);
    expect(await runs(s.log)).toEqual(['login --license free --use-device-flow', 'logout']);
  }, 10_000);

  it('sends the normalized start URL to kiro-cli', async () => {
    s.environment.env.FAKE_URL = `https://x.awsapps.com/start/#/device?user_code=${CODE}`;
    const response = await post('/api/kiro/login', {
      method: 'identity-center',
      startUrl: 'https://X\uFF0Eawsapps\uFF0Ecom/start',
      region: 'eusc-de-east-1',
    });
    const stream = eventStream(response);
    await stream.next();
    await stream.next();
    pids.push(await readPid(s.pidFile));
    expect(await runs(s.log)).toEqual([
      'login --license pro --identity-provider https://x.awsapps.com/start --region eusc-de-east-1 --use-device-flow',
    ]);
    proxy.close();
    await stream.all();
  });

  it('sends a : ping comment while the sign-in waits, and none after [DONE]', async () => {
    const response = await post('/api/kiro/login', { method: 'builder-id' });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const code = 'data: {"login":{"state":"code"';
    // Read to a ping after the code: on a busy machine the fake kiro-cli prints its code late
    const pingAfterCode = () =>
      text.includes(code) && text.includes(': ping\n\n', text.indexOf(code));
    while (!pingAfterCode()) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(pingAfterCode()).toBe(true);
    pids.push(await readPid(s.pidFile));
    await writeFile(s.approve, '');
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text.trimEnd().endsWith('data: [DONE]')).toBe(true);
    // The stream is closed: a timer that still wrote would throw or keep the server busy
    await sleep(300);
  });

  it('stops the sign-in when the client goes away', async () => {
    const controller = new AbortController();
    const response = await post('/api/kiro/login', { method: 'builder-id' }, controller.signal);
    const stream = eventStream(response);
    await stream.next();
    await stream.next();
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    controller.abort();
    await expectGone(pid);
    // The slot is free again: a sign-out no longer gets 409
    await until(async () => (await post('/api/kiro/logout')).status === 200 || undefined);
  });

  it('cancels with /login/cancel and the run id, and the stream ends with the cancel message', async () => {
    expect(await (await post('/api/kiro/login/cancel')).json()).toEqual({ cancelled: false });
    const response = await post('/api/kiro/login', { method: 'builder-id' });
    const stream = eventStream(response);
    const runId = runIdOf(await stream.next());
    await stream.next();
    const pid = await readPid(s.pidFile);
    pids.push(pid);
    // Without the id, or with the id of another run, nothing stops
    for (const body of [{}, { runId: 'old-run' }, { runId: 5 }]) {
      expect(await (await post('/api/kiro/login/cancel', body)).json()).toEqual({
        cancelled: false,
      });
    }
    expect(isAlive(pid)).toBe(true);
    const cancel = await post('/api/kiro/login/cancel', { runId });
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toEqual({ cancelled: true });
    expect(await stream.all()).toEqual([{ state: 'error', message: 'Sign-in cancelled' }, 'DONE']);
    await expectGone(pid);
  });

  it('signs out with /logout and returns the status', async () => {
    s.status.current = SIGNED_IN;
    s.reader.read.mockImplementation(async () =>
      (await runs(s.log)).includes('logout') ? SIGNED_OUT : SIGNED_IN
    );
    const response = await post('/api/kiro/logout');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(SIGNED_OUT);
    expect(await runs(s.log)).toEqual(['logout']);
  });

  it('still answers /status', async () => {
    const response = await fetch(`${base}/api/kiro/status`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...SIGNED_OUT,
      folder: { path: '~/.local-llm-ui/kiro', isDefault: true },
    });
  });
});
