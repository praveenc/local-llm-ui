/**
 * LM Studio AI SDK Proxy - Server-side streaming using @ai-sdk/openai-compatible
 *
 * Handles chat requests to LM Studio's OpenAI-compatible server through the AI SDK, so LM
 * Studio gets the same tool loop, web search, and MCP tools as the other providers.
 * Reasoning: the provider reports `reasoning_content` (and `reasoning`) deltas as reasoning
 * parts. Models that write <think> tags inline are split by think-tags.ts.
 */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { Connect } from 'vite';

import { runChatStream } from './chat-stream.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import { readChatRequest, sendJsonError } from './security.ts';
import { streamErrorMessage } from './tool-loop.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

const LMSTUDIO_BASE_URL = 'http://localhost:1234/v1';

// LM Studio needs no API key; the provider requires one, so send a placeholder
const lmstudio = createOpenAICompatible({
  name: 'lmstudio',
  baseURL: LMSTUDIO_BASE_URL,
  apiKey: 'lm-studio',
  includeUsage: true,
});

const NOT_CONNECTED =
  'Cannot connect to LM Studio. Please ensure LM Studio is running with the server enabled on port 1234.';

/** A short message for an error; a refused connection gets the LM Studio hint */
function lmstudioErrorMessage(error: unknown): string {
  const message = streamErrorMessage(error);
  return message.includes('ECONNREFUSED') || message.includes('fetch failed')
    ? NOT_CONNECTED
    : message;
}

export function createLMStudioAISDKProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    // Only handle POST requests to /api/lmstudio-aisdk/chat
    if (req.method !== 'POST' || !req.url?.startsWith('/api/lmstudio-aisdk/chat')) {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const request = await readChatRequest(req, res);
    if (!request) return; // 413 or 400 already sent

    // The files as this provider's parts (D-A c); a type that it cannot take is a 400
    const messages = modelMessagesOr400(res, request.messages, 'lmstudio');
    if (!messages) return; // 400 already sent

    // Web search API keys and the order to try the providers in
    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: 'LMStudio AI SDK Proxy error:',
      call: () => ({ model: lmstudio(request.model) }),
      errorMessage: lmstudioErrorMessage,
      streamError: lmstudioErrorMessage,
      // Models without a reasoning field write <think> tags in the text
      splitThinkTags: true,
    });
  };
}
