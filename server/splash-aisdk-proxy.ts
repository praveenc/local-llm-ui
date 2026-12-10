/**
 * Splash AI SDK Proxy - Server-side streaming using @ai-sdk/openai-compatible
 *
 * Handles chat requests to a local Splash server (OpenAI-compatible) through the AI SDK, so
 * Splash gets the same tool loop, web search, and MCP tools as the other providers.
 */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { Connect } from 'vite';

import { buildReasoningParams } from '../src/utils/thinkingEffort.ts';
import { runChatStream } from './chat-stream.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import { readChatRequest, sendJsonError } from './security.ts';
import { splashBaseUrl, splashErrorMessage, splashKey } from './splash.ts';
import { streamErrorMessage } from './tool-loop.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

const errorMessage = (error: unknown) => splashErrorMessage(error, streamErrorMessage);

export function createSplashAISDKProxy(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    if (req.method !== 'POST' || !req.url?.startsWith('/api/splash-aisdk/chat')) {
      return next();
    }

    // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
    const request = await readChatRequest(req, res);
    if (!request) return; // 413 or 400 already sent

    const messages = modelMessagesOr400(res, request.messages, 'splash');
    if (!messages) return; // 400 already sent

    const webSearchProviders = getWebSearchProviders(req.headers);
    if (request.enableWebSearch && webSearchProviders.length === 0) {
      sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
      return;
    }

    // Per request: the key is never kept
    const apiKey = splashKey(req.headers);
    await runChatStream(res, request, messages, webSearchProviders, {
      logPrefix: 'Splash AI SDK Proxy error:',
      call: () => ({
        model: createOpenAICompatible({
          name: 'splash',
          baseURL: splashBaseUrl,
          apiKey,
          includeUsage: true,
          // A redirect could send the key to another host
          fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }),
        })(request.model),
        ...buildReasoningParams('splash', request.model, request.thinkingEffort),
      }),
      errorMessage,
      streamError: errorMessage,
      splitThinkTags: false,
    });
  };
}
