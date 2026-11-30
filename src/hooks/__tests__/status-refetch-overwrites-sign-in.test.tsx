import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReactNode } from 'react';

import type { KiroStatus } from '../../utils/kiroStatus';
import { useKiroSignIn } from '../useKiroSignIn';
import { kiroStatusQueryOptions, useKiroStatus } from '../useKiroStatus';

const service = vi.hoisted(() => ({
  getStatus: vi.fn(),
  startLogin: vi.fn(),
  cancelLogin: vi.fn(),
  logout: vi.fn(),
}));
vi.mock('../../services', () => ({ kiroService: service }));
vi.mock('../useProviderSelection', () => ({ useEnabledProviders: () => ['kiro'] }));

const SIGNED_OUT: KiroStatus = { state: 'signed-out', path: '~/kiro-cli', version: '3.6.0' };
const SIGNED_IN: KiroStatus = {
  state: 'signed-in',
  path: '~/kiro-cli',
  version: '3.6.0',
  account: { type: 'builder-id', email: 'you@example.com' },
};

const PROJECT = { path: '~/project', isDefault: false };

describe('a status refetch that was already running when the account changed', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    vi.clearAllMocks();
    service.getStatus.mockReset();
    queryClient = new QueryClient();
    vi.stubGlobal(
      'open',
      vi.fn(() => null)
    );
  });

  /** The first load gives `first`. The next refetch waits until the test settles it. */
  function pendingRefetch(first: KiroStatus) {
    const refetch: { settle: (status: KiroStatus) => void } = { settle: () => {} };
    service.getStatus
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => new Promise<KiroStatus>((r) => (refetch.settle = r)));
    return refetch;
  }

  const startRefetch = async () => {
    const calls = service.getStatus.mock.calls.length;
    act(() => {
      void queryClient.refetchQueries({ queryKey: kiroStatusQueryOptions.queryKey });
    });
    await waitFor(() => expect(service.getStatus).toHaveBeenCalledTimes(calls + 1));
  };
  /** Ends the old refetch, and waits until React renders what the cache has then */
  const settleAndRender = async (
    refetch: { settle: (status: KiroStatus) => void },
    status: KiroStatus
  ) =>
    act(async () => {
      refetch.settle(status);
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  const shownState = () =>
    queryClient.getQueryData<KiroStatus>(kiroStatusQueryOptions.queryKey)?.state;

  it('does not overwrite the signed-in status', async () => {
    const refetch = pendingRefetch(SIGNED_OUT);
    // The sign-in stream sends `done` while that refetch is still pending.
    let sendDone: () => void = () => {};
    service.startLogin.mockImplementation(
      (_m: unknown, o: { onEvent: (e: { state: 'done'; status: KiroStatus }) => void }) => {
        sendDone = () => o.onEvent({ state: 'done', status: SIGNED_IN });
        return new Promise<void>(() => {});
      }
    );

    const { result } = renderHook(
      () => ({ query: useQuery(kiroStatusQueryOptions), signIn: useKiroSignIn() }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.query.data?.state).toBe('signed-out'));

    act(() => result.current.signIn.start({ method: 'builder-id' }));

    // A window focus starts a refetch. The server answers with the state from before sign-in.
    await startRefetch();

    act(() => sendDone());
    expect(queryClient.getQueryData(kiroStatusQueryOptions.queryKey)).toEqual(SIGNED_IN);

    await settleAndRender(refetch, SIGNED_OUT);

    expect(shownState()).toBe('signed-in');
  });

  it('does not overwrite the signed-out status after a sign-out', async () => {
    const refetch = pendingRefetch(SIGNED_IN);
    service.logout.mockResolvedValue(SIGNED_OUT);

    const { result } = renderHook(
      () => ({ query: useQuery(kiroStatusQueryOptions), signIn: useKiroSignIn() }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.query.data?.state).toBe('signed-in'));

    await startRefetch();
    await act(async () => {
      expect(await result.current.signIn.signOut()).toBe(true);
    });
    expect(shownState()).toBe('signed-out');

    await settleAndRender(refetch, SIGNED_IN);

    expect(shownState()).toBe('signed-out');
  });

  it('does not overwrite the status of a manual refresh', async () => {
    const refetch = pendingRefetch(SIGNED_OUT);

    const { result } = renderHook(() => useKiroStatus(), { wrapper });
    await waitFor(() => expect(result.current.status?.state).toBe('signed-out'));

    await startRefetch();
    service.getStatus.mockResolvedValueOnce(SIGNED_IN);
    await act(async () => result.current.refresh());
    expect(shownState()).toBe('signed-in');

    await settleAndRender(refetch, SIGNED_OUT);

    expect(result.current.status?.state).toBe('signed-in');
  });

  it('keeps the new folder when an older refetch ends', async () => {
    const refetch = pendingRefetch(SIGNED_IN);

    const { result } = renderHook(() => useKiroStatus(), { wrapper });
    await waitFor(() => expect(result.current.status?.state).toBe('signed-in'));

    await startRefetch();
    // The server stored the folder, so a new status read has it
    service.getStatus.mockResolvedValue({ ...SIGNED_IN, folder: PROJECT });
    act(() => result.current.setFolder(PROJECT));
    await waitFor(() => expect(result.current.status?.folder?.path).toBe('~/project'));

    await settleAndRender(refetch, SIGNED_IN);

    expect(result.current.status?.folder?.path).toBe('~/project');
  });

  it('shows a newer state of the cancelled refetch after a folder change', async () => {
    const refetch = pendingRefetch(SIGNED_IN);

    const { result } = renderHook(() => useKiroStatus(), { wrapper });
    await waitFor(() => expect(result.current.status?.state).toBe('signed-in'));

    // A chat request finds that Kiro is signed out, and the status refetch starts.
    await startRefetch();
    service.getStatus.mockResolvedValue({ ...SIGNED_OUT, folder: PROJECT });
    act(() => result.current.setFolder(PROJECT));
    await settleAndRender(refetch, SIGNED_OUT);

    await waitFor(() => expect(result.current.status?.state).toBe('signed-out'));
    expect(result.current.status?.folder?.path).toBe('~/project');
  });

  it('lets the first load finish when the folder changes before it ends', async () => {
    let settleFirst: (status: KiroStatus) => void = () => {};
    service.getStatus.mockImplementationOnce(
      () => new Promise<KiroStatus>((r) => (settleFirst = r))
    );

    const { result } = renderHook(() => useKiroStatus(), { wrapper });
    await waitFor(() => expect(service.getStatus).toHaveBeenCalledTimes(1));
    act(() => result.current.setFolder({ path: '~/project', isDefault: false }));
    await act(async () => settleFirst(SIGNED_IN));

    await waitFor(() => expect(result.current.status?.state).toBe('signed-in'));
  });
});
