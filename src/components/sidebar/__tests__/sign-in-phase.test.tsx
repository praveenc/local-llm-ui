import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroLoginEvent } from '../../../utils/kiroLogin';
import type { KiroStatus } from '../../../utils/kiroStatus';
import { PreferencesDialog } from '../PreferencesDialog';

const SIGNED_OUT: KiroStatus = { state: 'signed-out', path: 'kiro-cli', version: '3.6.0' };
const SIGNED_IN: KiroStatus = {
  state: 'signed-in',
  path: 'kiro-cli',
  version: '3.6.0',
  account: { type: 'builder-id', email: 'dev@example.com' },
};
const URL_OK = 'https://view.awsapps.com/start/#/device?user_code=ABCD-EFGH';

const kiro = vi.hoisted(() => ({ status: undefined as KiroStatus | undefined, refresh: vi.fn() }));
vi.mock('../../../hooks/useKiroStatus', () => ({
  useKiroStatus: () => ({ ...kiro, isRefreshing: false }),
  KIRO_STATUS_QUERY_KEY: ['kiro-status'],
}));
const choice = vi.hoisted(() => ({ enabled: [] as string[] }));
vi.mock('../../../hooks/useProviderSelection', () => ({
  useEnabledProviders: () => choice.enabled,
  useSaveProviderSelection: () => async (enabled: string[]) => {
    choice.enabled = enabled;
    return { configured: true, enabled };
  },
}));
// The dialog reads the stored choice before it saves a switch
vi.mock('../../../services/providers', () => ({
  getProviderSelection: async () => ({ configured: true, enabled: choice.enabled }),
}));
// The sign-in server stream: the test sends the events and reads the abort signal
const login = vi.hoisted(() => ({
  signal: undefined as AbortSignal | undefined,
  send: (() => {}) as (event: unknown) => void,
}));
vi.mock('../../../services', () => ({
  kiroService: {
    startLogin: (_m: unknown, o: { signal: AbortSignal; onEvent: (e: unknown) => void }) => {
      login.signal = o.signal;
      login.send = o.onEvent;
      return new Promise<void>(() => {});
    },
    cancelLogin: async () => true,
    logout: async () => SIGNED_OUT,
  },
}));
vi.mock('../KiroChatDefaults', () => ({ KiroChatDefaults: () => null }));
vi.mock('../KiroSessionsChoice', () => ({ KiroSessionsChoice: () => null }));
vi.mock('../../chat/KiroUsageLine', () => ({ KiroUsageLine: () => null }));

const KEY = 'local-llm-ui-preferences';
const send = (event: KiroLoginEvent) => act(() => login.send(event));

function renderDialog() {
  const ui = () => (
    <QueryClientProvider client={client}>
      <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
    </QueryClientProvider>
  );
  const client = new QueryClient();
  const view = render(ui());
  return { rerender: () => view.rerender(ui()) };
}

/** Pick Kiro while signed out, start the Builder ID sign-in, and show the code */
async function startSignIn() {
  fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await send({ state: 'started', runId: 'r1' });
  await send({ state: 'code', code: 'ABCD-EFGH', url: URL_OK });
}

describe('the sign-in outlives the state that it belongs to', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(KEY, JSON.stringify({ preferredProvider: 'bedrock' }));
    kiro.status = SIGNED_OUT;
    choice.enabled = ['bedrock', 'kiro'];
    vi.stubGlobal(
      'open',
      vi.fn(() => null)
    );
  });

  /** Start a sign-in, then turn Kiro off in the dialog while the code shows */
  async function turnKiroOffDuringSignIn() {
    const { rerender } = renderDialog();
    await startSignIn();
    expect(screen.getByText('ABCD-EFGH')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Use Kiro' }));
    await act(async () => {});
    rerender();
    expect(screen.queryByText('ABCD-EFGH')).not.toBeInTheDocument(); // the panel is gone
  }

  it('(a1) stops the sign-in stream when Kiro is turned off', async () => {
    await turnKiroOffDuringSignIn();

    expect(login.signal?.aborted).toBe(true);
  });

  it('(a2) does not make Kiro the default when the sign-in ends after Kiro was turned off', async () => {
    await turnKiroOffDuringSignIn();

    await send({ state: 'done', status: SIGNED_IN });

    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').preferredProvider).toBe('bedrock');
  });

  it('stops the sign-in and the default when another view turns Kiro off', async () => {
    const { rerender } = renderDialog();
    await startSignIn();

    choice.enabled = ['bedrock']; // another view turned Kiro off
    rerender();
    expect(login.signal?.aborted).toBe(true);
    await send({ state: 'done', status: SIGNED_IN });

    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').preferredProvider).toBe('bedrock');
  });

  it('(b) stops the waiting sign-in when the status turns signed in from a terminal', async () => {
    const { rerender } = renderDialog();
    await startSignIn();

    kiro.status = SIGNED_IN; // a sign-in in a terminal, then Check again
    rerender();

    expect(login.signal?.aborted).toBe(true);
  });

  it('(c) does not show an old sign-in error after a sign-in and a later sign-out', async () => {
    const { rerender } = renderDialog();
    await startSignIn();
    await send({ state: 'error', message: 'Sign-in timed out' });
    expect(screen.getByText('Sign-in timed out')).toBeInTheDocument();

    kiro.status = SIGNED_IN; // signed in from a terminal: the panel goes away
    rerender();
    kiro.status = SIGNED_OUT; // signed out again later
    rerender();

    expect(screen.queryByText('Sign-in timed out')).not.toBeInTheDocument();
  });

  it('does not show an old sign-in error after Kiro is turned off and on again', async () => {
    const { rerender } = renderDialog();
    await startSignIn();
    await send({ state: 'error', message: 'Sign-in timed out' });
    expect(screen.getByText('Sign-in timed out')).toBeInTheDocument();

    choice.enabled = ['bedrock']; // Kiro off
    rerender();
    choice.enabled = ['bedrock', 'kiro']; // Kiro on again
    rerender();
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));

    expect(screen.queryByText('Sign-in timed out')).not.toBeInTheDocument();
  });
});
