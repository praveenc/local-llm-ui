import type { ModelInfo } from './types';

// Always the app's own proxy; the server reads the port of Splash (SPLASH_PORT)
const SPLASH_MODELS_URL = '/api/splash/models';

interface SplashModelsBody {
  models: { id: string; vision: boolean; maxContextTokens?: number; reasoningEfforts: string[] }[];
}

class SplashService {
  /** The API key is optional: Splash needs one only when it starts with `--api-key` */
  async getModels(apiKey?: string): Promise<ModelInfo[]> {
    const key = apiKey?.trim();
    const response = await fetch(SPLASH_MODELS_URL, {
      headers: key ? { 'X-Api-Key': key } : undefined,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(
        typeof body?.error === 'string' ? body.error : `HTTP error! status: ${response.status}`
      );
    }
    const data = (await response.json()) as SplashModelsBody;
    return (data.models ?? []).map((model) => ({
      modelId: model.id,
      modelName: model.id,
      provider: 'splash' as const,
      vision: model.vision === true,
      supportsThinking: (model.reasoningEfforts ?? []).length > 0,
      ...(model.maxContextTokens && { contextWindow: model.maxContextTokens }),
    }));
  }
}

export const splashService = new SplashService();
