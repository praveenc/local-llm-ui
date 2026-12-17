/**
 * Model discovery for the AI SDK providers: Groq, Cerebras, and Anthropic. Each lists its models
 * through /api/aisdk/models. Only Anthropic has a static list for when that fails with a key
 * that works.
 *
 * The chat itself goes through the server proxies (see server/aisdk-proxy.ts and
 * server/anthropic-aisdk-proxy.ts). The browser only lists models here.
 */
import { PROVIDER_NAMES } from '../utils/attachments';
import type { ModelInfo } from './types';

type AISDKProvider = 'groq' | 'cerebras' | 'anthropic';

// The 4 latest models, used when Anthropic's own list cannot be fetched
const ANTHROPIC_MODELS_FALLBACK = [
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
];

/** The key of the provider, from the preferences (the only store of provider keys) */
export interface ApiKeyOptions {
  apiKey?: string;
}

interface ProviderModelResponse {
  models?: Array<{
    id: string;
    /** Display name, when the provider gives one (Anthropic) */
    name?: string;
  }>;
}

export class AISDKService {
  private provider: AISDKProvider;

  constructor(provider: AISDKProvider) {
    this.provider = provider;
  }

  private async fetchRemoteModels(apiKey: string): Promise<ModelInfo[]> {
    const response = await fetch(`/api/aisdk/models?provider=${this.provider}`, {
      method: 'GET',
      headers: {
        'X-Api-Key': apiKey,
      },
    });

    if (!response.ok) {
      const errorData = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(errorData.error || `Failed to fetch ${this.provider} models`, {
        cause: response.status,
      });
    }

    const data = (await response.json()) as ProviderModelResponse;
    if (!Array.isArray(data.models)) {
      throw new Error(`Invalid ${this.provider} models response`);
    }

    return data.models.map((model) => ({
      modelId: model.id,
      modelName: model.name?.trim() ? model.name : model.id,
      provider: this.provider,
    }));
  }

  /**
   * Get available models for this provider
   */
  async getModels({ apiKey }: ApiKeyOptions = {}): Promise<ModelInfo[]> {
    // Only return models if API key is configured
    const key = apiKey?.trim();
    if (!key) {
      return [];
    }

    try {
      return await this.fetchRemoteModels(key);
    } catch (error) {
      // A bad key shows in the model picker, not as a list of models that cannot reply
      const badKey = error instanceof Error && (error.cause === 401 || error.cause === 403);
      if (this.provider !== 'anthropic' || badKey) {
        throw new Error(
          `Cannot connect to ${PROVIDER_NAMES[this.provider]}. Please check your API key.`,
          { cause: error }
        );
      }
      console.warn('Failed to fetch anthropic models remotely, using fallback:', error);
    }

    return ANTHROPIC_MODELS_FALLBACK.map((model) => ({
      modelId: model.id,
      modelName: model.name,
      provider: this.provider,
    }));
  }
}

// Export singleton instances for each provider
export const groqService = new AISDKService('groq');
export const cerebrasService = new AISDKService('cerebras');
export const anthropicService = new AISDKService('anthropic');
