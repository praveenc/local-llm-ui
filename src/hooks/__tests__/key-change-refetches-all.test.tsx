import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { queryClient as appQueryClient } from '../../lib/query-client';
import { loadPreferences } from '../../utils/preferences';
import { useAllModels } from '../useAllModels';

const ollamaGetModels = vi.hoisted(() =>
  vi.fn(() => Promise.resolve([{ modelId: 'llama3.2', modelName: 'llama3.2' }]))
);
const never = vi.hoisted(() => () => new Promise<never>(() => {}));
const mantleGetModels = vi.hoisted(() =>
  vi.fn<(options?: { apiKey?: string; region?: string }) => Promise<unknown[]>>(() =>
    Promise.resolve([{ modelId: 'mantle-model', modelName: 'mantle-model' }])
  )
);
const groqGetModels = vi.hoisted(() =>
  vi.fn<(options?: { apiKey?: string }) => Promise<unknown[]>>(() =>
    Promise.resolve([{ modelId: 'llama-3.3', modelName: 'llama-3.3' }])
  )
);
const splashGetModels = vi.hoisted(() =>
  vi.fn<(apiKey?: string) => Promise<unknown[]>>(() =>
    Promise.resolve([{ modelId: 'sp', modelName: 'sp' }])
  )
);
vi.mock('../../services', () => ({
  splashService: { getModels: splashGetModels },
  kiroService: { getModels: never, getStatus: never },
  bedrockService: { getModels: never },
  lmstudioService: { getModels: never },
  ollamaService: { getModels: ollamaGetModels },
  mantleService: { getModels: mantleGetModels },
}));
vi.mock('../../services/aisdk', () => ({
  anthropicService: { getModels: never },
  cerebrasService: { getModels: never },
  groqService: { getModels: groqGetModels },
}));
vi.mock('../../services/openrouter', () => ({ openrouterService: { getModels: never } }));

// The defaults of the app: a list stays fresh for 30 s, so a mount does not load it again
const appClient = () => new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() });

