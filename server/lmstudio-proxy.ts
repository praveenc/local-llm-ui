import type { IncomingMessage, ServerResponse } from 'http';

import { isRecord } from '../src/utils/isRecord.ts';
import { errorForLog, sendJson } from './security.ts';

/**
 * The list of all downloaded models, from LM Studio's REST API. The OpenAI-compatible
 * `/v1/models` lists only the models that are loaded. No SDK: `@lmstudio/sdk` needs zod 3, which
 * has an advisory with no fix (#272).
 */
const LMSTUDIO_MODELS_URL = 'http://localhost:1234/api/v1/models';
const REQUEST_TIMEOUT_MS = 5000;
const NOT_CONNECTED = 'LM Studio is not connected. Start LM Studio and enable its local server.';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

/** One LLM of the REST list in the app's form, or null for an embedding model or a bad entry */
function toModel(entry: unknown) {
  if (!isRecord(entry) || entry.type !== 'llm') return null;
  const key = text(entry.key);
  if (!key) return null;
  return {
    // The key is the id that LM Studio's chat endpoint and `/v1/models` use
    modelId: key,
    modelName: text(entry.display_name) ?? key,
    provider: 'lmstudio' as const,
    maxContextLength:
      typeof entry.max_context_length === 'number' ? entry.max_context_length : undefined,
    architecture: text(entry.architecture),
    paramsString: text(entry.params_string),
    // LM Studio says whether the model reads images (D-A c)
    vision: isRecord(entry.capabilities) && entry.capabilities.vision === true,
  };
}

export async function handleLMStudioRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const { pathname } = new URL(req.url || '', 'http://localhost');
  if (pathname !== '/api/lmstudio-sdk/models') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
    return;
  }

  let response: Response;
  try {
    response = await fetch(LMSTUDIO_MODELS_URL, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'TimeoutError') {
      sendJson(res, 504, { error: 'LM Studio did not answer the model list in time.' });
      return;
    }
    console.warn('[LMStudio] Model discovery unavailable — local server is not connected.');
    sendJson(res, 503, { error: NOT_CONNECTED, errorType: 'ConnectionError' });
    return;
  }

  // An LM Studio with no REST API: an empty list makes the browser use `/v1/models` (loaded only)
  if (response.status === 404) {
    await response.body?.cancel();
    sendJson(res, 200, { models: [] });
    return;
  }
  if (!response.ok) {
    await response.body?.cancel();
    console.warn(`[LMStudio] Model list failed: HTTP ${response.status}`);
    sendJson(res, 502, { error: `LM Studio answered the model list with HTTP ${response.status}` });
    return;
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    console.warn('[LMStudio] Model list is not JSON:', errorForLog(error));
    sendJson(res, 502, { error: 'LM Studio sent a model list that is not valid' });
    return;
  }
  if (!isRecord(body) || !Array.isArray(body.models)) {
    sendJson(res, 502, { error: 'LM Studio sent a model list that is not valid' });
    return;
  }

  const models = body.models.map(toModel).filter((model) => model !== null);
  console.log(`LMStudio: Found ${models.length} LLM models`);
  sendJson(res, 200, { models });
}
