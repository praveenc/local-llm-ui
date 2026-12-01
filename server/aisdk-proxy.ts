/**
 * AI SDK Proxy - Server-side streaming for Groq and Cerebras
 * (the models route also lists the models of Anthropic; its chat has its own proxy)
 *
 * Handles chat requests using Vercel AI SDK with SSE streaming format.
 * API keys are passed from client via headers (stored in localStorage).
 * Supports an optional web search tool (Brave Search, Exa, or Tavily).
 */
import { createCerebras } from '@ai-sdk/cerebras';
import { createGroq } from '@ai-sdk/groq';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect } from 'vite';

import type { MCPServerConfig } from '../src/types/mcp.ts';
import { errorMessageOr } from '../src/utils/errorMessage.ts';
import { buildReasoningParams } from '../src/utils/thinkingEffort.ts';
import { runChatStream } from './chat-stream.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import { capErrorText, readChatRequest, sendJson, sendJsonError } from './security.ts';
import type { ChatRequestMessage } from './security.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

type AISDKProvider = 'groq' | 'cerebras';

interface ChatRequest {
  provider: AISDKProvider;
  model: string;
  messages: ChatRequestMessage[];
  max_tokens?: number;
  enableWebSearch?: boolean;
  mcpServers?: MCPServerConfig[];
  thinkingEffort?: unknown;
  /** Most model calls in one reply when tools are on */
  maxToolSteps?: unknown;
}

function createProvider(providerType: AISDKProvider, apiKey: string) {
  switch (providerType) {
    case 'groq':
      return createGroq({ apiKey });
    case 'cerebras':
      return createCerebras({ apiKey });
    default:
      throw new Error(`Unknown provider: ${providerType}`);
  }
}

/** The providers that the models route lists. Anthropic only lists; its chat has its own proxy. */
type ModelsProvider = AISDKProvider | 'anthropic';

const MODELS_PROVIDERS: readonly ModelsProvider[] = ['groq', 'cerebras', 'anthropic'];

/** Anthropic pages: `limit` is at most 1000, and the cap stops a loop of `has_more` */
const ANTHROPIC_PAGE_LIMIT = 1000;
const ANTHROPIC_MAX_PAGES = 5;
const ANTHROPIC_VERSION = '2023-06-01';

/** Longest wait for one upstream models call (each page of Anthropic is one call) */
const MODELS_TIMEOUT_MS = 10_000;

