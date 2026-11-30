import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { providerSelectionQueryOptions } from '../../../hooks/useProviderSelection';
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
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{}');

describe('two tabs overwrite each other', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an API key that a second tab saved while this dialog was open', () => {
    localStorage.setItem(KEY, JSON.stringify({ preferredProvider: 'bedrock' }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
      </QueryClientProvider>
    );

    // Tab B stores a Groq key. Tab A still shows its snapshot from open.
    localStorage.setItem(
      KEY,
      JSON.stringify({ preferredProvider: 'bedrock', groqApiKey: 'gsk-B' })
    );

    // Tab A changes an unrelated setting
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));

    expect(stored().contentDensity).toBe('compact');
    expect(stored().groqApiKey).toBe('gsk-B');
  });

  it('keeps a provider that a second tab turned on when this tab turns another on', async () => {
    // The server file. Both tabs load it, then tab B adds Anthropic.
    let serverEnabled: string[] = ['ollama'];
    const posts: string[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          serverEnabled = (JSON.parse(String(init.body)) as { enabled: string[] }).enabled;
          posts.push(serverEnabled);
        }
        return new Response(JSON.stringify({ configured: true, enabled: serverEnabled }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
    const tabA = new QueryClient();
    await tabA.fetchQuery(providerSelectionQueryOptions);
    serverEnabled = ['ollama', 'anthropic']; // tab B's save

    render(
      <QueryClientProvider client={tabA}>
        <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Use Groq' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect([...serverEnabled].sort()).toEqual(['anthropic', 'groq', 'ollama']);
  });
});
