import { describe, expect, it } from 'vitest';

import { parseSplashModels } from '../splashModels';

const first = (json: unknown) => parseSplashModels(json)?.models[0];

describe('parseSplashModels', () => {
  it('returns null for JSON that is not Splash', () => {
    expect(parseSplashModels(null)).toBeNull();
    expect(parseSplashModels({})).toBeNull();
    expect(parseSplashModels({ data: [] })).toBeNull();
    expect(parseSplashModels({ data: [{ id: '', capabilities: {} }] })).toBeNull();
    // A plain OpenAI list (LM Studio and others)
    expect(parseSplashModels({ data: [{ id: 'm', object: 'model', owned_by: 'x' }] })).toBeNull();
  });

  it('reads vision from the flag or the modalities, at the top or under capabilities', () => {
    expect(first({ data: [{ id: 'a', capabilities: {}, vision: true }] })?.vision).toBe(true);
    expect(first({ data: [{ id: 'a', input_modalities: ['text', 'image'] }] })?.vision).toBe(true);
    expect(
      first({ data: [{ id: 'a', capabilities: { input_modalities: ['image'] } }] })?.vision
    ).toBe(true);
    expect(first({ data: [{ id: 'a', capabilities: {} }] })?.vision).toBe(false);
  });

  it('reads the context size in the listed order', () => {
    const entry = { id: 'a', capabilities: { max_context_tokens: 1 }, max_model_len: 2 };
    expect(first({ data: [entry] })?.maxContextTokens).toBe(1);
    expect(
      first({ data: [{ id: 'a', max_model_len: 2, context_length: 3 }] })?.maxContextTokens
    ).toBe(2);
    expect(
      first({ data: [{ id: 'a', capabilities: {}, context_length: 3 }] })?.maxContextTokens
    ).toBe(3);
    expect(
      first({ data: [{ id: 'a', capabilities: {}, context_length: 'x' }] })
    ).not.toHaveProperty('maxContextTokens');
  });

  it('refuses an id that is too long or has control characters', () => {
    expect(parseSplashModels({ data: [{ id: 'a'.repeat(257), capabilities: {} }] })).toBeNull();
    expect(parseSplashModels({ data: [{ id: 'a\nb', capabilities: {} }] })).toBeNull();
    expect(first({ data: [{ id: 'a'.repeat(256), capabilities: {} }] })?.id).toHaveLength(256);
  });

  it('keeps only the efforts that Splash documents, once each', () => {
    expect(
      first({ data: [{ id: 'a', reasoning: { efforts: ['max', 'bogus', 'low', 'low'] } }] })
        ?.reasoningEfforts
    ).toEqual(['low', 'max']);
  });

  it('reads the efforts and keeps strings only', () => {
    expect(
      first({ data: [{ id: 'a', reasoning: { efforts: ['low', 1, 'high'] } }] })?.reasoningEfforts
    ).toEqual(['low', 'high']);
    expect(
      first({ data: [{ id: 'a', reasoning: {}, reasoning_efforts: ['low'] }] })?.reasoningEfforts
    ).toEqual(['low']);
    expect(
      first({ data: [{ id: 'a', capabilities: { reasoning_efforts: ['low'] } }] })?.reasoningEfforts
    ).toEqual(['low']);
    expect(first({ data: [{ id: 'a', capabilities: {} }] })?.reasoningEfforts).toEqual([]);
  });
});
