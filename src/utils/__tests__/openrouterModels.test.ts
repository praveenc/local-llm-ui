import { describe, expect, it } from 'vitest';

import {
  OPENROUTER_FREE_ROUTER,
  isOpenRouterFreeModel,
  withoutFreeSuffix,
} from '../openrouterModels';

describe('isOpenRouterFreeModel', () => {
  it.each([
    'meta-llama/llama-3.3-70b-instruct:free',
    'qwen/qwen3-coder:free',
    OPENROUTER_FREE_ROUTER,
  ])('counts %s as free', (id) => expect(isOpenRouterFreeModel(id)).toBe(true));

  it.each([
    'meta-llama/llama-3.3-70b-instruct',
    'openrouter/auto',
    // A price of 0 is not the rule: this music model is not a chat model
    'google/lyria-3-pro-preview',
    'vendor/free-model',
    'vendor/model:freebie',
  ])('does not count %s as free', (id) => expect(isOpenRouterFreeModel(id)).toBe(false));
});

describe('withoutFreeSuffix', () => {
  it.each([
    ['Google: Gemma 4 31B (free)', 'Google: Gemma 4 31B'],
    // OpenRouter's own name, with two spaces before "(free)"
    ['Google: Gemma 4 26B A4B  (free)', 'Google: Gemma 4 26B A4B'],
    ['Model (FREE)', 'Model'],
    ['Free Models Router', 'Free Models Router'],
    ['Model (free) preview', 'Model (free) preview'],
    ['(free)', '(free)'],
  ])('%s → %s', (name, expected) => expect(withoutFreeSuffix(name)).toBe(expected));
});
