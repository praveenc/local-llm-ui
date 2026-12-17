import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getModelContextLimits } from '../../utils/modelContext';
import { priceFor } from '../../utils/pricing';
import { supportsThinkingEffort } from '../../utils/thinkingEffort';
import { AISDKService } from '../aisdk';

const FALLBACK_IDS = [
  'claude-fable-5-2',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
];

const mockFetch = (response: Partial<Response> & { json?: () => Promise<unknown> }) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('AISDKService.getModels', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('anthropic', () => {
    const withKey = { apiKey: 'sk-ant-test' };

    it.each([
      ['no options', undefined],
      ['no key', {}],
      ['an empty key', { apiKey: '  ' }],
    ])('returns no models with %s, and does not call the route', async (_label, options) => {
      const fetchMock = mockFetch({ ok: true });

      expect(await new AISDKService('anthropic').getModels(options)).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends the key from the argument, never a key from localStorage', async () => {
      localStorage.setItem('ANTHROPIC_API_KEY', 'sk-ant-legacy');
      const getItem = vi.spyOn(Storage.prototype, 'getItem');
      const fetchMock = mockFetch({ ok: true, json: () => Promise.resolve({ models: [] }) });

      expect(await new AISDKService('anthropic').getModels()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();

      await new AISDKService('anthropic').getModels({ apiKey: ' sk-ant-arg ' });
      expect(fetchMock).toHaveBeenCalledWith('/api/aisdk/models?provider=anthropic', {
        method: 'GET',
        headers: { 'X-Api-Key': 'sk-ant-arg' },
      });
      expect(getItem).not.toHaveBeenCalled();
    });

    it('lists the models that the route gives, with their display names', async () => {
      const fetchMock = mockFetch({
        ok: true,
        json: () =>
          Promise.resolve({
            provider: 'anthropic',
            models: [
              { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
              { id: 'claude-opus-4-1-20250805', name: 'Claude Opus 4.1' },
            ],
          }),
      });

      const models = await new AISDKService('anthropic').getModels(withKey);

      expect(fetchMock).toHaveBeenCalledWith('/api/aisdk/models?provider=anthropic', {
        method: 'GET',
        headers: { 'X-Api-Key': 'sk-ant-test' },
      });
      expect(models).toEqual([
        expect.objectContaining({
          modelId: 'claude-opus-5-5',
          modelName: 'Claude Opus 5.5',
          provider: 'anthropic',
        }),
        expect.objectContaining({
          modelId: 'claude-opus-4-1-20250805',
          modelName: 'Claude Opus 4.1',
        }),
      ]);
    });

    it('uses the id as the name when the route gives no name', async () => {
      mockFetch({
        ok: true,
        json: () =>
          Promise.resolve({ models: [{ id: 'claude-x' }, { id: 'claude-y', name: ' ' }] }),
      });

      const models = await new AISDKService('anthropic').getModels(withKey);

      expect(models.map((m) => m.modelName)).toEqual(['claude-x', 'claude-y']);
    });

    it.each([
      [
        'an error status',
        { ok: false, status: 500, json: () => Promise.resolve({ error: 'Overloaded' }) },
      ],
      ['a body with no models array', { ok: true, json: () => Promise.resolve({ models: 'x' }) }],
    ])('falls back to the 4 latest models on %s', async (_label, response) => {
      mockFetch(response);

      const models = await new AISDKService('anthropic').getModels(withKey);

      expect(models.map((m) => m.modelId)).toEqual(FALLBACK_IDS);
      expect(models.map((m) => m.modelName)).toEqual([
        'Claude Fable 5.2',
        'Claude Opus 5.5',
        'Claude Sonnet 5.5',
        'Claude Haiku 5.5',
      ]);
      expect(models.every((m) => m.provider === 'anthropic')).toBe(true);
    });

    it.each([401, 403])('throws on a bad key (%i), with no fallback list', async (status) => {
      mockFetch({ ok: false, status, json: () => Promise.resolve({ error: 'invalid x-api-key' }) });

      await expect(new AISDKService('anthropic').getModels(withKey)).rejects.toThrow(
        'Cannot connect to Anthropic. Please check your API key.'
      );
    });

    it('falls back when the request itself fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

      const models = await new AISDKService('anthropic').getModels(withKey);

      expect(models.map((m) => m.modelId)).toEqual(FALLBACK_IDS);
    });
  });

  // The route gives the ids that Anthropic lists: dateless from Claude 4.6 on, dated before
  describe('live Anthropic ids with the context, thinking, and price rules', () => {
    it.each([
      ['claude-fable-5-2', 1_000_000],
      ['claude-opus-5-5', 1_000_000],
      ['claude-sonnet-5-5', 1_000_000],
      ['claude-haiku-5-5', 1_000_000],
      ['claude-sonnet-5', 1_000_000],
      ['claude-opus-4-6', 1_000_000],
      ['claude-opus-4-5-20251101', 200_000],
      ['claude-sonnet-4-20250514', 200_000],
      ['claude-opus-4-1-20250805', 200_000],
      ['claude-3-5-haiku-20241022', 200_000],
    ])('%s has a context window of %i', (id, window) => {
      expect(getModelContextLimits(id, 'anthropic').contextWindow).toBe(window);
    });

    it.each([
      'claude-fable-5-2',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-opus-4-6',
      'claude-opus-4-5-20251101',
      'claude-sonnet-4-20250514',
    ])('%s takes a thinking effort', (id) => {
      expect(supportsThinkingEffort('anthropic', id)).toBe(true);
    });

    it('does not offer thinking for Claude 3 ids', () => {
      expect(supportsThinkingEffort('anthropic', 'claude-3-5-haiku-20241022')).toBe(false);
    });

    it.each(FALLBACK_IDS)('the fallback model %s has a price', (id) => {
      expect(priceFor('anthropic', id).kind).toBe('priced');
    });
  });

  describe('groq and cerebras', () => {
    it('keeps the id as the name when the route gives no name', async () => {
      mockFetch({
        ok: true,
        json: () =>
          Promise.resolve({ models: [{ id: 'llama-3.3-70b-versatile', ownedBy: 'Meta' }] }),
      });

      const models = await new AISDKService('groq').getModels({ apiKey: 'gsk-test' });

      expect(models).toEqual([
        {
          modelId: 'llama-3.3-70b-versatile',
          modelName: 'llama-3.3-70b-versatile',
          provider: 'groq',
        },
      ]);
    });

    it.each([
      ['groq', 'Groq'],
      ['cerebras', 'Cerebras'],
    ] as const)('%s: a failed list is an error, not a static list', async (provider, name) => {
      mockFetch({ ok: false, json: () => Promise.resolve({ error: 'Invalid API Key' }) });

      await expect(new AISDKService(provider).getModels({ apiKey: 'bad' })).rejects.toThrow(
        `Cannot connect to ${name}. Please check your API key.`
      );
    });
  });
});
