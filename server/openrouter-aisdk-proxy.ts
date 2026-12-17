/**
 * OpenRouter AI SDK Proxy - Server-side streaming using @ai-sdk/openai-compatible
 *
 * Handles OpenRouter model discovery and chat requests using Vercel AI SDK.
 * API key is passed from the client via X-Api-Key header.
 * Supports web search (Brave Search, Exa, or Tavily), MCP tools, reasoning deltas, and SSE streaming.
 */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect } from 'vite';

import { errorMessageOr, extractErrorMessage } from '../src/utils/errorMessage.ts';
import { buildReasoningParams } from '../src/utils/thinkingEffort.ts';
import { runChatStream } from './chat-stream.ts';
import { hasPdf, modelMessagesOr400 } from './model-messages.ts';
import { capErrorText, errorForLog, readChatRequest, sendJsonError } from './security.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** OpenRouter model ids: `vendor/model`, with an optional `:variant` (Q8: stricter than other proxies) */
const MODEL_ID_PATTERN = /^[a-zA-Z0-9._\-/:@]+$/;

interface OpenRouterModelsResponse {
  data?: Array<{
    id: string;
    name: string;
    architecture?: { input_modalities?: unknown };
  }>;
}

/** The input modalities of a model, as strings only */
function inputModalitiesOf(model: { architecture?: { input_modalities?: unknown } }): string[] {
  const list = model.architecture?.input_modalities;
  return Array.isArray(list) ? list.filter((m): m is string => typeof m === 'string') : [];
}

/** How long the server keeps OpenRouter's model list for the PDF choice */
const MODALITIES_TTL_MS = 60 * 60 * 1000;
let modalitiesCache: { at: number; byModel: Map<string, string[]> } | null = null;

/** Keep the list; false when the payload has no list */
function storeModalities(payload: OpenRouterModelsResponse): boolean {
  if (!Array.isArray(payload?.data)) return false;
  const byModel = new Map<string, string[]>();
  for (const model of payload.data) {
    if (typeof model.id === 'string') byModel.set(model.id, inputModalitiesOf(model));
  }
  modalitiesCache = { at: Date.now(), byModel };
  // A fresh list ends the back-off of an earlier failed fetch
  listFailedAt = null;
  return true;
}

/** How long a failed list fetch is remembered: no new fetch, and the free parser, in that time */
const LIST_FAILURE_TTL_MS = 60 * 1000;
let listFailedAt: number | null = null;

/** For tests: forget the kept model list and a failed fetch */
export function clearOpenRouterModalitiesCache(): void {
  modalitiesCache = null;
  listFailedAt = null;
}

/**
 * The input modalities of `modelId` from the server's own copy of OpenRouter's model list
 * (fetched again after an hour). Empty when the list cannot load or has no such model. A failed
 * fetch is remembered for 60 s, so later requests do not wait on the list again.
 */
