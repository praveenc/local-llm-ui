/**
 * The chat stream of the AI SDK proxies: the tool set (MCP and web search), the `streamText`
 * call, the SSE events of the stream parts, the end events, the MCP cleanup, and the error reply.
 * Each proxy keeps its own checks, model, options, and error texts.
 */
import { streamText } from 'ai';
import type { ModelMessage, TextStreamPart, ToolSet } from 'ai';
import type { ServerResponse } from 'node:http';

import { ASK_USER_TOOL, askUserTimeoutMs } from '../src/utils/askUser.ts';
import { createAskUserTool } from './ask-user.ts';
import { getMCPTools } from './mcp-manager.ts';
import { applyFlattenRule } from './model-messages.ts';
import {
  abortOnClose,
  capErrorText,
  capMaxTokens,
  endStreamWithError,
  errorForLog,
  isAbortAfterClientLeft,
  sendJsonError,
  startEventStream,
} from './security.ts';
import type { ChatRequest } from './security.ts';
import { createThinkTagSplitter } from './think-tags.ts';
import type { ThinkPart } from './think-tags.ts';
import {
  noAnswerNotice,
  streamErrorMessage,
  toolErrorEvent,
  toolLoopOptions,
} from './tool-loop.ts';
import { usageEvent } from './usage.ts';
import { createWebSearchTool } from './web-search.ts';
import type { WebSearchProviderKey } from './web-search.ts';

type StreamOptions = Parameters<typeof streamText>[0];
type StreamResult = ReturnType<typeof streamText>;

/**
 * The MCP tools of the request, the web search tool, and the `ask_user` tool, which sends its
 * question with `write` on the reply's stream. `cleanup` releases the MCP clients; call it when
 * the reply ends, also after an error.
 */
export async function chatTools(
  request: Pick<
    ChatRequest,
    'mcpServers' | 'enableWebSearch' | 'enableAskUser' | 'askUserTimeoutMinutes'
  >,
  webSearchProviders: WebSearchProviderKey[],
  write: (chunk: string) => void
): Promise<{ tools: ToolSet | undefined; cleanup?: () => Promise<void> }> {
  let mcpTools: Record<string, unknown> = {};
  let cleanup: (() => Promise<void>) | undefined;
  if (request.mcpServers && request.mcpServers.length > 0) {
    const mcp = await getMCPTools(request.mcpServers);
    mcpTools = mcp.tools;
    cleanup = mcp.cleanup;
  }
  const allTools: ToolSet = { ...mcpTools } as ToolSet;
  if (request.enableWebSearch && webSearchProviders.length > 0) {
    allTools.webSearch = createWebSearchTool(webSearchProviders);
  }
  if (request.enableAskUser) {
    allTools[ASK_USER_TOOL] = createAskUserTool(
      write,
      askUserTimeoutMs(request.askUserTimeoutMinutes)
    );
  }
  return { tools: Object.keys(allTools).length > 0 ? allTools : undefined, cleanup };
}

/** Release the MCP clients in the background; a failure only gets a log line */
export function cleanUpMcp(cleanup: (() => Promise<void>) | undefined): void {
  cleanup?.().catch((err: unknown) => console.warn('[MCP] Cleanup error:', errorForLog(err)));
}

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

/**
 * Write the SSE event of one stream part: text, reasoning, a tool call, a tool error, a tool
 * result, or an error with the text from `errorText`. Other parts send nothing.
 */
export function writeStreamPart(
  res: ServerResponse,
  part: TextStreamPart<ToolSet>,
  errorText: (error: unknown) => string = streamErrorMessage
): void {
  if (part.type === 'text-delta') {
    res.write(sse({ content: part.text }));
  } else if (part.type === 'reasoning-delta') {
    res.write(sse({ reasoning: part.text }));
  } else if (part.type === 'tool-call') {
    res.write(
      sse({
        toolCall: {
          id: part.toolCallId,
          name: part.toolName,
          args: 'input' in part ? part.input : {},
        },
      })
    );
  } else if (part.type === 'tool-error') {
    res.write(toolErrorEvent(part));
  } else if (part.type === 'tool-result') {
    res.write(
      sse({
        toolResult: {
          id: part.toolCallId,
          name: part.toolName,
          result: 'output' in part ? part.output : part,
        },
      })
    );
  } else if (part.type === 'error') {
    res.write(sse({ error: capErrorText(errorText(part.error)) }));
  }
}

/**
 * The end of a reply: a notice when it has no answer text, the usage event (none when the stream
 * failed), and `[DONE]`
 */
