// @vitest-environment node
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroStatus } from '../../src/utils/kiroStatus.ts';
import { createKiroSessionsHandler } from '../kiro/sessions.ts';
import type { KiroSessionsAgent } from '../kiro/sessions.ts';

const OLD = 'sess_11111111-1111-4111-8111-111111111111';
const NEW = 'sess_22222222-2222-4222-8222-222222222222';
const SIGNED_IN: KiroStatus = {
  state: 'signed-in',
  path: '~/.local/bin/kiro-cli',
  version: '3.6.1',
  account: { type: 'builder-id', email: 'you@example.com' },
};
const entry = (sessionId: string) => ({
  sessionId,
  cwd: '/work/project',
  title: 'Chat',
  updatedAt: new Date().toISOString(),
});

describe('a session list that is requested after _kiro/sessions/changed', () => {
  beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  async function setup() {
    let notify: (method: string) => void = () => {};
    let finishFirst: (sessions: unknown[]) => void = () => {};
    const listSessions = vi
      .fn()
      // The first list ends only when the test says so. Later lists see the new session.
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = (sessions) => resolve({ sessions })))
      )
      .mockResolvedValue({ sessions: [entry(OLD), entry(NEW)] });
    const agent = {
      listSessions,
      onAgentNotification: (l: (method: string) => void) => ((notify = l), () => undefined),
    } as unknown as KiroSessionsAgent;
    const read = vi.fn(async () => SIGNED_IN);
    const handler = createKiroSessionsHandler({ agent, statusReader: { read } });
    const server = createServer((req, res) => void handler.list(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async () =>
      (await (
        await fetch(url, {
          method: 'POST',
          body: '{}',
          headers: { 'Content-Type': 'application/json' },
        })
      ).json()) as {
        sessions: Array<{ sessionId: string }>;
      };
    const close = async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    return {
      listSessions,
      read,
      post,
      close,
      notify: (method: string) => notify(method),
      finishFirst: (sessions: unknown[]) => finishFirst(sessions),
    };
  }

  it('does not get the list that Kiro started before the change', async () => {
    const s = await setup();
    try {
      const before = s.post(); // the list starts: Kiro has only the old session
      await vi.waitFor(() => expect(s.listSessions).toHaveBeenCalledTimes(1));
      s.notify('_kiro/sessions/changed'); // a new session is created
      const after = s.post(); // the user opens the sidebar again
      await vi.waitFor(() => expect(s.read).toHaveBeenCalledTimes(2)); // the handler has the request
      s.finishFirst([entry(OLD)]);
      await before;

      expect((await after).sessions.map((x) => x.sessionId)).toContain(NEW);
    } finally {
      await s.close();
    }
  });

  it('keeps the new list running when the old list ends first, and shares it', async () => {
    const s = await setup();
    try {
      const before = s.post();
      await vi.waitFor(() => expect(s.listSessions).toHaveBeenCalledTimes(1));
      s.notify('_kiro/sessions/changed');
      const after = s.post();
      await vi.waitFor(() => expect(s.listSessions).toHaveBeenCalledTimes(2));
      s.finishFirst([entry(OLD)]);
      await before;
      // A third request joins the new list or reads its cache. It does not start a list.
      const third = s.post();

      expect((await after).sessions.map((x) => x.sessionId)).toContain(NEW);
      expect((await third).sessions.map((x) => x.sessionId)).toContain(NEW);
      expect(s.listSessions).toHaveBeenCalledTimes(2);
    } finally {
      await s.close();
    }
  });
});
