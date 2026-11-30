// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroStatus } from '../../src/utils/kiroStatus.ts';
import type { ConfigOption } from '../acp/types.ts';
import { createKiroModelList } from '../kiro/models.ts';

const account = (email: string): KiroStatus => ({
  state: 'signed-in',
  path: '~/.local/bin/kiro-cli',
  version: '3.5.0',
  account: { type: 'builder-id', email },
});
const modelOptions = (id: string): ConfigOption[] => [
  { id: 'model', type: 'select', currentValue: id, options: [{ value: id, name: id }] },
];

describe('a model list request for the new account', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it('does not join a load that started for the old account, and does not cache its result', async () => {
    let status = account('a@example.com');
    // The first session (account A) ends only when the test says so. Later sessions are for B.
    let finishA: (options: ConfigOption[]) => void = () => {};
    const agent = {
      newSession: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishA = (configOptions) => resolve({ sessionId: 's1', configOptions, cwd: '/w' });
            })
        )
        .mockResolvedValue({ sessionId: 's2', configOptions: modelOptions('model-b'), cwd: '/w' }),
      deleteSession: vi.fn(async () => undefined),
    };
    const list = createKiroModelList({
      agent,
      statusReader: { read: vi.fn(async () => status) },
      now: () => 0,
    });

    const forA = list.list();
    await vi.waitFor(() => expect(agent.newSession).toHaveBeenCalledTimes(1));

    status = account('b@example.com'); // The user signs in as another account.
    const forB = list.list(true);
    finishA(modelOptions('model-a'));
    await forA;

    const ids = async (p: ReturnType<typeof list.list>) => (await p).models.map((m) => m.id);
    expect(await ids(forB)).toEqual(['model-b']);
    // The cache must not keep A's models for B (TTL is one hour).
    expect(await ids(list.list())).toEqual(['model-b']);
  });

  it('does not cache the result of an old load that ends after the new one', async () => {
    let status = account('a@example.com');
    let finishA: (options: ConfigOption[]) => void = () => {};
    const agent = {
      newSession: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishA = (configOptions) => resolve({ sessionId: 's1', configOptions, cwd: '/w' });
            })
        )
        .mockResolvedValue({ sessionId: 's2', configOptions: modelOptions('model-b'), cwd: '/w' }),
      deleteSession: vi.fn(async () => undefined),
    };
    const list = createKiroModelList({
      agent,
      statusReader: { read: vi.fn(async () => status) },
      now: () => 0,
    });

    const forA = list.list();
    await vi.waitFor(() => expect(agent.newSession).toHaveBeenCalledTimes(1));
    status = account('b@example.com');
    const ids = async (p: ReturnType<typeof list.list>) => (await p).models.map((m) => m.id);
    const forB = list.list();
    // B starts its own load. It does not wait for A's load.
    await vi.waitFor(() => expect(agent.newSession).toHaveBeenCalledTimes(2));
    expect(await ids(forB)).toEqual(['model-b']);

    // A's load ends last. Its result goes only to the request that started it.
    finishA(modelOptions('model-a'));
    expect(await ids(forA)).toEqual(['model-a']);

    expect(await ids(list.list())).toEqual(['model-b']);
    expect(agent.newSession).toHaveBeenCalledTimes(2);
  });
});
