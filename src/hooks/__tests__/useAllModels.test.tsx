import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as preferencesModule from '../../utils/preferences';
import { loadPreferences } from '../../utils/preferences';
import { useAllModels } from '../useAllModels';
import { KIRO_STATUS_QUERY_KEY } from '../useKiroStatus';

const never = () => new Promise<never>(() => {});
const LEGACY_KEY_NAMES = [
  'GROQ_API_KEY',
  'CEREBRAS_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENROUTER_API_KEY',
];
const kiroGetModels = vi.hoisted(() =>
  vi.fn<(refresh?: boolean) => Promise<unknown[]>>(() => Promise.resolve([]))
);
const kiroGetStatus = vi.hoisted(() => vi.fn<(refresh?: boolean) => Promise<unknown>>());
const bedrockGetModels = vi.hoisted(() =>
  vi.fn<() => Promise<unknown[]>>(() => new Promise<never>(() => {}))
);

const {
  mantleGetModels,
  groqGetModels,
  cerebrasGetModels,
  anthropicGetModels,
  openrouterGetModels,
} = vi.hoisted(() => {
  // The keyed services get the key (and the Mantle region) as an options argument
  const make = () =>
    vi.fn<(options?: { apiKey?: string; region?: string }) => Promise<unknown[]>>(
      () => new Promise<never>(() => {})
    );
  return {
    mantleGetModels: make(),
    groqGetModels: make(),
    cerebrasGetModels: make(),
    anthropicGetModels: make(),
    openrouterGetModels: make(),
  };
});
vi.mock('../../services', () => ({
  kiroService: { getModels: kiroGetModels, getStatus: kiroGetStatus },
  bedrockService: { getModels: bedrockGetModels },
  lmstudioService: { getModels: () => Promise.reject(new Error('LM Studio is not connected')) },
  ollamaService: {
    getModels: () =>
      Promise.resolve([
        { modelId: 'llama3.2', modelName: 'llama3.2' },
        { modelId: 'gemma3', modelName: 'gemma3', supportsTools: false, vision: true },
      ]),
  },
  mantleService: { getModels: mantleGetModels },
}));

vi.mock('../../services/aisdk', () => ({
  anthropicService: { getModels: anthropicGetModels },
  cerebrasService: { getModels: cerebrasGetModels },
  groqService: { getModels: groqGetModels },
}));
vi.mock('../../services/openrouter', () => ({
  openrouterService: { getModels: openrouterGetModels },
}));

