/**
 * Bedrock AI SDK Proxy
 *
 * Server-side proxy using @ai-sdk/amazon-bedrock for streaming chat.
 * Returns responses in AI SDK UIMessage stream format.
 * Supports an optional web search tool (Brave Search, Exa, or Tavily).
 */
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { getModelCapabilities } from '@ai-sdk/anthropic/internal';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { streamText } from 'ai';
import type { IncomingMessage, ServerResponse } from 'http';

import type { MCPServerConfig } from '../src/types/mcp.ts';
import { isRecord } from '../src/utils/isRecord.ts';
import {
  buildReasoningParams,
  fallbackReasoningLevel,
  grokReasoningEffort,
  isGrokModel,
} from '../src/utils/thinkingEffort.ts';
import type { ReasoningLevel } from '../src/utils/thinkingEffort.ts';
import { chatTools, cleanUpMcp, endChatStream, writeStreamPart } from './chat-stream.ts';
import { getMCPServerStatus } from './mcp-manager.ts';
import { applyFlattenRule, modelMessagesOr400 } from './model-messages.ts';
import {
  abortOnClose,
  capErrorText,
  capMaxTokens,
  endStreamWithError,
  errorForLog,
  isAbortAfterClientLeft,
  readBodyWithLimit,
  readChatRequest,
  sendJson,
  sendJsonError,
  startEventStream,
} from './security.ts';
import { streamErrorMessage, toolLoopOptions } from './tool-loop.ts';
import { WEB_SEARCH_KEY_REQUIRED_ERROR, getWebSearchProviders } from './web-search.ts';

// Initialize Bedrock provider with credential chain
const bedrock = createAmazonBedrock({
  region: process.env.AWS_REGION || 'us-west-2',
  credentialProvider: fromNodeProviderChain(),
});

/** Share of the model's max output tokens that each effort uses as a thinking budget */
const THINKING_BUDGET_SHARE: Record<Exclude<ReasoningLevel, 'none'>, number> = {
  minimal: 0.02,
  low: 0.1,
  medium: 0.3,
  high: 0.6,
  xhigh: 0.9,
};

/**
 * Thinking settings for a Claude model on Bedrock.
 *
 * - `display: 'summarized'` makes Claude 4.7+ and 5.x return the thinking text. They omit it
 *   by default.
 * - Claude 4.0 - 4.5 take a thinking token budget. The AI SDK adds the budget to max_tokens, and
 *   on Bedrock it does not cap the sum at the model limit, so Bedrock rejects the request. We
 *   set the budget here and lower max_tokens so that the sum fits.
 */
function claudeThinkingConfig(
  model: string,
  reasoning: ReasoningLevel | undefined,
  maxTokens: number
): {
  maxTokens: number;
  reasoningConfig?: { display: 'summarized'; type?: 'enabled'; budgetTokens?: number };
} {
  if (!reasoning || reasoning === 'none' || !/claude/i.test(model)) return { maxTokens };
  const capabilities = getModelCapabilities(model);
  if (capabilities.supportsAdaptiveThinking || capabilities.rejectsBudgetThinking) {
    return { maxTokens, reasoningConfig: { display: 'summarized' } };
  }
  const modelMax = capabilities.maxOutputTokens;
  const budgetTokens = Math.min(
    modelMax - 1024,
    Math.max(1024, Math.round(modelMax * THINKING_BUDGET_SHARE[reasoning]))
  );
  return {
    maxTokens: Math.min(maxTokens, modelMax - budgetTokens),
    reasoningConfig: { display: 'summarized', type: 'enabled', budgetTokens },
  };
}

/** Error message plus the response body, which holds Bedrock's own message */
function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const body = (error as { responseBody?: unknown }).responseBody;
  return typeof body === 'string' ? `${error.message} ${body}` : error.message;
}

/**
 * The status and a clear text for a credential, IAM, or validation (400) error. Undefined for
 * other errors. `error` can be any thrown value.
 */
