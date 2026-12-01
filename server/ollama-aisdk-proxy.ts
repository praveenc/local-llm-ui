/**
 * Ollama AI SDK Proxy - Server-side streaming using ollama-ai-provider-v2
 *
 * Handles chat requests to Ollama using the AI SDK community provider.
 * Supports reasoning/thinking content extraction for models like Qwen3.
 * Supports an optional web search tool (Brave Search, Exa, or Tavily).
 */
import { streamText } from 'ai';
import type { ToolSet } from 'ai';
import { createOllama } from 'ollama-ai-provider-v2';
import type { Connect } from 'vite';

import { ollamaThinkValue } from '../src/utils/thinkingEffort.ts';
import type { OllamaThinkingInfo } from '../src/utils/thinkingEffort.ts';
import { getMCPTools } from './mcp-manager.ts';
import { modelMessagesOr400 } from './model-messages.ts';
import {
  abortOnClose,
  capMaxTokens,
  endStreamWithError,
  errorForLog,
  isAbortAfterClientLeft,
  readChatRequest,
  sendJsonError,
  startEventStream,
} from './security.ts';
import { createThinkTagSplitter } from './think-tags.ts';
import {
  noAnswerNotice,
  streamErrorMessage,
  toolErrorEvent,
  toolLoopOptions,
} from './tool-loop.ts';
import { usageEvent } from './usage.ts';
import {
  WEB_SEARCH_KEY_REQUIRED_ERROR,
  createWebSearchTool,
  getWebSearchProviders,
} from './web-search.ts';

const OLLAMA_API = 'http://localhost:11434/api';
const SHOW_TIMEOUT_MS = 10_000;

// Create Ollama provider instance
const ollama = createOllama({
  baseURL: OLLAMA_API,
});

/**
 * The model's thinking controls from Ollama /api/show. Models without the "thinking"
 * capability reject a `think` value, so `supported` is false for them and when the lookup fails.
 */