export async function endChatStream(
  res: ServerResponse,
  result: Parameters<typeof noAnswerNotice>[0] & Parameters<typeof usageEvent>[0],
  startTime: number
): Promise<void> {
  // The browser left: nothing can reach it
  if (res.destroyed) return;
  const notice = await noAnswerNotice(result);
  if (notice) res.write(sse({ content: notice }));
  const usage = await usageEvent(result, startTime);
  if (usage) res.write(usage);
  res.write('data: [DONE]\n\n');
  res.end();
}

export interface ChatStreamOptions {
  /** The first argument of the log line of a thrown error */
  logPrefix: string;
  /**
   * The model and the provider's own `streamText` options. Runs after the MCP start, with the
   * signal that aborts when the browser leaves.
   */
  call: (
    abortSignal: AbortSignal
  ) =>
    | Pick<StreamOptions, 'model' | 'providerOptions' | 'reasoning'>
    | Promise<Pick<StreamOptions, 'model' | 'providerOptions' | 'reasoning'>>;
  /** The text of a thrown error, for the SSE error event or the JSON 500 */
  errorMessage: (error: unknown) => string;
  /** The text of an error part in the stream (default `streamErrorMessage`) */
  streamError?: (error: unknown) => string;
  /** Split <think> tags in the text into reasoning, for models that write thinking inline */
  splitThinkTags?: boolean;
}

/**
 * Run a chat reply: the tools, `streamText`, the SSE events, the end events, and the MCP cleanup.
 * A thrown error gets a log line with its reason and an SSE error event, or a JSON 500 when the
 * stream has not started. Nothing is logged or sent after the browser left.
 */
export async function runChatStream(
  res: ServerResponse,
  request: ChatRequest,
  messages: ModelMessage[],
  webSearchProviders: WebSearchProviderKey[],
  options: ChatStreamOptions
): Promise<void> {
  let mcpCleanup: (() => Promise<void>) | undefined;
  try {
    const chat = await chatTools(request, webSearchProviders, (chunk) => res.write(chunk));
    const tools = chat.tools;
    mcpCleanup = chat.cleanup;
    // After the tools are ready, as in the Bedrock proxy, so the time does not include the MCP start
    const startTime = Date.now();

    // Cancel streamText when the browser closes the connection
    const abortSignal = abortOnClose(res);
    // The browser left during the MCP start: do not call the model (the catch ends quietly)
    abortSignal.throwIfAborted();

    const result: StreamResult = streamText({
      ...(await options.call(abortSignal)),
      // AI SDK 7 rejects system messages in `messages` by default; the local user owns the whole prompt
      allowSystemInMessages: true,
      // A tool step of an earlier reply whose tool is not offered now goes as text (D0-5)
      messages: applyFlattenRule(messages, new Set(Object.keys(tools ?? {}))),
      maxOutputTokens: capMaxTokens(request.max_tokens),
      tools,
      abortSignal,
      // Tool loop that always ends with an answer (see tool-loop.ts)
      ...toolLoopOptions(tools, { maxSteps: request.maxToolSteps }),
    });

    startEventStream(res);

    // Models without a reasoning field write <think> tags in the text. Each step of the tool loop
    // gets its own splitter.
    let splitter = options.splitThinkTags ? createThinkTagSplitter() : undefined;
    const writeParts = (parts: ThinkPart[]) => {
      for (const out of parts) res.write(sse({ [out.type]: out.text }));
    };
    for await (const part of result.stream) {
      if (splitter && part.type === 'text-delta') {
        writeParts(splitter.push(part.text));
      } else if (splitter && part.type === 'text-end') {
        // Text that the splitter holds back (for example "<") comes out before the tool call
        writeParts(splitter.flush());
      } else if (splitter && part.type === 'finish-step') {
        // Release held text, and an unclosed <think> does not go into the next step
        writeParts(splitter.flush());
        splitter = createThinkTagSplitter();
      } else {
        writeStreamPart(res, part, options.streamError);
      }
    }
    // Release text held back at the end of the stream (for example a partial "<thi")
    if (splitter) writeParts(splitter.flush());

    await endChatStream(res, result, startTime);
    cleanUpMcp(mcpCleanup);
  } catch (error) {
    cleanUpMcp(mcpCleanup);
    // The browser left and the call stopped: not a proxy error, and no one to answer
    if (isAbortAfterClientLeft(error, res)) return;
    console.error(options.logPrefix, errorForLog(error));

    const errorMessage = options.errorMessage(error);
    // The stream has started: report the error as an SSE event, so the chat shows it
    if (endStreamWithError(res, errorMessage)) return;
    sendJsonError(res, 500, errorMessage);
  }
}