function getModelsEndpoint(provider: ModelsProvider): string {
  switch (provider) {
    case 'groq':
      return 'https://api.groq.com/openai/v1/models';
    case 'cerebras':
      return 'https://api.cerebras.ai/v1/models';
    case 'anthropic':
      return 'https://api.anthropic.com/v1/models';
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/** Hide the key, in case an upstream echoes it, then cut the text to the shared cap */
const capModelsError = (text: string, apiKey: string): string =>
  capErrorText(text.split(apiKey).join('[redacted]'));

// By name: a DOMException is not always an `Error` in every runtime
const isTimeoutError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { name?: unknown }).name === 'TimeoutError';

/** The status and text that go to the browser for an error that was thrown, not answered */
function thrownErrorAnswer(error: unknown, provider: string, apiKey: string) {
  if (isTimeoutError(error)) {
    return { status: 504, message: `${provider} did not answer in time` };
  }
  return { status: 500, message: capModelsError(errorMessageOr(error, 'Unknown error'), apiKey) };
}

/** Thrown when the upstream answers with an error status; the route passes the status on */
class UpstreamError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** One page of the Anthropic model list, after the shape check */
interface AnthropicPage {
  models: Array<{ id: string; name: string }>;
  hasMore: boolean;
  lastId: string | undefined;
}

function parseAnthropicPage(payload: unknown): AnthropicPage {
  const body = payload as { data?: unknown; has_more?: unknown; last_id?: unknown } | null;
  if (!body || typeof body !== 'object' || !Array.isArray(body.data)) {
    throw new UpstreamError(502, 'Invalid response from Anthropic');
  }
  const models: AnthropicPage['models'] = [];
  for (const item of body.data as unknown[]) {
    const model = item as { id?: unknown; display_name?: unknown } | null;
    if (!model || typeof model !== 'object' || typeof model.id !== 'string' || !model.id) continue;
    const name =
      typeof model.display_name === 'string' && model.display_name.trim()
        ? model.display_name
        : model.id;
    models.push({ id: model.id, name });
  }
  return {
    models,
    hasMore: body.has_more === true,
    lastId: typeof body.last_id === 'string' && body.last_id ? body.last_id : undefined,
  };
}

/** Anthropic `GET /v1/models`, following `has_more` with `after_id` for a few pages */
async function fetchAnthropicModels(apiKey: string): Promise<Array<{ id: string; name: string }>> {
  const models: Array<{ id: string; name: string }> = [];
  let afterId: string | undefined;

  for (let page = 0; page < ANTHROPIC_MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: String(ANTHROPIC_PAGE_LIMIT) });
    if (afterId) query.set('after_id', afterId);

    const response = await fetch(`${getModelsEndpoint('anthropic')}?${query}`, {
      method: 'GET',
      headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new UpstreamError(
        response.status,
        capModelsError(text || 'Failed to fetch anthropic models', apiKey)
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      // A timeout while the body is read is not a bad body
      if (isTimeoutError(error)) throw error;
      throw new UpstreamError(502, 'Invalid response from Anthropic');
    }
    const result = parseAnthropicPage(payload);
    models.push(...result.models);
    if (!result.hasMore || !result.lastId) break;
    afterId = result.lastId;
  }

  return models;
}

async function handleModelsRequest(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '', 'http://localhost');
  const provider = url.searchParams.get('provider');

  if (!provider || !(MODELS_PROVIDERS as readonly string[]).includes(provider)) {
    sendJson(res, 400, { error: 'Invalid or missing provider' });
    return;
  }

  const apiKey = req.headers['x-api-key'] as string;
  if (!apiKey) {
    sendJson(res, 401, { error: `API key required for ${provider}` });
    return;
  }

  if (provider === 'anthropic') {
    try {
      sendJson(res, 200, { provider, models: await fetchAnthropicModels(apiKey) });
    } catch (error) {
      if (error instanceof UpstreamError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      const answer = thrownErrorAnswer(error, provider, apiKey);
      console.error(`AI SDK models proxy error (${provider}):`, answer.message);
      sendJson(res, answer.status, { error: answer.message });
    }
    return;
  }

  try {
    const response = await fetch(getModelsEndpoint(provider as AISDKProvider), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });

    if (!response.ok) {
      const text = await response.text();
      sendJson(res, response.status, {
        error: capModelsError(text, apiKey) || `Failed to fetch ${provider} models`,
      });
      return;
    }

    const payload = (await response.json()) as {
      data?: Array<{
        id: string;
        active?: boolean;
        owned_by?: string;
      }>;
    };

    const models = Array.isArray(payload.data)
      ? payload.data
          .filter((m) => m.id && (m.active === undefined || m.active))
          .map((m) => ({ id: m.id, ownedBy: m.owned_by }))
      : [];

    sendJson(res, 200, { provider, models });
  } catch (error) {
    const answer = thrownErrorAnswer(error, provider, apiKey);
    console.error(`AI SDK models proxy error (${provider}):`, answer.message);
    sendJson(res, answer.status, { error: answer.message });
  }
}

export function createAISDKProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    // Models discovery endpoint
    if (req.method === 'GET' && req.url?.startsWith('/api/aisdk/models')) {
      await handleModelsRequest(req, res);
      return;
    }

    // Only handle POST requests to /api/aisdk/chat
    if (req.method !== 'POST' || !req.url?.startsWith('/api/aisdk/chat')) {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const body = await readChatRequest(req, res);
    if (!body) return; // 413 or 400 already sent

    // Validate provider
    if (body.provider !== 'groq' && body.provider !== 'cerebras') {
      sendJsonError(res, 400, 'Invalid provider');
      return;
    }
    // The provider gate checked the query parameter; the body must name the same provider (SEC-25)
    const queryProvider = new URL(req.url, 'http://localhost').searchParams.get('provider');
    if (queryProvider !== body.provider) {
      sendJsonError(res, 400, 'The provider in the query and the body must match');
      return;
    }
    const request: ChatRequest = { ...body, provider: body.provider };

    // Groq and Cerebras read text files only (D-A c); another type is a 400
    const messages = modelMessagesOr400(res, request.messages, request.provider);
    if (!messages) return; // 400 already sent

    // Get API key from header
    const apiKey = req.headers['x-api-key'] as string;
    if (!apiKey) {
      sendJsonError(res, 401, `API key required for ${request.provider}`);
      return;
    }

    // Web search API keys and the order to try the providers in
    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: `AI SDK Proxy error (${request.provider}):`,
      call: () => ({
        model: createProvider(request.provider, apiKey)(request.model),
        // Send the thinking effort only for models that accept it (gpt-oss on Groq)
        ...buildReasoningParams(request.provider, request.model, request.thinkingEffort),
      }),
      errorMessage: (error) => errorMessageOr(error, 'Unknown error'),
      streamError: (error) => capErrorText(errorMessageOr(error, 'Unknown error')),
    });
  };
}