async function getOllamaThinking(
  model: string,
  abortSignal: AbortSignal
): Promise<{ supported: boolean; thinking?: OllamaThinkingInfo }> {
  try {
    const response = await fetch(`${OLLAMA_API}/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      // Stop ends the lookup, and Ollama gets 10 s to answer
      signal: AbortSignal.any([abortSignal, AbortSignal.timeout(SHOW_TIMEOUT_MS)]),
    });
    if (!response.ok) return { supported: false };
    const data = (await response.json()) as {
      capabilities?: string[];
      thinking?: OllamaThinkingInfo;
    };
    return { supported: data.capabilities?.includes('thinking') ?? false, thinking: data.thinking };
  } catch {
    return { supported: false };
  }
}

/**
 * A fetch that sets `think` in the Ollama request body. The AI SDK Ollama provider accepts only
 * true/false, but models such as gpt-oss take a level name ("low", "medium", "high").
 */
const fetchWithThink =
  (think: boolean | string): typeof fetch =>
  (input, init) => {
    if (typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      init = { ...init, body: JSON.stringify({ ...body, think }) };
    }
    return fetch(input, init);
  };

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

    let mcpCleanup: (() => Promise<void>) | undefined;
    try {
      const startTime = Date.now();

      // Check if this might be a thinking model (qwen3, deepseek, etc.)
      const modelLower = request.model.toLowerCase();
      const isThinkingModel =
        modelLower.includes('qwen') || modelLower.includes('deepseek') || modelLower.includes('r1');

      // Get MCP tools if configured
      let mcpTools: Record<string, unknown> = {};
      if (request.mcpServers && request.mcpServers.length > 0) {
        const mcp = await getMCPTools(request.mcpServers);
        mcpTools = mcp.tools;
        mcpCleanup = mcp.cleanup;
      }

      // Configure tools - merge web search and MCP tools
      const allTools: ToolSet = { ...mcpTools } as ToolSet;
      if (request.enableWebSearch && webSearchProviders.length > 0) {
        allTools.webSearch = createWebSearchTool(webSearchProviders);
      }
      const tools = Object.keys(allTools).length > 0 ? allTools : undefined;

      // Cancel streamText when the browser closes the connection
      const abortSignal = abortOnClose(res);

      // Thinking effort chosen in the chat input. Without one ("Default"), keep the old rule:
      // turn thinking on for model names that suggest a thinking model.
      let think: boolean | string | undefined;
      if (request.thinkingEffort !== undefined && request.thinkingEffort !== 'default') {
        const info = await getOllamaThinking(request.model, abortSignal);
        if (info.supported) think = ollamaThinkValue(request.thinkingEffort, info.thinking);
      }
      const model =
        think === undefined
          ? ollama(request.model)
          : createOllama({ baseURL: OLLAMA_API, fetch: fetchWithThink(think) })(request.model);

      // Use AI SDK streamText with ollama provider
      const result = await streamText({
        model,
        // AI SDK 7 rejects system messages in `messages` by default; the local user owns the whole prompt
        allowSystemInMessages: true,
        messages,
        maxOutputTokens: capMaxTokens(request.max_tokens),
        tools,
        abortSignal,
        // Tool loop that always ends with an answer (see tool-loop.ts)
        ...toolLoopOptions(tools, { maxSteps: request.maxToolSteps }),
        // Enable thinking for supported models
        ...(think === undefined &&
          isThinkingModel && {
            providerOptions: {
              ollama: { think: true },
            },
          }),
      });

      // Split <think> tags in the text (for models that write thinking inline instead of in a
      // separate field). Each step of the tool loop gets its own splitter.
      let splitter = createThinkTagSplitter();
      const writeParts = (parts: Array<{ type: 'reasoning' | 'content'; text: string }>) => {
        for (const out of parts) {
          res.write(`data: ${JSON.stringify({ [out.type]: out.text })}\n\n`);
        }
      };

      // Set up SSE response
      startEventStream(res);

      // Stream the response - use fullStream to handle tool calls
      for await (const part of result.stream) {
        if (part.type === 'text-delta') {
          writeParts(splitter.push(part.text));
        } else if (part.type === 'text-end') {
          // Text that the splitter holds back (for example "<") comes out before the tool call
          writeParts(splitter.flush());
        } else if (part.type === 'finish-step') {
          // An unclosed <think> does not go into the next step
          splitter = createThinkTagSplitter();
        } else if (part.type === 'reasoning-delta') {
          // Thinking that Ollama returns in its own field (message.thinking)
          res.write(`data: ${JSON.stringify({ reasoning: part.text })}\n\n`);
        } else if (part.type === 'tool-call') {
          res.write(
            `data: ${JSON.stringify({
              toolCall: {
                id: part.toolCallId,
                name: part.toolName,
                args: 'input' in part ? part.input : {},
              },
            })}\n\n`
          );
        } else if (part.type === 'tool-error') {
          res.write(toolErrorEvent(part));
        } else if (part.type === 'tool-result') {
          res.write(
            `data: ${JSON.stringify({
              toolResult: {
                id: part.toolCallId,
                name: part.toolName,
                result: 'output' in part ? part.output : part,
              },
            })}\n\n`
          );
        } else if (part.type === 'error') {
          res.write(`data: ${JSON.stringify({ error: streamErrorMessage(part.error) })}\n\n`);
        }
      }

      // Release text held back at the end of the stream (for example a partial "<thi")
      writeParts(splitter.flush());

      // Explain a reply that ends with no answer text
      const notice = await noAnswerNotice(result);
      if (notice) res.write(`data: ${JSON.stringify({ content: notice })}\n\n`);

      // Usage of each model call and of the reply; none when the stream failed
      const usage = await usageEvent(result, startTime);
      if (usage) res.write(usage);

      res.write('data: [DONE]\n\n');
      res.end();

      // Clean up stale MCP clients
      if (mcpCleanup) {
        mcpCleanup().catch((err: unknown) =>
          console.warn('[MCP] Cleanup error:', errorForLog(err))
        );
      }
    } catch (error) {
      // Clean up MCP clients on error too
      if (mcpCleanup) {
        mcpCleanup().catch((err: unknown) =>
          console.warn('[MCP] Cleanup error:', errorForLog(err))
        );
      }
      // The browser left and the call stopped: not a proxy error, and no one to answer
      if (isAbortAfterClientLeft(error, res)) return;
      console.error('Ollama AI SDK Proxy error:', errorForLog(error));

      const rawMessage = error instanceof Error ? error.message : 'Unknown error';
      const errorMessage =
        rawMessage.includes('ECONNREFUSED') || rawMessage.includes('fetch failed')
          ? 'Cannot connect to Ollama. Please ensure Ollama is running on port 11434.'
          : rawMessage;

      // The stream has started: report the error as an SSE event, so the chat shows it
      if (endStreamWithError(res, errorMessage)) return;

      sendJsonError(res, 500, errorMessage);
    }
  };
}