function setup(initial: Partial<ReturnType<typeof loadPreferences>> = {}, client = appClient()) {
  localStorage.clear();
  ollamaGetModels.mockClear();
  groqGetModels.mockClear();
  mantleGetModels.mockClear();
  const rendered = renderHook(({ prefs }) => useAllModels(prefs), {
    initialProps: { prefs: { ...loadPreferences(), ...initial } },
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const status = (provider: string) =>
    rendered.result.current.providers.find((p) => p.provider === provider)?.status;
  const change = (keys: Partial<ReturnType<typeof loadPreferences>>) =>
    rendered.rerender({ prefs: { ...loadPreferences(), ...keys } });
  return { ...rendered, client, status, change };
}

describe('the optional Splash key', () => {
  it('loads the Splash list with no key, and again when a key is added or removed', async () => {
    localStorage.clear();
    splashGetModels.mockClear();
    const client = appClient();
    const { result, rerender } = renderHook(({ prefs }) => useAllModels(prefs), {
      initialProps: { prefs: loadPreferences() },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const status = () => result.current.providers.find((p) => p.provider === 'splash')?.status;
    await waitFor(() => expect(status()).toBe('success'));
    expect(splashGetModels).toHaveBeenLastCalledWith(undefined);

    rerender({ prefs: { ...loadPreferences(), splashApiKey: 'k1' } });
    await waitFor(() => expect(splashGetModels).toHaveBeenLastCalledWith('k1'));

    rerender({ prefs: loadPreferences() });
    await waitFor(() => expect(splashGetModels).toHaveBeenCalledTimes(3));
    expect(splashGetModels).toHaveBeenLastCalledWith(undefined);
  });
});

describe('a new API key refetches the providers that do not use it', () => {
  it('keeps the loaded Ollama list, with no new request, when a Groq key is added', async () => {
    localStorage.clear();
    const client = appClient();
    const { result, rerender } = renderHook(({ prefs }) => useAllModels(prefs), {
      initialProps: { prefs: loadPreferences() },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const ollama = () => result.current.providers.find((p) => p.provider === 'ollama');
    await waitFor(() => expect(ollama()?.status).toBe('success'));
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);

    rerender({ prefs: { ...loadPreferences(), groqApiKey: 'gsk_new' } });

    expect(ollama()?.status).toBe('success'); // not "Checking…"
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
  });

  it('loads only Groq again when the Groq key value changes', async () => {
    localStorage.clear();
    ollamaGetModels.mockClear();
    groqGetModels.mockClear();
    const client = appClient();
    const { result, rerender } = renderHook(({ prefs }) => useAllModels(prefs), {
      initialProps: { prefs: { ...loadPreferences(), groqApiKey: 'gsk_a' } },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const status = (provider: string) =>
      result.current.providers.find((p) => p.provider === provider)?.status;
    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenCalledTimes(1);
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);

    rerender({ prefs: { ...loadPreferences(), groqApiKey: 'gsk_b' } });

    await waitFor(() => expect(groqGetModels).toHaveBeenCalledTimes(2));
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_b' });
    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
  });

  it('keeps the other lists, with no new request, when a key is removed', async () => {
    localStorage.clear();
    ollamaGetModels.mockClear();
    groqGetModels.mockClear();
    const client = appClient();
    const { result, rerender } = renderHook(({ prefs }) => useAllModels(prefs), {
      initialProps: { prefs: { ...loadPreferences(), groqApiKey: 'gsk_a' } },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() =>
      expect(result.current.providers.some((p) => p.provider === 'groq')).toBe(true)
    );

    rerender({ prefs: { ...loadPreferences(), groqApiKey: '' } });

    expect(result.current.providers.some((p) => p.provider === 'groq')).toBe(false);
    expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe('success');
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
    expect(groqGetModels).toHaveBeenCalledTimes(1);
  });

  it('loads only Groq, once, when a Groq key is added', async () => {
    const { status, change } = setup();
    await waitFor(() => expect(status('ollama')).toBe('success'));
    expect(groqGetModels).not.toHaveBeenCalled();

    change({ groqApiKey: 'gsk_new' });

    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenCalledTimes(1);
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_new' });
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
  });

  it('uses the new key when the cache holds a fresh list of the same provider', async () => {
    const { client, status, change } = setup();
    await waitFor(() => expect(status('ollama')).toBe('success'));
    // A list from an earlier key is still fresh (30 s) when the user adds a key
    client.setQueryData(['all-models', 'groq'], {
      provider: 'groq',
      providerName: 'Groq',
      models: [],
      status: 'error',
      error: 'Cannot connect to Groq',
    });

    change({ groqApiKey: 'gsk_right' });

    await waitFor(() => expect(groqGetModels).toHaveBeenCalledTimes(1));
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_right' });
    await waitFor(() => expect(status('groq')).toBe('success'));
  });

  it('makes one request when a key is added again and the cached list is stale', async () => {
    const staleClient = new QueryClient({
      defaultOptions: {
        queries: { ...appQueryClient.getDefaultOptions().queries, staleTime: 0 },
      },
    });
    const { status, change } = setup({ groqApiKey: 'gsk_a' }, staleClient);
    await waitFor(() => expect(status('groq')).toBe('success'));
    change({ groqApiKey: '' });
    expect(status('groq')).toBeUndefined();
    groqGetModels.mockClear();

    change({ groqApiKey: 'gsk_b' });

    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenCalledTimes(1);
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_b' });
  });

  it('uses the right key when a wrong key is removed and the right key is added right after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    groqGetModels.mockImplementationOnce(() => Promise.reject(new Error('401')));
    const { status, change } = setup({ groqApiKey: 'gsk_wrong' });
    await waitFor(() => expect(status('groq')).toBe('error'));

    change({ groqApiKey: '' });
    expect(status('groq')).toBeUndefined();
    change({ groqApiKey: 'gsk_right' });

    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenCalledTimes(2);
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_right' });
  });

  it('loads the list again with the new key when one key replaces another (list still fresh)', async () => {
    const { status, change } = setup({ groqApiKey: 'gsk_a' });
    await waitFor(() => expect(status('groq')).toBe('success'));

    change({ groqApiKey: 'gsk_b' });
    await waitFor(() => expect(groqGetModels).toHaveBeenCalledTimes(2));
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_b' });
  });

  it('uses the new key when the key is replaced while the first list still loads', async () => {
    groqGetModels.mockImplementationOnce(() => new Promise<unknown[]>(() => {}));
    const { status, change } = setup({ groqApiKey: 'gsk_a' });
    await waitFor(() => expect(groqGetModels).toHaveBeenCalledTimes(1));

    change({ groqApiKey: 'gsk_b' });

    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenLastCalledWith({ apiKey: 'gsk_b' });
  });

  it('loads each provider once when two keys change in one render', async () => {
    const { status, change } = setup({ groqApiKey: 'gsk_a' });
    await waitFor(() => expect(status('groq')).toBe('success'));

    change({ groqApiKey: 'gsk_b', bedrockMantleApiKey: 'mantle_new' });

    await waitFor(() => expect(status('bedrock-mantle')).toBe('success'));
    await waitFor(() => expect(status('groq')).toBe('success'));
    expect(groqGetModels).toHaveBeenCalledTimes(2);
    expect(mantleGetModels).toHaveBeenCalledTimes(1);
    expect(mantleGetModels).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKey: 'mantle_new' })
    );
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
  });

  it('loads the Mantle list again when the Mantle key is replaced', async () => {
    const { status, change } = setup({ bedrockMantleApiKey: 'mantle_a', groqApiKey: 'gsk_same' });
    await waitFor(() => expect(status('bedrock-mantle')).toBe('success'));
    expect(mantleGetModels).toHaveBeenCalledTimes(1);

    change({ bedrockMantleApiKey: 'mantle_b', groqApiKey: 'gsk_same' });

    await waitFor(() => expect(mantleGetModels).toHaveBeenCalledTimes(2));
    expect(mantleGetModels).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKey: 'mantle_b' })
    );
    // The Groq key did not change, so its list stays
    expect(groqGetModels).toHaveBeenCalledTimes(1);
    expect(ollamaGetModels).toHaveBeenCalledTimes(1);
  });

  it('does not put the key value in a query key', async () => {
    const { client, status } = setup({ groqApiKey: 'gsk_secret_value' });
    await waitFor(() => expect(status('groq')).toBe('success'));
    const keys = JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey)
    );
    expect(keys).not.toContain('gsk_secret_value');
  });
});