async function modelInputModalities(
  modelId: string,
  apiKey: string,
  abortSignal?: AbortSignal
): Promise<string[]> {
  if (listFailedAt !== null && Date.now() - listFailedAt < LIST_FAILURE_TTL_MS) return [];
  if (!modalitiesCache || Date.now() - modalitiesCache.at > MODALITIES_TTL_MS) {
    let loaded = false;
    try {
      const response = await fetch(`${OPENROUTER_BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        // Stop ends the fetch, and OpenRouter gets 10 s to answer
        signal: AbortSignal.any([
          ...(abortSignal ? [abortSignal] : []),
          AbortSignal.timeout(10_000),
        ]),
      });
      if (response.ok)
        loaded = storeModalities((await response.json()) as OpenRouterModelsResponse);
      else await response.body?.cancel();
    } catch (error) {
      // The browser left: not a failure of the list, so no back-off
      if (abortSignal?.aborted) throw error;
      // No list: the model counts as one that cannot read files, so the free parser runs
    }
    if (loaded) {
      listFailedAt = null;
    } else if (!(modalitiesCache && Date.now() - modalitiesCache.at <= MODALITIES_TTL_MS)) {
      // No fresh list: back off. Another call (the models route) can have stored a fresh list
      // while this fetch ran. A failure of the older fetch must not erase that list.
      listFailedAt = Date.now();
      modalitiesCache = null;
      return [];
    }
  }
  return modalitiesCache?.byModel.get(modelId) ?? [];
}

/**
 * The provider options for a PDF. OpenRouter parses a PDF for a model that cannot read files,
 * and its default parser is paid OCR. The app never starts a paid parser by itself: a model
 * without `file` in its input modalities gets the free `cloudflare-ai` engine; a model with it
 * gets the `native` engine, so a route that cannot read the PDF fails instead of falling back
 * to paid OCR.
 */
export async function pdfProviderOptions(
  modelId: string,
  apiKey: string,
  abortSignal?: AbortSignal
): Promise<{ openrouter: { plugins: Array<{ id: string; pdf: { engine: string } }> } }> {
  const modalities = await modelInputModalities(modelId, apiKey, abortSignal);
  const engine = modalities.includes('file') ? 'native' : 'cloudflare-ai';
  return { openrouter: { plugins: [{ id: 'file-parser', pdf: { engine } }] } };
}

function parseJsonSafely(value: string): unknown | null {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function extractOpenRouterError(rawBody: string): string | null {
  const parsed = parseJsonSafely(rawBody);
  if (!parsed || typeof parsed !== 'object') return null;

  const obj = parsed as Record<string, unknown>;
  const error = obj.error as Record<string, unknown> | undefined;
  if (!error) return null;

  const metadata = error.metadata as Record<string, unknown> | undefined;
  const message = error.message as string | undefined;

  if (metadata) {
    const providerName = metadata.provider_name as string | undefined;
    const raw = typeof metadata.raw === 'string' ? metadata.raw : '';
    // An HTML block page, or a 403 status as a word (not a part of a number)
    if (raw.toLowerCase().includes('<!doctype html') || /\b403\b/.test(raw)) {
      return providerName
        ? `${providerName} provider blocked the request (403). Try a different model.`
        : 'Provider blocked the request (403). Try a different model.';
    }
    if (providerName && message) {
      return `${providerName}: ${message}`;
    }
  }

  const code = error.code as number | undefined;
  if (message) return code ? `${message} (code: ${code})` : message;
  return null;
}

function getSafeErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null) {
    const err = error as {
      name?: string;
      cause?: unknown;
      responseBody?: unknown;
      body?: unknown;
      statusCode?: number;
      rawResponse?: { body?: string };
    };

    if (err.name === 'AbortError') {
      return 'Request was cancelled.';
    }
    if (err.name === 'TimeoutError') {
      return 'OpenRouter did not answer in time.';
    }

    // Extract from raw response body (OpenRouter JSON with provider errors)
    if (typeof err.responseBody === 'string' && err.responseBody.length > 0) {
      const msg = extractOpenRouterError(err.responseBody);
      if (msg) return msg;
    }

    // AI SDK: rawResponse.body
    if (typeof err.rawResponse?.body === 'string') {
      const msg = extractOpenRouterError(err.rawResponse.body);
      if (msg) return msg;
    }

    const nestedMessage =
      extractErrorMessage(err.responseBody) ||
      extractErrorMessage(err.body) ||
      extractErrorMessage(err.cause);

    if (nestedMessage) {
      return nestedMessage;
    }

    // Last resort: status-based generic messages
    if (err.statusCode === 403) {
      return 'Model provider blocked this request (403). Try a different model.';
    }
    if (err.statusCode === 401) {
      return 'Invalid OpenRouter API key.';
    }
  }

  return fallback;
}

async function handleModelsRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const apiKey = req.headers['x-api-key'] as string | undefined;
  if (!apiKey) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'OpenRouter API key required' }));
    return;
  }

  try {
    const response = await fetch(`${OPENROUTER_BASE_URL}/models`, {
      method: 'GET',
      // A hung upstream must not hold the request forever, as in the other models routes
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });

    if (!response.ok) {
      const bodyText = await response.text();
      const parsed = parseJsonSafely(bodyText);

      res.statusCode = response.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: capErrorText(
            errorMessageOr(parsed ?? bodyText, 'Failed to fetch OpenRouter models')
          ),
        })
      );
      return;
    }

    const payload = (await response.json()) as OpenRouterModelsResponse;
    storeModalities(payload);
    const models = Array.isArray(payload.data)
      ? payload.data
          .filter((model) => typeof model.id === 'string' && model.id.length > 0)
          .map((model) => ({
            id: model.id,
            name: model.name || model.id,
            inputModalities: inputModalitiesOf(model),
          }))
      : [];

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ provider: 'openrouter', models }));
  } catch (error) {
    console.error('OpenRouter models proxy error:', errorForLog(error));
    res.statusCode = (error as { name?: unknown } | null)?.name === 'TimeoutError' ? 504 : 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: capErrorText(getSafeErrorMessage(error, 'Failed to fetch OpenRouter models')),
      })
    );
  }
}

export function createOpenRouterAISDKProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    // Check the prefix before the parse: a path such as `//` makes `new URL` throw (crashes the server)
    if (!req.url?.startsWith('/api/openrouter/')) {
      return next();
    }
    const pathname = new URL(req.url, 'http://localhost').pathname;

    if (req.method === 'GET' && pathname === '/api/openrouter/models') {
      await handleModelsRequest(req, res);
      return;
    }

    if (req.method !== 'POST' || pathname !== '/api/openrouter/chat') {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const request = await readChatRequest(req, res);
    if (!request) return; // 413 or 400 already sent

    // Before the file decode: a bad model id needs no work on the files
    if (!MODEL_ID_PATTERN.test(request.model)) {
      sendJsonError(res, 400, 'Invalid model ID format');
      return;
    }

    // The files as this provider's parts (D-A c); a type that it cannot take is a 400
    const messages = modelMessagesOr400(res, request.messages, 'openrouter');
    if (!messages) return; // 400 already sent

    const apiKey = req.headers['x-api-key'] as string | undefined;
    if (!apiKey) {
      sendJsonError(res, 401, 'OpenRouter API key required');
      return;
    }

    // Web search API keys and the order to try the providers in
    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: 'OpenRouter AI SDK Proxy error:',
      call: async (abortSignal) => ({
        model: createOpenAICompatible({
          name: 'openrouter',
          baseURL: OPENROUTER_BASE_URL,
          apiKey,
          includeUsage: true,
        })(request.model),
        // A PDF for a model that cannot read files: the free parser, never the paid default
        ...(hasPdf(request.messages) && {
          providerOptions: await pdfProviderOptions(request.model, apiKey, abortSignal),
        }),
        // Sent to OpenRouter as reasoning_effort, only for models that accept it
        ...buildReasoningParams('openrouter', request.model, request.thinkingEffort),
      }),
      errorMessage: (error) => getSafeErrorMessage(error, 'OpenRouter request failed'),
      streamError: (error) => getSafeErrorMessage(error, 'OpenRouter streaming error'),
    });
  };
}
