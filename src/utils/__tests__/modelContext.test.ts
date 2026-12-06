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
