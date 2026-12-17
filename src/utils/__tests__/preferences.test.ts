import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSTRUCTIONS,
  clearLastSelectedModel,
  isProviderConfigured,
  loadLastSelectedModel,
  loadPreferences,
  saveLastSelectedModel,
  savePreferences,
} from '../preferences';

describe('showKiroSessions', () => {
  it('is absent until the Kiro row asks, then keeps the choice', () => {
    localStorage.clear();
    expect(loadPreferences().showKiroSessions).toBeUndefined();
    savePreferences({ ...loadPreferences(), showKiroSessions: false });
    expect(loadPreferences().showKiroSessions).toBe(false);
    savePreferences({ ...loadPreferences(), showKiroSessions: true });
    expect(loadPreferences().showKiroSessions).toBe(true);
    localStorage.clear();
  });
});

describe('loadPreferences', () => {
  it('parses the stored text again only when it changes', () => {
    localStorage.clear();
    savePreferences({ ...loadPreferences(), avatarInitials: 'AB' });
    const parse = vi.spyOn(JSON, 'parse');
    expect(loadPreferences().avatarInitials).toBe('AB');
    expect(loadPreferences().avatarInitials).toBe('AB');
    expect(parse).toHaveBeenCalledTimes(1);
    localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ avatarInitials: 'CD' }));
    expect(loadPreferences().avatarInitials).toBe('CD');
    expect(parse).toHaveBeenCalledTimes(2);
    parse.mockRestore();
    localStorage.clear();
  });
});

describe('instructions', () => {
  it('start as the default text, also for old preferences, and keep an empty choice', () => {
    localStorage.clear();
    localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ visualMode: 'dark' }));
    expect(loadPreferences().instructions).toBe(DEFAULT_INSTRUCTIONS);
    savePreferences({ ...loadPreferences(), instructions: '' });
    expect(loadPreferences().instructions).toBe('');
    localStorage.clear();
  });
});

describe('mcpImportDismissed', () => {
  it('is an empty list for old preferences, then keeps the keys', () => {
    localStorage.clear();
    localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ visualMode: 'dark' }));
    expect(loadPreferences()).toMatchObject({ visualMode: 'dark', mcpImportDismissed: [] });
    savePreferences({ ...loadPreferences(), mcpImportDismissed: ['k1'] });
    expect(loadPreferences().mcpImportDismissed).toEqual(['k1']);
    localStorage.clear();
  });
});

describe('last selected model', () => {
  it('saves, loads, and clears the model', () => {
    localStorage.clear();
    expect(loadLastSelectedModel()).toBeUndefined();
    saveLastSelectedModel({ id: 'claude-opus-5', provider: 'anthropic' });
    expect(loadLastSelectedModel()).toEqual({ id: 'claude-opus-5', provider: 'anthropic' });
    clearLastSelectedModel();
    expect(loadLastSelectedModel()).toBeUndefined();
  });

  it('ignores a malformed value', () => {
    localStorage.setItem('local-llm-ui-last-model', '{"id":1}');
    expect(loadLastSelectedModel()).toBeUndefined();
    localStorage.setItem('local-llm-ui-last-model', 'not json');
    expect(loadLastSelectedModel()).toBeUndefined();
  });
});

describe('isProviderConfigured', () => {
  const base = loadPreferences();

  it('treats providers that need no API key as configured', () => {
    expect(isProviderConfigured(base, 'bedrock')).toBe(true);
    expect(isProviderConfigured(base, 'lmstudio')).toBe(true);
    expect(isProviderConfigured(base, 'ollama')).toBe(true);
  });

  it('needs a non-blank API key for key-based providers', () => {
    expect(isProviderConfigured(base, 'groq')).toBe(false);
    expect(isProviderConfigured({ ...base, groqApiKey: '   ' }, 'groq')).toBe(false);
    expect(isProviderConfigured({ ...base, groqApiKey: 'gsk_123' }, 'groq')).toBe(true);
    expect(isProviderConfigured({ ...base, bedrockMantleApiKey: 'k' }, 'bedrock-mantle')).toBe(
      true
    );
  });
});

describe('Splash API key', () => {
  it('is optional: a provider with no required key stays configured', async () => {
    const { isProviderConfigured, OPTIONAL_PROVIDER_API_KEY_FIELDS, PROVIDER_API_KEY_FIELDS } =
      await import('../preferences');
    expect(OPTIONAL_PROVIDER_API_KEY_FIELDS.splash).toBe('splashApiKey');
    expect(PROVIDER_API_KEY_FIELDS.splash).toBeUndefined();
    expect(isProviderConfigured({} as never, 'splash')).toBe(true);
  });
});
