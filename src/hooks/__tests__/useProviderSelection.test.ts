import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ALL_PROVIDERS } from '../../utils/providerSelection';
import { loadProviderSelection } from '../useProviderSelection';

const PREFERENCES_KEY = 'local-llm-ui-preferences';

type Call = { url: string; method: string; body?: unknown };

function mockServer(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        url,
        method: init?.method ?? 'GET',
        ...(init?.body !== undefined && { body: JSON.parse(String(init.body)) }),
      };
      calls.push(call);
      return answer(call);
    })
  );
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('loadProviderSelection', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the stored choice', async () => {
    const calls = mockServer(() => json({ configured: true, enabled: ['groq'] }));
    expect(await loadProviderSelection()).toEqual({ configured: true, enabled: ['groq'] });
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('asks for the first-run screen with no file and no preferences', async () => {
    const calls = mockServer(() => json({ configured: false, enabled: [...ALL_PROVIDERS] }));
    expect(await loadProviderSelection()).toEqual({
      configured: false,
      enabled: [...ALL_PROVIDERS],
    });
    expect(calls).toHaveLength(1);
  });

  it('turns every provider on for a user of an older version, and keeps the preferences', async () => {
    const stored = JSON.stringify({ preferredProvider: 'groq', groqApiKey: 'gsk-1' });
    localStorage.setItem(PREFERENCES_KEY, stored);
    const calls = mockServer((call) =>
      call.method === 'POST'
        ? json({ configured: true, enabled: (call.body as { enabled: string[] }).enabled })
        : json({ configured: false, enabled: [...ALL_PROVIDERS] })
    );
    expect(await loadProviderSelection()).toEqual({
      configured: true,
      enabled: [...ALL_PROVIDERS],
    });
    expect(calls[1]).toEqual({
      url: '/api/providers',
      method: 'POST',
      body: { enabled: [...ALL_PROVIDERS] },
    });
    expect(localStorage.getItem(PREFERENCES_KEY)).toBe(stored);
  });

  it('turns every provider on when the server has no route (npm run preview)', async () => {
    mockServer(() => new Response('<html></html>', { status: 404 }));
    expect(await loadProviderSelection()).toEqual({
      configured: true,
      enabled: [...ALL_PROVIDERS],
    });
  });

  it('turns every provider on for this load when the upgrade save fails', async () => {
    localStorage.setItem(PREFERENCES_KEY, '{}');
    mockServer((call) =>
      call.method === 'POST'
        ? json({ error: 'disk full' }, 500)
        : json({ configured: false, enabled: [...ALL_PROVIDERS] })
    );
    expect(await loadProviderSelection()).toEqual({
      configured: true,
      enabled: [...ALL_PROVIDERS],
    });
  });
});
