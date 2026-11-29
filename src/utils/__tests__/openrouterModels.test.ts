import { describe, expect, it } from 'vitest';

import { OPENROUTER_FREE_ROUTER, isOpenRouterFreeModel } from '../openrouterModels';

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
