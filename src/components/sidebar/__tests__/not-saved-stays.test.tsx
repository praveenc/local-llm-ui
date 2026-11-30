import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroStatus } from '../../../utils/kiroStatus';
import { PreferencesDialog } from '../PreferencesDialog';

vi.mock('../../../hooks/useKiroStatus', () => ({
  useKiroStatus: () => ({
    status: { state: 'not-installed' } as KiroStatus,
    refresh: vi.fn(),
    isRefreshing: false,
  }),
}));

const KEY = 'local-llm-ui-preferences';

describe('"Not saved" stays after the change is undone', () => {
  beforeEach(() => localStorage.clear());

  it('clears the error when the invalid change goes back to the stored value', () => {
    localStorage.setItem(KEY, JSON.stringify({ preferredProvider: 'groq', groqApiKey: 'gsk_1' }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit key \(Groq\)/ }));
    const key = screen.getByLabelText('Groq API key');

    fireEvent.change(key, { target: { value: '' } });
    fireEvent.blur(key);
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Add an API key for Groq');

    // The user types the old key back: the form now equals what is stored
    fireEvent.change(key, { target: { value: 'gsk_1' } });
    fireEvent.blur(key);

    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').groqApiKey).toBe('gsk_1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent('Not saved');
  });
});