function friendlyBedrockError(error: unknown): { status: number; message?: string } | undefined {
  const err = (typeof error === 'object' && error !== null ? error : {}) as {
    name?: string;
    message?: string;
    statusCode?: number;
    data?: { message?: string };
    responseBody?: string;
  };
  if (
    err.name === 'CredentialsProviderError' ||
    err.message?.includes('CredentialsProviderError') ||
    err.message?.includes('Could not load credentials')
  ) {
    return {
      status: 401,
      message: 'AWS credentials not found. Please configure AWS credentials in your environment.',
    };
  }
  if (err.name === 'AccessDeniedException' || err.message?.includes('Access Denied')) {
    return { status: 403, message: 'Access denied to Amazon Bedrock. Check IAM permissions.' };
  }
  if (err.statusCode === 400) {
    // Surface Bedrock validation errors (e.g. unsupported MIME type) with the actual message
    let bodyMessage: unknown;
    try {
      bodyMessage = err.responseBody ? JSON.parse(err.responseBody).message : undefined;
    } catch {
      // Not JSON: no message from the body
    }
    const message = err.data?.message || bodyMessage;
    return { status: 400, message: typeof message === 'string' ? message : undefined };
  }
  return undefined;
}

/** The text of an error part in the stream: the clear text when there is one */
const bedrockStreamError = (error: unknown): string =>
  friendlyBedrockError(error)?.message ?? streamErrorMessage(error);

export async function handleBedrockAISDKRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const { pathname } = new URL(req.url || '', 'http://localhost');
  const route =
    pathname === '/api/bedrock-aisdk/chat'
      ? handleChat
      : pathname === '/api/bedrock-aisdk/mcp-status'
        ? handleMCPStatus
        : undefined;
  if (!route) {
    sendJsonError(res, 404, 'Not found');
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
    return;
  }

  try {
    await route(req, res);
  } catch (error) {
    // The browser left and the call stopped: not a proxy error, and no one to answer
    if (isAbortAfterClientLeft(error, res)) return;
    console.error('Bedrock AI SDK proxy error:', errorForLog(error));

    // The stream has started: the status and headers are sent, so report the error in SSE format
    if (endStreamWithError(res, bedrockStreamError(error))) return;

    const friendly = friendlyBedrockError(error);
    const err = error as { name?: unknown; message?: unknown } | null;
    // The stream headers can be set but not sent yet
    res.removeHeader('Connection');
    sendJson(res, friendly?.status ?? 500, {
      error: capErrorText(friendly?.message ?? 'Internal server error'),
      errorType: err?.name,
      errorDetail: capErrorText(typeof err?.message === 'string' ? err.message : ''),
    });
  }
}

/** A list of MCP server configs (SEC-07); the default 10 MB is for chat bodies with files */
const MCP_STATUS_BODY_LIMIT = 256 * 1024;

/**
 * Handle MCP server status check — returns per-server connectivity and tool list.
 */
async function handleMCPStatus(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyWithLimit(req, res, MCP_STATUS_BODY_LIMIT);
  if (body === null) return; // 413 already sent

  // A fixed error text: the text of JSON.parse quotes the body, which holds MCP env values
  let parsed: unknown;
  try {
    parsed = JSON.parse(body || '{}');
  } catch {
    sendJsonError(res, 400, 'Invalid JSON body');
    return;
  }
  if (
    !isRecord(parsed) ||
    (parsed.mcpServers !== undefined &&
      !(Array.isArray(parsed.mcpServers) && parsed.mcpServers.every(isRecord)))
  ) {
    sendJsonError(res, 400, 'mcpServers must be an array of objects');
    return;
  }
  const { mcpServers, closeOthers } = parsed as {
    mcpServers?: MCPServerConfig[];
    closeOthers?: unknown;
  };

  // closeOthers: the list is the full set of servers, so the other cached ones can close
  const servers = await getMCPServerStatus(mcpServers ?? [], {
    closeOthers: closeOthers === true,
  });

  sendJson(res, 200, { servers });
}