describe('useAllModels', () => {
  it('shows each provider as soon as its own probe returns', async () => {
    localStorage.clear();
    const prefs = loadPreferences();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAllModels(prefs), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() =>
      expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe('success')
    );
    const byProvider = Object.fromEntries(result.current.providers.map((p) => [p.provider, p]));
    expect(byProvider.ollama.models.map((m) => m.id)).toEqual(['llama3.2', 'gemma3']);
    // Tool support is copied only when the provider reports it
    expect(byProvider.ollama.models[0]).not.toHaveProperty('supportsTools');
    expect(byProvider.ollama.models[1].supportsTools).toBe(false);
    // The file types from the provider table and the model's vision flag (D-A c)
    expect(byProvider.ollama.models[0].accepts).toEqual({
      images: false,
      pdf: false,
      office: false,
      text: true,
    });
    expect(byProvider.ollama.models[1].accepts).toEqual({
      images: true,
      pdf: false,
      office: false,
      text: true,
    });
    expect(byProvider.lmstudio.status).toBe('error');
    // Bedrock has not answered yet
    expect(byProvider.bedrock.status).toBe('loading');
    expect(result.current.isLoading).toBe(true);
  });

  it('shows the Kiro sign-in message without logging it, and asks again after sign-in', async () => {
    localStorage.clear();
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    kiroGetModels.mockReset();
    kiroGetModels.mockRejectedValueOnce(new Error('Sign in to Kiro in Preferences → Providers'));
    kiroGetModels.mockResolvedValue([
      { modelId: 'auto', modelName: 'Auto', provider: 'kiro', kiro: { rateMultiplier: 1 } },
    ] as never);
    const prefs = loadPreferences();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(KIRO_STATUS_QUERY_KEY, { state: 'signed-out', path: 'kiro-cli' });
    const { result } = renderHook(() => useAllModels(prefs), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    const kiro = () => result.current.providers.find((p) => p.provider === 'kiro');
    await waitFor(() => expect(kiro()?.status).toBe('error'));
    expect(kiro()?.error).toBe('Sign in to Kiro in Preferences → Providers');
    expect(errorLog).not.toHaveBeenCalledWith(expect.stringContaining('kiro'), expect.anything());

    // Signed in: the Kiro models are fetched again, without the server cache
    act(() => {
      client.setQueryData(KIRO_STATUS_QUERY_KEY, {
        state: 'signed-in',
        path: 'kiro-cli',
        version: '3.5.0',
        account: { type: 'builder-id' },
      });
    });
    await waitFor(() => expect(kiro()?.status).toBe('success'));
    expect(kiro()?.models[0]).toMatchObject({ id: 'auto', kiro: { rateMultiplier: 1 } });
    expect(kiroGetModels).toHaveBeenLastCalledWith(true);
    errorLog.mockRestore();
  });

  it('does not wait for a slow Kiro, but shows its group as loading', async () => {
    localStorage.clear();
    kiroGetModels.mockReset();
    kiroGetModels.mockImplementation(() => never());
    bedrockGetModels.mockResolvedValueOnce([{ modelId: 'haiku', modelName: 'Haiku' }]);
    const prefs = loadPreferences();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAllModels(prefs), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isKiroLoading).toBe(true);
    const byProvider = Object.fromEntries(result.current.providers.map((p) => [p.provider, p]));
    expect(byProvider.bedrock.models.map((m) => m.id)).toEqual(['haiku']);
    expect(byProvider.kiro.status).toBe('loading');
  });

  it('reads the Kiro status without a query function error and without a fetch of its own', async () => {
    localStorage.clear();
    kiroGetModels.mockReset();
    kiroGetModels.mockResolvedValue([]);
    kiroGetStatus.mockReset();
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prefs = loadPreferences();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAllModels(prefs), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.isKiroLoading).toBe(false));
    act(() => {
      client.setQueryData(KIRO_STATUS_QUERY_KEY, { state: 'signed-out', path: 'kiro-cli' });
    });
    await waitFor(() => expect(kiroGetModels).toHaveBeenCalled());

    const messages = errorLog.mock.calls.map((call) => call.map(String).join(' '));
    expect(messages.filter((message) => message.includes('No queryFn'))).toEqual([]);
    expect(kiroGetStatus).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });

  describe('preferences', () => {
    const renderModels = (prefs: ReturnType<typeof loadPreferences>) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return renderHook(() => useAllModels(prefs), {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      });
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('never reads the preferences from disk, only the argument', async () => {
      localStorage.clear();
      const prefs = { ...loadPreferences(), bedrockMantleApiKey: 'arg-key' };
      const load = vi.spyOn(preferencesModule, 'loadPreferences');
      const getItem = vi.spyOn(Storage.prototype, 'getItem');

      const { result, rerender } = renderModels(prefs);
      await waitFor(() =>
        expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe(
          'success'
        )
      );
      rerender();

      expect(load).not.toHaveBeenCalled();
      expect(getItem).not.toHaveBeenCalledWith('local-llm-ui-preferences');
    });

    it('gives each service the key from the argument, and reads no legacy key', async () => {
      localStorage.clear();
      // Keys that an older version left behind must not be used
      for (const name of LEGACY_KEY_NAMES) localStorage.setItem(name, `legacy-${name}`);
      for (const fn of [
        mantleGetModels,
        groqGetModels,
        cerebrasGetModels,
        anthropicGetModels,
        openrouterGetModels,
      ]) {
        fn.mockClear();
      }
      const getItem = vi.spyOn(Storage.prototype, 'getItem');
      const prefs = {
        ...loadPreferences(),
        bedrockMantleApiKey: 'arg-key',
        bedrockMantleRegion: 'eu-west-1',
        groqApiKey: 'groq-arg-key',
        cerebrasApiKey: 'cerebras-arg-key',
        anthropicApiKey: 'anthropic-arg-key',
        openrouterApiKey: 'or-arg-key',
      };

      const { result } = renderModels(prefs);

      await waitFor(() =>
        expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe(
          'success'
        )
      );
      expect(result.current.providers.find((p) => p.provider === 'bedrock-mantle')?.status).toBe(
        'loading'
      );
      expect(mantleGetModels).toHaveBeenCalledWith({ apiKey: 'arg-key', region: 'eu-west-1' });
      expect(groqGetModels).toHaveBeenCalledWith({ apiKey: 'groq-arg-key' });
      expect(cerebrasGetModels).toHaveBeenCalledWith({ apiKey: 'cerebras-arg-key' });
      expect(anthropicGetModels).toHaveBeenCalledWith({ apiKey: 'anthropic-arg-key' });
      expect(openrouterGetModels).toHaveBeenCalledWith({ apiKey: 'or-arg-key' });
      for (const name of LEGACY_KEY_NAMES) expect(getItem).not.toHaveBeenCalledWith(name);
      // Nothing writes the legacy keys again
      for (const name of LEGACY_KEY_NAMES) {
        expect(localStorage.getItem(name)).toBe(`legacy-${name}`);
      }
    });

    it('gives Mantle us-west-2 when the argument has no region', async () => {
      localStorage.clear();
      mantleGetModels.mockClear();
      const prefs = {
        ...loadPreferences(),
        bedrockMantleApiKey: 'arg-key',
        bedrockMantleRegion: '',
      };

      renderModels(prefs);

      await waitFor(() =>
        expect(mantleGetModels).toHaveBeenCalledWith({ apiKey: 'arg-key', region: 'us-west-2' })
      );
    });

    it('fetches again with the new key when the key value changes', async () => {
      localStorage.clear();
      openrouterGetModels.mockReset();
      openrouterGetModels.mockResolvedValue([]);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { rerender } = renderHook(
        ({ prefs }: { prefs: ReturnType<typeof loadPreferences> }) => useAllModels(prefs),
        {
          initialProps: { prefs: { ...loadPreferences(), openrouterApiKey: 'or-key-a' } },
          wrapper: ({ children }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
          ),
        }
      );
      await waitFor(() => expect(openrouterGetModels).toHaveBeenCalledTimes(1));
      expect(openrouterGetModels).toHaveBeenLastCalledWith({ apiKey: 'or-key-a' });

      // Same "key is set" state, new value: the query key does not change
      rerender({ prefs: { ...loadPreferences(), openrouterApiKey: 'or-key-b' } });

      await waitFor(() => expect(openrouterGetModels).toHaveBeenCalledTimes(2));
      expect(openrouterGetModels).toHaveBeenLastCalledWith({ apiKey: 'or-key-b' });
      openrouterGetModels.mockImplementation(() => never());
    });

    it('does not fetch Mantle for a key that is only on disk', async () => {
      localStorage.clear();
      localStorage.setItem(
        'local-llm-ui-preferences',
        JSON.stringify({ bedrockMantleApiKey: 'disk-key' })
      );
      mantleGetModels.mockClear();
      // The argument has no key, as when the user removed it
      const prefs = { ...loadPreferences(), bedrockMantleApiKey: '' };

      const { result } = renderModels(prefs);

      await waitFor(() =>
        expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe(
          'success'
        )
      );
      expect(result.current.providers.some((p) => p.provider === 'bedrock-mantle')).toBe(false);
      expect(mantleGetModels).not.toHaveBeenCalled();
    });
  });
});

