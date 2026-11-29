/**
 * OpenRouter's free models: the models that anybody with an OpenRouter key can use at no cost.
 *
 * OpenRouter marks them with an id that ends in `:free` (for example
 * `meta-llama/llama-3.3-70b-instruct:free`). `openrouter/free` is a router that picks a free model
 * for each request and never bills, so it counts too. A price of 0 in the list is not the rule:
 * some models with no price are not chat models.
 *
 * Shared code: no DOM and no Node imports.
 */

/** OpenRouter's router to a free model */
export const OPENROUTER_FREE_ROUTER = 'openrouter/free';

export const isOpenRouterFreeModel = (modelId: string): boolean =>
  modelId.endsWith(':free') || modelId === OPENROUTER_FREE_ROUTER;

/**
 * OpenRouter's name of a free model without its trailing "(free)": the model picker shows a
 * **Free** tag instead, so the word is not there twice. A name that is only "(free)" stays.
 */
export const withoutFreeSuffix = (name: string): string =>
  name.replace(/\s*\(free\)\s*$/i, '').trim() || name;
