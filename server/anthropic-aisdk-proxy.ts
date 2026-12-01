/**
 * Anthropic AI SDK Proxy - Server-side streaming for Anthropic Claude models
 *
 * Handles chat requests using Vercel AI SDK with SSE streaming format.
 * API key passed from client via header (stored in localStorage).
 * Supports a web search tool (Brave Search, Exa, or Tavily) and thinking effort.
 */
import { createAnthropic } from '@ai-sdk/anthropic';
import type { Connect } from 'vite';

import { buildReasoningParams } from '../src/utils/thinkingEffort.ts';
import { runChatStream } from './chat-stream.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import { readChatRequest, sendJsonError } from './security.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

export function createAnthropicProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    // Only handle POST requests to /api/anthropic/chat
    if (req.method !== 'POST' || !req.url?.startsWith('/api/anthropic/chat')) {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const request = await readChatRequest(req, res);
    if (!request) return; // 413 or 400 already sent

    // The files as this provider's parts (D-A c); a type that it cannot take is a 400
    const messages = modelMessagesOr400(res, request.messages, 'anthropic');
    if (!messages) return; // 400 already sent

    // Get API key from header
    const apiKey = req.headers['x-api-key'] as string;
    if (!apiKey) {
      sendJsonError(res, 401, 'Anthropic API key required');
      return;
    }

    // Web search API keys and the order to try the providers in
    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: 'Anthropic Proxy error:',
      // Send the thinking effort only for models that accept it. The AI SDK maps it to adaptive
      // thinking (and asks for the thinking text) or to a thinking token budget.
      call: () => ({
        model: createAnthropic({ apiKey })(request.model),
        ...buildReasoningParams('anthropic', request.model, request.thinkingEffort),
      }),
      errorMessage: (error) => (error instanceof Error ? error.message : 'Unknown error'),
    });
  };
}