async function handleChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
  const request = await readChatRequest(req, res);
  if (!request) return; // 413 or 400 already sent
  const { model, messages, max_tokens, enableWebSearch, thinkingEffort, maxToolSteps } = request;

  // The files as Bedrock parts: images and documents, other text files in the text (D-A c)
  const transformedMessages = modelMessagesOr400(res, messages, 'bedrock');
  if (!transformedMessages) return; // 400 already sent

  // Web search API keys and the order to try the providers in
  const webSearchProviders = getWebSearchProviders(req.headers);

  if (enableWebSearch && webSearchProviders.length === 0) {
    sendJsonError(res, 401, WEB_SEARCH_KEY_REQUIRED_ERROR);
    return;
  }

  // Send the thinking effort only for models that accept it
  const reasoningParams = buildReasoningParams('bedrock', model, thinkingEffort);

  let mcpCleanup: (() => Promise<void>) | undefined;
  try {
    // MCP and web search tools. Inside the try, so a failure after the MCP start still cleans up
    const chat = await chatTools(request, webSearchProviders, (chunk) => res.write(chunk));
    const tools = chat.tools;
    mcpCleanup = chat.cleanup;
    // A tool step of an earlier reply whose tool is not offered now goes as text (D0-5)
    const historyMessages = applyFlattenRule(
      transformedMessages,
      new Set(Object.keys(tools ?? {}))
    );

    // Cancel streamText when the browser closes the connection
    const abortSignal = abortOnClose(res);

    // Request options for a thinking effort (undefined: send none)
    const thinkingOptions = (reasoning: ReasoningLevel | undefined) => {
      const maxOutputTokens = capMaxTokens(max_tokens);
      if (reasoning && isGrokModel(model)) {
        // The AI SDK has no `reasoning` mapping for Grok; set Bedrock's own field
        return {
          maxOutputTokens,
          providerOptions: {
            amazonBedrock: {
              additionalModelRequestFields: { reasoning_effort: grokReasoningEffort(reasoning) },
            },
          },
        };
      }
      const thinking = claudeThinkingConfig(model, reasoning, maxOutputTokens);
      return {
        maxOutputTokens: thinking.maxTokens,
        ...(reasoning && { reasoning }),
        ...(thinking.reasoningConfig && {
          providerOptions: { amazonBedrock: { reasoningConfig: thinking.reasoningConfig } },
        }),
      };
    };
    const startStream = (reasoning: ReasoningLevel | undefined) =>
      streamText({
        model: bedrock(model),
        // AI SDK 7 rejects system messages in `messages` by default; the local user owns the whole prompt
        allowSystemInMessages: true,
        messages: historyMessages,
        tools,
        abortSignal,
        // Tool loop that always ends with an answer (see tool-loop.ts)
        ...toolLoopOptions(tools, { maxSteps: maxToolSteps, disableToolsOnLastStep: false }),
        ...thinkingOptions(reasoning),
      });

    const startTime = Date.now();

    let reasoning = reasoningParams.reasoning;
    let result = startStream(reasoning);
    let canRetry = reasoning !== undefined;

    // Use SSE format to stream text and then send usage metadata
    startEventStream(res);

    // Stream text chunks and handle tool calls
    for (;;) {
      let retryWith: ReasoningLevel | null = null;
      for await (const part of result.stream) {
        if (part.type === 'error' && canRetry && reasoning) {
          // Some models reject some efforts (OpenAI models on Bedrock reject 'minimal'). Retry
          // once with the nearest effort from the error's list of accepted values.
          retryWith = fallbackReasoningLevel(reasoning, errorText(part.error));
          if (retryWith) break;
        }
        writeStreamPart(res, part, bedrockStreamError);
        // Only an error before any output can be retried
        if (part.type !== 'error' && part.type !== 'start' && part.type !== 'start-step') {
          canRetry = false;
        }
      }
      if (!retryWith) break;
      console.warn(
        `Bedrock: ${model} rejected effort '${reasoning}'. Retrying with '${retryWith}'.`
      );
      reasoning = retryWith;
      canRetry = false;
      result = startStream(reasoning);
    }

    // The notice, the usage (none when the stream failed; the error part reported it), [DONE]
    await endChatStream(res, result, startTime);
    cleanUpMcp(mcpCleanup);
  } catch (error) {
    cleanUpMcp(mcpCleanup);
    throw error; // handleBedrockAISDKRequest logs it and answers
  }
}
