// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { get, post } from './fixtures/chat-proxy-harness';

const { pages } = vi.hoisted(() => ({ pages: [] as unknown[] }));

// Bedrock answers ListInferenceProfiles with the pages in `pages`, one per call
vi.mock('@aws-sdk/client-bedrock', () => ({
  BedrockClient: class {
    send = async () => pages.shift();
  },
  ListInferenceProfilesCommand: class {},
  InferenceProfileType: { SYSTEM_DEFINED: 'SYSTEM_DEFINED' },
}));

const { handleBedrockRequest } = await import('../bedrock-proxy');

const profile = (id: string, name: string, arn: string) => ({
  inferenceProfileId: id,
  inferenceProfileName: name,
  type: 'SYSTEM_DEFINED',
  models: [{ modelArn: arn }],
});

describe('Bedrock model list', () => {
  it('reads every page and names the family of Amazon Nova models', async () => {
    pages.push(
      {
        inferenceProfileSummaries: [
          profile('us.amazon.nova-2-lite-v1:0', 'US Nova 2 Lite', 'arn:aws:bedrock:::amazon.nova'),
        ],
        nextToken: 'next',
      },
      {
        inferenceProfileSummaries: [
          profile('us.anthropic.claude-x', 'US Claude X', 'arn:aws:bedrock:::anthropic.claude'),
        ],
      }
    );
    const reply = await get(handleBedrockRequest, '/api/bedrock/models');
    const { models } = JSON.parse(reply.body) as {
      models: Array<{ modelId: string; modelFamily: string }>;
    };
    expect(models.map((m) => [m.modelId, m.modelFamily])).toEqual([
      ['us.anthropic.claude-x', 'Anthropic Claude'],
      ['us.amazon.nova-2-lite-v1:0', 'Amazon Nova'],
    ]);
  });

  it('answers 405 with Allow: GET for another method', async () => {
    const reply = await post(handleBedrockRequest, '/api/bedrock/models', {});
    expect([reply.status, reply.headers.get('allow')]).toEqual([405, 'GET']);
  });
});
