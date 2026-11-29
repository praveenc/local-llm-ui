import { describe, expect, it } from 'vitest';

import {
  ALL_PROVIDERS,
  PROVIDER_SELECTION_MESSAGES,
  effectivePreferredProvider,
  parseProviderSelectionRequest,
  parseProviderSelectionResponse,
  parseProvidersFile,
} from '../providerSelection';

describe('parseProvidersFile', () => {
  it('keeps known ids once, in the app order, and drops unknown ids', () => {
    expect(parseProvidersFile({ version: 1, enabled: ['groq', 'gpt', 'ollama', 'groq'] })).toEqual([
      'ollama',
      'groq',
    ]);
  });

  it.each([
    ['null', null],
    ['a list', ['ollama']],
    ['no version', { enabled: ['ollama'] }],
    ['version 2', { version: 2, enabled: ['ollama'] }],
    ['enabled not a list', { version: 1, enabled: 'ollama' }],
    ['no known id', { version: 1, enabled: ['gpt'] }],
    ['an empty list', { version: 1, enabled: [] }],
  ])('does not count a file with %s', (_name, value) => {
    expect(parseProvidersFile(value)).toBeUndefined();
  });
});

describe('parseProviderSelectionRequest', () => {
  it('accepts known ids and puts them in the app order', () => {
    expect(parseProviderSelectionRequest({ enabled: ['anthropic', 'ollama'] })).toEqual({
      ok: true,
      value: { enabled: ['ollama', 'anthropic'] },
    });
  });

  it.each([
    [{}, PROVIDER_SELECTION_MESSAGES.notList],
    [{ enabled: 'ollama' }, PROVIDER_SELECTION_MESSAGES.notList],
    [[], PROVIDER_SELECTION_MESSAGES.notList],
    [{ enabled: ['ollama', 'gpt'] }, PROVIDER_SELECTION_MESSAGES.unknown],
    [{ enabled: [1] }, PROVIDER_SELECTION_MESSAGES.unknown],
    [{ enabled: Array(40).fill('ollama') }, PROVIDER_SELECTION_MESSAGES.unknown],
    [{ enabled: [] }, PROVIDER_SELECTION_MESSAGES.empty],
  ])('refuses %j', (value, error) => {
    expect(parseProviderSelectionRequest(value)).toEqual({ ok: false, error });
  });
});

describe('parseProviderSelectionResponse', () => {
  it('reads a valid answer', () => {
    expect(
      parseProviderSelectionResponse({ configured: false, enabled: [...ALL_PROVIDERS] })
    ).toEqual({ configured: false, enabled: [...ALL_PROVIDERS] });
  });

  it.each([
    null,
    {},
    { configured: 'yes', enabled: ['ollama'] },
    { configured: true, enabled: [] },
  ])('does not read %j', (value) => expect(parseProviderSelectionResponse(value)).toBeUndefined());
});

describe('effectivePreferredProvider', () => {
  it('keeps the preferred provider while it is on', () => {
    expect(effectivePreferredProvider('anthropic', ['ollama', 'anthropic'])).toBe('anthropic');
  });

  it('falls back to the first provider that is on', () => {
    expect(effectivePreferredProvider('anthropic', ['lmstudio', 'groq'])).toBe('lmstudio');
  });
});