describe('useAllModels with providers turned off (SEC-25)', () => {
  afterEach(() => vi.clearAllMocks());

  it('runs no query for a provider that is off, even with its key set', async () => {
    localStorage.clear();
    const prefs = { ...loadPreferences(), groqApiKey: 'gsk-1', anthropicApiKey: 'sk-ant-1' };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAllModels(prefs, ['ollama', 'anthropic']), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() =>
      expect(result.current.providers.find((p) => p.provider === 'ollama')?.status).toBe('success')
    );
    expect(result.current.providers.map((p) => p.provider).sort()).toEqual(['anthropic', 'ollama']);
    expect(anthropicGetModels).toHaveBeenCalled();
    expect(groqGetModels).not.toHaveBeenCalled();
    expect(bedrockGetModels).not.toHaveBeenCalled();
    expect(kiroGetModels).not.toHaveBeenCalled();
    const keys = client
      .getQueryCache()
      .findAll({ queryKey: ['all-models'] })
      .map((query) => query.queryKey[1]);
    expect(keys.sort()).toEqual(['anthropic', 'ollama']);
  });
});

describe('useAllModels with OpenRouter free models only', () => {
  afterEach(() => vi.clearAllMocks());

  it('lists only the free OpenRouter models, and the switch needs no new fetch', async () => {
    localStorage.clear();
    openrouterGetModels.mockReset();
    openrouterGetModels.mockResolvedValue([
      { modelId: 'meta-llama/llama-3.3-70b-instruct', modelName: 'Llama 3.3 70B' },
      { modelId: 'meta-llama/llama-3.3-70b-instruct:free', modelName: 'Llama 3.3 70B (free)' },
      { modelId: 'openrouter/free', modelName: 'Free Models Router' },
    ]);
    const base = { ...loadPreferences(), openrouterApiKey: 'or-key' };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(
      ({ freeOnly }: { freeOnly: boolean }) =>
        useAllModels({ ...base, openrouterFreeOnly: freeOnly }, ['openrouter']),
      {
        initialProps: { freeOnly: true },
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );
    const openrouterIds = () =>
      result.current.providers.find((p) => p.provider === 'openrouter')?.models.map((m) => m.id);

    await waitFor(() =>
      expect(openrouterIds()).toEqual(['meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free'])
    );

    rerender({ freeOnly: false });
    expect(openrouterIds()).toHaveLength(3);
    expect(openrouterGetModels).toHaveBeenCalledTimes(1);
  });
});

describe('useAllModels with a failed key check', () => {
  afterEach(() => vi.clearAllMocks());

  it.each([
    ['openrouter', openrouterGetModels, 'openrouterApiKey', 'OpenRouter'],
    ['groq', groqGetModels, 'groqApiKey', 'Groq'],
    ['cerebras', cerebrasGetModels, 'cerebrasApiKey', 'Cerebras'],
  ] as const)("shows the %s service's own message", async (provider, getModels, field, name) => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const message = `Cannot connect to ${name}. Please check your API key.`;
    getModels.mockReset();
    getModels.mockRejectedValue(new Error(message));
    const prefs = { ...loadPreferences(), [field]: 'bad-key' };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAllModels(prefs, [provider]), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.providers[0]?.status).toBe('error'));
    expect(result.current.providers[0].error).toBe(message);
    getModels.mockImplementation(() => never());
  });
});
