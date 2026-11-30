import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReactNode } from 'react';

import type { KiroLoginEvent } from '../../utils/kiroLogin';
import { useKiroSignIn } from '../useKiroSignIn';

const service = vi.hoisted(() => ({ startLogin: vi.fn(), cancelLogin: vi.fn(), logout: vi.fn() }));
vi.mock('../../services', () => ({ kiroService: service }));

describe('Try again right after an error', () => {
  beforeEach(() => {
    service.startLogin.mockReset();
    service.cancelLogin.mockReset().mockResolvedValue(true);
    vi.stubGlobal(
      'open',
      vi.fn(() => null)
    );
  });

  it('starts a new sign-in while the old stream has not closed yet', async () => {
    // The server sent the error event; the response stream is still open
    const sends: Array<(event: KiroLoginEvent) => void> = [];
    service.startLogin.mockImplementation(
      (_m: unknown, o: { onEvent: (event: KiroLoginEvent) => void }) => {
        sends.push(o.onEvent);
        return new Promise<void>(() => {});
      }
    );
    const client = new QueryClient();
    const { result } = renderHook(() => useKiroSignIn(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    act(() => result.current.start({ method: 'builder-id' }));
    await act(async () => sends[0]({ state: 'error', message: 'Sign-in timed out' }));
    expect(result.current.phase).toBe('error');

    act(() => result.current.reset()); // Try again
    act(() => result.current.start({ method: 'builder-id' })); // Continue

    expect(service.startLogin).toHaveBeenCalledTimes(2);
    expect(result.current.phase).toBe('starting');
  });
});
