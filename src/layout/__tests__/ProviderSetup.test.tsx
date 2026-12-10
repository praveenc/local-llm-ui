import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PROVIDER_SELECTION_QUERY_KEY } from '../../hooks/useProviderSelection';
import { ProviderSetup } from '../ProviderSetup';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderSetup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProviderSetup />
    </QueryClientProvider>
  );
  return client;
}

describe('ProviderSetup (first run)', () => {
  const posted: unknown[] = [];
  beforeEach(() => {
    posted.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { enabled: string[] };
        posted.push(body);
        return json({ configured: true, enabled: body.enabled });
      })
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists the 10 providers with the local ones on', () => {
    renderSetup();
    expect(screen.getAllByRole('switch')).toHaveLength(10);
    const on = screen
      .getAllByRole('switch')
      .filter((s) => s.getAttribute('aria-checked') === 'true')
      .map((s) => s.id);
    expect(on).toEqual([
      'setup-provider-ollama',
      'setup-provider-lmstudio',
      'setup-provider-splash',
    ]);
  });

  it('saves the choice and puts it in the cache', async () => {
    const client = renderSetup();
    fireEvent.click(screen.getByRole('switch', { name: /LM Studio/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Splash/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Anthropic/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(client.getQueryData(PROVIDER_SELECTION_QUERY_KEY)).toEqual({
        configured: true,
        enabled: ['ollama', 'anthropic'],
      })
    );
    expect(posted).toEqual([{ enabled: ['ollama', 'anthropic'] }]);
  });

  it('does not continue with no provider on', () => {
    renderSetup();
    fireEvent.click(screen.getByRole('switch', { name: /Ollama/ }));
    fireEvent.click(screen.getByRole('switch', { name: /LM Studio/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Splash/ }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Turn on at least one provider.');
  });

  it('shows the error when the server refuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'Turn on at least one provider' }, 400))
    );
    renderSetup();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Turn on at least one provider');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });
});

describe('AppShell first-run gate', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the first-run screen when there is no file and no preferences', async () => {
    localStorage.clear();
    const fetchMock = vi.fn(async () => json({ configured: false, enabled: ['ollama'] }));
    vi.stubGlobal('fetch', fetchMock);
    const { default: AppShell } = await import('../AppShell');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AppShell />
      </QueryClientProvider>
    );
    expect(
      await screen.findByRole('heading', { name: 'Choose your providers' })
    ).toBeInTheDocument();
    // Only the choice was read: no model list and no Kiro status before the choice
    expect(fetchMock.mock.calls.map((call) => (call as unknown[])[0])).toEqual(['/api/providers']);
  });
});
