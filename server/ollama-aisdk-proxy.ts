/**
 * Ollama AI SDK Proxy - Server-side streaming using ollama-ai-provider-v2
 *
 * Handles chat requests to Ollama using the AI SDK community provider.
 * Supports reasoning/thinking content extraction for models like Qwen3.
 * Supports an optional web search tool (Brave Search, Exa, or Tavily).
 */
import { createOllama } from 'ollama-ai-provider-v2';
import type { Connect } from 'vite';

import { ollamaThinkValue } from '../src/utils/thinkingEffort.ts';
import type { OllamaThinkingInfo } from '../src/utils/thinkingEffort.ts';
import { runChatStream } from './chat-stream.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import { readChatRequest, sendJsonError } from './security.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

const OLLAMA_API = 'http://localhost:11434/api';
const SHOW_TIMEOUT_MS = 10_000;

// Create Ollama provider instance
const ollama = createOllama({
  baseURL: OLLAMA_API,
});

type OllamaThinking = { supported: boolean; thinking?: OllamaThinkingInfo };

/** The /api/show answers per model, so that each chat turn does not ask Ollama again */
const SHOW_CACHE_TTL_MS = 5 * 60 * 1000;
const showCache = new Map<string, { at: number; info: OllamaThinking }>();

/**
 * The model's thinking controls from Ollama /api/show. Models without the "thinking"
 * capability reject a `think` value, so `supported` is false for them and when the lookup fails.
 */
async function getOllamaThinking(model: string, abortSignal: AbortSignal): Promise<OllamaThinking> {
  const cached = showCache.get(model);
  if (cached && Date.now() - cached.at < SHOW_CACHE_TTL_MS) return cached.info;
  try {
    const response = await fetch(`${OLLAMA_API}/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      // Stop ends the lookup, and Ollama gets 10 s to answer
      signal: AbortSignal.any([abortSignal, AbortSignal.timeout(SHOW_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { supported: false };
    }
    const data = (await response.json()) as {
      capabilities?: string[];
      thinking?: OllamaThinkingInfo;
    };
    const info = {
      supported: data.capabilities?.includes('thinking') ?? false,
      thinking: data.thinking,
    };
    showCache.set(model, { at: Date.now(), info });
    return info;
  } catch {
    return { supported: false };
  }
}

/**
 * A fetch that sets a level name ("low", "medium", "high") as `think` in the Ollama request
 * body, for models such as gpt-oss. The AI SDK Ollama provider accepts only true/false.
 */
const fetchWithThink =
  (think: string): typeof fetch =>
  (input, init) => {
    if (typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      init = { ...init, body: JSON.stringify({ ...body, think }) };
    }
    return fetch(input, init);
  };

function ollamaErrorMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : 'Unknown error';
  return rawMessage.includes('ECONNREFUSED') || rawMessage.includes('fetch failed')
    ? 'Cannot connect to Ollama. Please ensure Ollama is running on port 11434.'
    : rawMessage;
}

export function createOllamaAISDKProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    // Only handle POST requests to /api/ollama-aisdk/chat
    if (req.method !== 'POST' || !req.url?.startsWith('/api/ollama-aisdk/chat')) {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const request = await readChatRequest(req, res);
    if (!request) return; // 413 or 400 already sent

    // The files as this provider's parts (D-A c); a type that it cannot take is a 400
    const messages = modelMessagesOr400(res, request.messages, 'ollama');
    if (!messages) return; // 400 already sent

    // Web search API keys and the order to try the providers in
    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    // Check if this might be a thinking model (qwen3, deepseek, etc.)
    const modelLower = request.model.toLowerCase();
    const isThinkingModel =
      modelLower.includes('qwen') || modelLower.includes('deepseek') || modelLower.includes('r1');

    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: 'Ollama AI SDK Proxy error:',
      call: async (abortSignal) => {
        // Thinking effort chosen in the chat input
        let think: boolean | string | undefined;
        if (request.thinkingEffort !== undefined && request.thinkingEffort !== 'default') {
          const info = await getOllamaThinking(request.model, abortSignal);
          if (info.supported) think = ollamaThinkValue(request.thinkingEffort, info.thinking);
        }
        // No value from the effort: keep the old rule, thinking on for names that suggest a
        // thinking model. Never when the user chose Off.
        if (think === undefined && isThinkingModel && request.thinkingEffort !== 'off') {
          think = true;
        }
        if (typeof think === 'string') {
          return {
            model: createOllama({ baseURL: OLLAMA_API, fetch: fetchWithThink(think) })(
              request.model
            ),
          };
        }
        return {
          model: ollama(request.model),
          ...(think !== undefined && { providerOptions: { ollama: { think } } }),
        };
      },
      errorMessage: ollamaErrorMessage,
      // AI SDK 7 sends a failed model call as an error part, not a throw
      streamError: ollamaErrorMessage,
      // Split <think> tags in the text, for models that write thinking inline instead of in a
      // separate field (message.thinking, which comes as reasoning parts)
      splitThinkTags: true,
    });
  };
}
