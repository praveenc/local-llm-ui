import { afterEach, describe, expect, it, vi } from 'vitest';

import { splashService } from '../splash';

const body = {
  models: [{ id: 'm1', vision: true, maxContextTokens: 32768, reasoningEfforts: ['low', 'high'] }],
};

describe('splashService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps the model list and sends no key header without a key', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await splashService.getModels()).toEqual([
      {
        modelId: 'm1',
        modelName: 'm1',
        provider: 'splash',
        vision: true,
        supportsThinking: true,
        contextWindow: 32768,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledWith('/api/splash/models', { headers: undefined });
  });

  it('sends X-Api-Key when a key is set', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }));
    vi.stubGlobal('fetch', fetchMock);
    await splashService.getModels('k');
    expect(fetchMock).toHaveBeenCalledWith('/api/splash/models', {
      headers: { 'X-Api-Key': 'k' },
    });
  });

  it('sends no key header for a key of only spaces, and trims a key', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }));
    vi.stubGlobal('fetch', fetchMock);
    await splashService.getModels('  ');
    await splashService.getModels(' k ');
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/splash/models', { headers: undefined });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/splash/models', {
      headers: { 'X-Api-Key': 'k' },
    });
  });

  it('throws the text that the server sends', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 503,
          json: () => Promise.resolve({ error: 'Cannot connect to Splash on port 8000.' }),
        })
      )
    );
    await expect(splashService.getModels()).rejects.toThrow(
      'Cannot connect to Splash on port 8000.'
    );
  });
});
