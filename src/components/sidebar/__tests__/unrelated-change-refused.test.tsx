import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroStatus } from '../../../utils/kiroStatus';
import { PreferencesDialog } from '../PreferencesDialog';

vi.mock('../../../hooks/useKiroStatus', () => ({
  useKiroStatus: () => ({
    status: { state: 'signed-out', path: 'kiro-cli', version: '3.5.0' } as KiroStatus,
    refresh: vi.fn(),
    isRefreshing: false,
  }),
}));

const KEY = 'local-llm-ui-preferences';

describe('a field that is not about the default provider', () => {
  beforeEach(() => localStorage.clear());

  it('saves the display density while Kiro is the default and signed out', () => {
    localStorage.setItem(KEY, JSON.stringify({ preferredProvider: 'kiro' }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));

    // The user did not touch the default provider, so this change has nothing to refuse
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').contentDensity).toBe('compact');
    expect(screen.getByRole('status')).not.toHaveTextContent('Not saved');
  });
});
