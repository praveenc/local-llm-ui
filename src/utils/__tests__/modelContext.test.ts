import { describe, expect, it } from 'vitest';

import { getModelContextLimits } from '../modelContext';

describe('getModelContextLimits for Bedrock Mantle', () => {
  it.each(['openai.gpt-oss-120b', 'mistral.ministral-3-8b'])(
    'does not give %s the limits of another model',
    (modelId) => {
      const limits = getModelContextLimits(modelId, 'bedrock-mantle');
      expect(limits.tokenlensModelId).toBeNull();
      expect(limits.contextWindow).toBeGreaterThan(16_385);
    }
  );
});

describe('getModelContextLimits for models that tokenlens does not know', () => {
  it.each([
    ['gemma2:latest', 'ollama', 8192],
    ['mistral:7b', 'ollama', 32768],
    ['llama3.1-8b', 'cerebras', 8192],
  ] as const)('uses the table value for %s', (modelId, provider, contextWindow) => {
    expect(getModelContextLimits(modelId, provider).contextWindow).toBe(contextWindow);
  });

  it('reads an OpenRouter model from tokenlens', () => {
    expect(getModelContextLimits('meta-llama/llama-3.3-70b-instruct', 'openrouter')).toMatchObject({
      contextWindow: 128000,
      tokenlensModelId: 'meta-llama/llama-3.3-70b-instruct',
    });
  });
});
