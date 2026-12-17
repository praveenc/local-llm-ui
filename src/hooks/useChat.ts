/**
 * useChat Hook
 *
 * Custom hook for managing chat with AI SDK streaming.
 * Handles message state, streaming, and conversation persistence.
 * Supports all providers: each one has a server proxy that streams the same SSE events.
 */
import { toast } from 'sonner';

import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  KiroConversationSession,
  Message,
  MessageFeedback,
  NewAttachment,
  Provider,
  ReplyEnd,
} from '../db/types';
import { conversationService } from '../services/conversationService';
import { kiroService } from '../services/kiro';
import { prepareKiroSend } from '../services/kiroSyncs';
import { notifyReply } from '../services/replyNotices';
import type { KiroModelMeta } from '../services/types';
import { notifyWebSearch } from '../services/webSearchNotices';
import type { FilePart, MessagePart, ToolCallPart, UIMessage } from '../types/ai-messages';
import {
  base64Size,
  base64ToBytes,
  createUIMessage,
  getTextContent,
  toUIMessages,
} from '../types/ai-messages';
import { ASK_USER_TOOL, parseAskUserRequest } from '../utils/askUser';
import {
  PROVIDER_NAMES,
  acceptsKind,
  classifyFile,
  fileAccepts,
  hasUnsafeNameCharacter,
  listNames,
  messageLimitReason,
  quoteFileName,
} from '../utils/attachments';
import type { FileAccepts, FileKind } from '../utils/attachments';
import { extractErrorMessage } from '../utils/errorMessage';
import {
  type KiroChatRequest,
  type KiroHistoryMessage,
  kiroSessionIsStale,
} from '../utils/kiroChat';
import {
  endApproval,
  openApproval,
  parseKiroPermissionQuestion,
  parseKiroPermissionResult,
} from '../utils/kiroPermissions';
import { isKiroChatInSync, parseKiroSessionStamp } from '../utils/kiroSessions';
import { checkableServers } from '../utils/mcpServers';
import { getMediaTypeFromFormat } from '../utils/mediaTypes';
import {
  type StoredPart,
  type WirePart,
  appendStreamText,
  capToolOutput,
  endOpenToolCalls,
  toWireParts,
} from '../utils/messageParts';
import {
  DEFAULT_MANTLE_REGION,
  PROVIDER_API_KEY_FIELDS,
  loadPreferences,
} from '../utils/preferences';
import { isRunningStatus, replyStore } from '../utils/replyStore';
import {
  parseSessionOptionsSnapshot,
  processWideOptionIds,
  sessionOptionsToSend,
  snapshotValues,
} from '../utils/sessionOptions';
import { createSseLineReader } from '../utils/sseLines';
import { supportsThinkingEffort, thinkingEffortOptions, withoutMax } from '../utils/thinkingEffort';
import type { ThinkingEffort } from '../utils/thinkingEffort';
import { isWebSearchTool, toStoredToolCall } from '../utils/toolResults';
import { type MessageUsage, parseMessageUsage } from '../utils/usage';
import { buildWebSearchHeaders } from '../utils/webSearch';
import { useConversation, useConversationMutations } from './index';
import {
  type StreamToolCall,
  questionTarget,
  questionToolCall,
  withQuestionEnded,
  withQuestionsEnded,
} from './kiroApprovalState';
import { useReply } from './useReplies';
import {
  NEW_CHAT_KEY,
  clearPendingSessionOptions,
  movePendingSessionOptions,
  pendingSessionOptions,
} from './useSessionOptions';

type ChatStatus = 'idle' | 'streaming' | 'submitted' | 'error';

/**
 * A file to send with a message: base64 `bytes`. A file whose bytes were not kept (D-C) has no
 * `bytes`: regenerate and retry send it as a text line and keep its name.
 */
interface ChatFile {
  name: string;
  format: string;
  bytes?: string;
  size?: number;
}

/** The most bytes of JSON that the server takes in one request (`MAX_BODY_SIZE`, `server/security.ts`) */
export const REQUEST_LIMIT = 10 * 1024 * 1024;

/**
 * Room for the messages of one request: their text and their files. The 1 MB margin is for the
 * rest of the body (model, settings, the MCP server list) and the JSON escapes of odd text.
 * Earlier files past it go as a text line (D-E).
 */
export const REQUEST_BUDGET = REQUEST_LIMIT - 1024 * 1024;

/** The model that the chat sends to */
export interface ChatModel {
  id: string;
  name: string;
  provider: Provider;
  /** The provider reports that the model can think (Ollama) */
  supportsThinking?: boolean;
  /** False when the provider reports that the model cannot use tools (Ollama) */
  supportsTools?: boolean;
  /** Kiro: the model's effort levels, for the Thinking choices */
  kiro?: KiroModelMeta;
  /** The file types that the model reads; unset: the provider's table (D-A c) */
  accepts?: FileAccepts;
}

interface UseChatOptions {
  conversationId: string | null;
  selectedModel: ChatModel | null;
  maxTokens: number;
  /** Most model calls in one reply when tools are on */
  maxToolSteps: number;
  thinkingEffort: ThinkingEffort;
  enableWebSearch?: boolean;
  /** The provider can use the `ask_user` tool (not Kiro, not Mantle); the preference turns it on */
  enableAskUser?: boolean;
  onConversationChange?: (id: string | null) => void;
}

interface UseChatReturn {
  messages: UIMessage[];
  status: ChatStatus;
  error: string | null;
  wasInterrupted: boolean;
  /**
   * Progress of the streaming reply before its first output, for example "Starting Kiro…".
   * Not stored with the reply.
   */
  streamStatus: string | null;
  sendMessage: (content: string, files?: ChatFile[]) => Promise<void>;
  regenerate: (messageIndex: number) => Promise<void>;
  /** Resend the last user message after a failed reply */
  retryLast: () => Promise<void>;
  forkAndSend: (messageIndex: number, content: string) => Promise<void>;
  /**
   * Replaces the text of a user message and sends it again with its files. The messages after
   * it are deleted first. Not for a Kiro chat: Kiro keeps its own history (D12).
   */
  editAndResend: (messageIndex: number, content: string) => Promise<void>;
  /** Thumbs up or down on a message; the same rating again clears it */
  rateMessage: (messageId: string, feedback: MessageFeedback) => Promise<void>;
  stopGeneration: () => void;
  clearMessages: () => void;
}

export function useChat({
  conversationId: externalConversationId,
  selectedModel,
  maxTokens,
  maxToolSteps,
  thinkingEffort,
  enableWebSearch = false,
  enableAskUser = false,
  onConversationChange,
}: UseChatOptions): UseChatReturn {
  // The open chat as the database has it. A reply of the open chat shows from the reply store.
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [internalConversationId, setInternalConversationId] = useState<string | null>(null);

  const activeConversationId = externalConversationId ?? internalConversationId;

  // The reply of the open chat: running, or ended and not yet dismissed. A reply of another chat
  // keeps running in the store and never shows here.
  const reply = useReply(activeConversationId);
  const shownMessages = reply?.messages ?? messages;
  const status: ChatStatus = reply?.status ?? 'idle';

  // The toasts need the chat on screen. Leaving a chat drops its ended reply: the chat then
  // reads the database when it opens again.
  useEffect(() => {
    replyStore.setOnScreen(activeConversationId);
    return () => {
      if (activeConversationId) replyStore.dismiss(activeConversationId);
    };
  }, [activeConversationId]);

  // Load conversation from DB
  const { messages: dbMessages, attachments: dbAttachments } =
    useConversation(activeConversationId);
  const {
    createConversation,
    addMessage,
    deleteMessagesFromSequence,
    forkConversation,
    setMessageFeedback,
    getConversation,
    getMessages,
    setKiroSession,
    setTitleFromKiro,
  } = useConversationMutations();

  // Sync DB messages to local state when conversation loads (adjusting state during render).
  // Another chat clears the list until its messages load; an empty chat shows no messages. A
  // reply in the store still shows first (`shownMessages`), and the store entry stays as it is.
  // The stored file bytes come with the messages and change on their own (D-C).
  // Nothing is synced at mount: cached messages can be there on the first render
  const [syncedDbMessages, setSyncedDbMessages] = useState<typeof dbMessages>(undefined);
  const [syncedDbAttachments, setSyncedDbAttachments] = useState<typeof dbAttachments>(undefined);
  const [syncedConversationId, setSyncedConversationId] = useState(activeConversationId);
  if (activeConversationId !== syncedConversationId) {
    setSyncedConversationId(activeConversationId);
    setSyncedDbMessages(dbMessages);
    setSyncedDbAttachments(dbAttachments);
    setMessages(dbMessages ? toUIMessages(dbMessages, dbAttachments) : []);
  } else if (dbMessages !== syncedDbMessages || dbAttachments !== syncedDbAttachments) {
    setSyncedDbMessages(dbMessages);
    setSyncedDbAttachments(dbAttachments);
    if (dbMessages) setMessages(toUIMessages(dbMessages, dbAttachments));
  }

  // Stop the reply of the open chat only. A new chat or a fork that this hook put on screen goes
  // first: the view does not render it yet. Refs, so that a closure from an earlier render stops
  // the same chat. Not the store's global `onScreen`, which another view can change.
  const latestConversationId = useRef(activeConversationId);
  const startedConversationId = useRef<string | null>(null);
  const creatingChat = useRef(false);
  useEffect(() => {
    latestConversationId.current = activeConversationId;
    // The view shows this chat now (or the user opened another one)
    startedConversationId.current = null;
  }, [activeConversationId]);
  const stopGeneration = useCallback(() => {
    const id = startedConversationId.current ?? latestConversationId.current;
    if (id) void replyStore.stop(id);
  }, []);

  // New chat: the reply of the chat that was open keeps running in its own chat
  const clearMessages = useCallback(() => {
    setMessages([]);
    setInternalConversationId(null);
    onConversationChange?.(null);
  }, [onConversationChange]);

  // Send message
  const sendMessage = useCallback(
    async (
      content: string,
      files?: ChatFile[],
      // Used by forkAndSend: send into a conversation that state does not show yet. `onScreen`
      // is false when the user opened another chat during a wait: the reply runs in the background.
      target?: { conversationId: string; history: UIMessage[]; onScreen: boolean }
    ) => {
      if (!selectedModel || isRunningStatus(status)) return;

      const { provider, id: modelId, name: modelName } = selectedModel;
      const isKiro = provider === 'kiro';
      // A message with only files has no text (no made-up text is stored); Kiro takes no files
      if (!content.trim() && (isKiro || !files?.length)) return;
      // A model that cannot use tools gets no web search and no MCP tools (Ollama rejects them)
      const useTools = selectedModel.supportsTools !== false;

      // Create conversation if needed
      let currentConversationId = target?.conversationId ?? activeConversationId;
      // The caller of a resend or a fork knows if the view still shows the chat
      let onScreen = target ? target.onScreen : false;
      if (!currentConversationId) {
        // A second submit while the chat is made would make a second chat
        if (creatingChat.current) return;
        creatingChat.current = true;
        // The composer ignores a failed submit: say it here
        const newConversation = await createConversation()
          .catch((err: unknown) => {
            console.error('Failed to create the chat:', err);
            toast.error('Could not create the chat. Try again.');
          })
          .finally(() => {
            creatingChat.current = false;
          });
        if (!newConversation) return;
        currentConversationId = newConversation.id;
        // Agent and option picks made before the chat existed go with its first message (K9)
        movePendingSessionOptions(NEW_CHAT_KEY, currentConversationId);
        // The user opened another chat during the wait: the new chat replies in the background
        onScreen = latestConversationId.current === activeConversationId;
        if (onScreen) {
          setInternalConversationId(currentConversationId);
          onConversationChange?.(currentConversationId);
        }
      }
      // One reply per chat
      if (replyStore.isRunning(currentConversationId)) return;
      // A new chat or a fork is on screen now, also before the view renders it
      if (onScreen) {
        replyStore.setOnScreen(currentConversationId);
        startedConversationId.current = currentConversationId;
      }
      // The messages before this one. The list is empty while the open chat loads: read the
      // stored messages then, so that the model gets the history of the chat.
      let baseMessages = target?.history ?? shownMessages;
      if (!target && activeConversationId && shownMessages.length === 0) {
        const stored = await Promise.all([
          getMessages(activeConversationId),
          // A failed file read only shows the earlier files as not kept
          conversationService.getAttachments(activeConversationId).catch(() => undefined),
        ]).catch(() => undefined);
        if (!stored) {
          // Without the history the model would answer with no context: send nothing
          toast.error('Could not load the earlier messages of this chat. Try again.');
          return;
        }
        // Another send started during the read
        if (replyStore.isRunning(activeConversationId)) return;
        baseMessages = toUIMessages(stored[0], stored[1]);
      }

      // Kiro keeps its own history: what the session has seen, and the chat's earlier messages (D12)
      let kiroRequest: KiroChatRequest | undefined;
      // The chat's Kiro record before this message, for the turn count (K7)
      let storedKiro: KiroConversationSession | undefined;
      // Kiro's time of the session after the reply, stored when the chat counts its turns (K11)
      let kiroUpdatedAt: string | undefined;
      // The session of this reply, from its first event
      let kiroSession: KiroConversationSession | undefined;
      // Kiro started on the message: an event of the turn came after the session event (K11)
      let kiroStarted = false;
      // The server sends one sessionOptions event before the prompt; later ones are the turn's
      let kiroOptionEvents = 0;
      // Set by the stream loop so the abort handler can flush text received so far
      let flushOnAbort: (() => void) | null = null;
      // Set by the stream loop: saves the reply so far after a stop or a failure (#134), and
      // says whether it has text. Undefined when nothing was saved. Cleared once the reply is saved.
      let savePartialReply:
        ((endedAs: ReplyEnd) => Promise<{ hasText: boolean } | undefined>) | null = null;

      // Create user message
      const userMessage = createUIMessage('user', content);
      // Kiro takes no files in this version
      const sentFiles = !isKiro && files ? files : [];
      for (const file of sentFiles) {
        const size = file.bytes ? base64Size(file.bytes) : (file.size ?? 0);
        userMessage.parts.push({
          type: 'file',
          filename: file.name,
          mediaType: getMediaTypeFromFormat(file.format),
          size,
          ...(file.bytes ? { data: file.bytes } : { kept: false }),
        });
      }

      // A stopped run of this chat may still write its reply so far, and a Kiro run its Kiro
      // record: wait for it before this run reads the record or takes a sequence. Taken before
      // `start`, so it does not wait for this run.
      const previousRun = replyStore.whenFinished(currentConversationId);
      // The chat shows the new message at once; the reply writes only to its own chat's entry
      const run = replyStore.start(currentConversationId, [...baseMessages, userMessage]);

      // Send (and record) the thinking effort only when the user chose one the model offers.
      // Max is a Kiro level; other providers get XHigh for it.
      const wantedEffort = isKiro ? thinkingEffort : withoutMax(thinkingEffort);
      const offeredEfforts = thinkingEffortOptions(provider, modelId, selectedModel.kiro).map(
        (option) => option.value
      );
      const effort =
        wantedEffort !== 'default' &&
        supportsThinkingEffort(provider, modelId, selectedModel.supportsThinking) &&
        offeredEfforts.includes(wantedEffort)
          ? wantedEffort
          : undefined;
      // Kiro takes no max tokens
      const parameters = {
        ...(!isKiro && { maxTokens }),
        ...(effort && { thinkingEffort: effort }),
      };

      try {
        await previousRun;
        // Stopped during the wait: end as a stop, before anything reads Kiro or starts it
        if (run.signal.aborted) {
          run.end('stopped');
          run.finish();
          return;
        }
        // Kiro: read what the session has seen, and the chat's earlier messages, from the database
        // now: the chat may be new, or a fork (D12).
        if (isKiro) {
          // Add the turns that Kiro made in the terminal first (a running sync, or one exact check
          // of Kiro's time): the history and the turn count below then include them (K7, K11)
          let sync = false;
          await prepareKiroSend(
            currentConversationId,
            () => {
              sync = true;
              run.update({ streamStatus: 'Adding the new Kiro turns…' });
            },
            // A slow check (it can start Kiro CLI) says so in words
            () => run.update({ streamStatus: 'Checking the Kiro session…' })
          );
          const [stored, storedMessages] = await Promise.all([
            getConversation(currentConversationId),
            getMessages(currentConversationId),
          ]);
          // The sync added turns to the database: the chat shows them before the new message,
          // with the files of earlier messages
          if (sync) {
            // A failed read only shows those files as not kept
            const storedFiles = await conversationService
              .getAttachments(currentConversationId)
              .catch(() => undefined);
            run.setMessages(() => [...toUIMessages(storedMessages, storedFiles), userMessage]);
          }
          storedKiro = stored?.kiro;
          const history: KiroHistoryMessage[] = toUIMessages(storedMessages)
            .filter((m): m is UIMessage & { role: 'user' | 'assistant' } => m.role !== 'system')
            .map((m) => ({ role: m.role, content: getTextContent(m) }))
            .filter((m) => m.content.trim().length > 0);
          const seenMessages = stored?.kiro?.seenMessages ?? 0;
          // The same session gets only the user's new picks; a new one also the stored values (K9)
          const sessionOptions = sessionOptionsToSend({
            stored: stored?.kiro?.options,
            pending: pendingSessionOptions(currentConversationId, stored),
            newSession: !stored?.kiro?.sessionId || kiroSessionIsStale({ history, seenMessages }),
            processWide: processWideOptionIds(
              kiroService.getSessionOptions(stored?.kiro?.sessionId)
            ),
          });
          kiroRequest = {
            ...(stored?.kiro?.sessionId && { sessionId: stored.kiro.sessionId }),
            seenMessages,
            history,
            prompt: content,
            model: modelId,
            ...(effort && { thinkingEffort: effort }),
            ...(sessionOptions && { sessionOptions }),
          };
        }
      } catch (err) {
        // The chat's Kiro record could not be read: the run ends before the request
        console.error('Chat error:', err);
        // A stopped run has already ended: no toast for it
        const wasActive = run.isActive();
        run.end('failed', (err as Error).message || 'Failed to send message');
        run.finish();
        if (wasActive) void notifyReply(currentConversationId, 'failed');
        return;
      }
      // Stopped during the Kiro check: store and send nothing
      if (run.signal.aborted) {
        run.end('stopped');
        run.finish();
        return;
      }

      // Every path below ends the run: done, failed, or stopped
      try {
        run.update({ status: 'streaming', streamStatus: null });

        // Persist user message to DB, with the bytes of its files (D-C)
        const savedUser = await addMessage(
          {
            conversationId: currentConversationId,
            role: 'user',
            content,
            createdAt: new Date(),
            provider,
            modelId,
            modelName,
            parameters,
            // The service adds a `file` part for each file
            parts: content ? [{ type: 'text', text: content }] : [],
            partsVersion: 1,
          },
          sentFiles.length > 0 ? sentFiles.map(toNewAttachment) : undefined
        );
        // The shown message gets the stored id: a resend or a fork finds its row by this id.
        // Through the store: a send right after a stop has its own entry with this message.
        if (savedUser) {
          replyStore.editMessages(currentConversationId, (prev) =>
            prev.map((m) => (m.id === userMessage.id ? { ...m, id: savedUser.id } : m))
          );
        } else {
          // Another tab deleted the chat: it stores nothing, so the request does not go (#220)
          run.end('failed', CHAT_DELETED_ERROR);
          return;
        }

        // The history with the files that fit in the request (D-E); Kiro gets no files
        const outgoing = kiroRequest
          ? undefined
          : buildChatMessages(
              [...baseMessages, userMessage],
              selectedModel.accepts ?? fileAccepts(provider)
            );

        // Create streaming assistant message
        const assistantMessage: UIMessage = {
          id: `msg-${Date.now()}-assistant`,
          role: 'assistant',
          parts: [],
          createdAt: new Date(),
          model: { provider, id: modelId, name: modelName },
          ...(outgoing?.filesNotResent && { filesNotResent: outgoing.filesNotResent }),
        };

        // Route to appropriate endpoint based on provider
        let endpoint: string;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        let requestBody: Record<string, unknown>;

        if (kiroRequest) {
          // Kiro: no files, web search, MCP tools, max tokens, or tool steps
          endpoint = '/api/kiro/chat';
          requestBody = { ...kiroRequest };
        } else {
          const prefs = loadPreferences();
          // Read at send time: a change applies to the next message (and Regenerate) in every chat
          const instructions = prefs.instructions.trim();
          const chatMessages = outgoing?.chatMessages ?? [];
          requestBody = {
            model: modelId,
            messages: instructions
              ? [{ role: 'system', content: instructions }, ...chatMessages]
              : chatMessages,
            max_tokens: maxTokens,
            maxToolSteps,
            enableWebSearch: useTools && enableWebSearch,
            ...(effort && { thinkingEffort: effort }),
          };

          if (useTools && enableAskUser && prefs.askUserEnabled) {
            requestBody.enableAskUser = true;
            requestBody.askUserTimeoutMinutes = prefs.askUserTimeoutMinutes;
          }

          // Add web search API keys and the provider order if web search is enabled
          if (useTools && enableWebSearch) {
            Object.assign(headers, buildWebSearchHeaders(prefs));
          }

          // Add the MCP servers that are enabled and complete (never one that is half typed)
          const enabledMCPServers = useTools ? checkableServers(prefs.mcpServers) : [];
          if (enabledMCPServers.length > 0) {
            requestBody.mcpServers = enabledMCPServers;
          }

          // Build provider-specific request. A provider with a key needs its key.
          const keyField = PROVIDER_API_KEY_FIELDS[provider];
          const apiKey = keyField ? prefs[keyField]?.trim() : undefined;
          if (keyField && !apiKey) {
            throw new Error(
              `${PROVIDER_NAMES[provider]} API key is required. Please configure it in preferences.`
            );
          }
          if (apiKey) {
            headers[provider === 'bedrock-mantle' ? 'X-Mantle-Api-Key' : 'X-Api-Key'] = apiKey;
          }
          if (provider === 'bedrock-mantle') {
            endpoint = '/api/mantle/chat';
            headers['X-Mantle-Region'] = prefs.bedrockMantleRegion || DEFAULT_MANTLE_REGION;
          } else if (provider === 'groq' || provider === 'cerebras') {
            // The provider in the query too: the server's provider gate reads it (SEC-25)
            endpoint = `/api/aisdk/chat?provider=${provider}`;
            // Add provider to request body for AI SDK proxy
            requestBody.provider = provider;
          } else if (provider === 'anthropic') {
            endpoint = '/api/anthropic/chat';
          } else if (provider === 'openrouter') {
            endpoint = '/api/openrouter/chat';
          } else if (provider === 'lmstudio') {
            endpoint = '/api/lmstudio-aisdk/chat';
            // No API key needed for local LM Studio
          } else if (provider === 'splash') {
            endpoint = '/api/splash-aisdk/chat';
            // The key is optional: only a Splash started with --api-key needs it
            const splashKey = prefs.splashApiKey?.trim();
            if (splashKey) headers['X-Api-Key'] = splashKey;
          } else if (provider === 'ollama') {
            endpoint = '/api/ollama-aisdk/chat';
            // No API key needed for local Ollama
          } else {
            // Default to Bedrock
            endpoint = '/api/bedrock-aisdk/chat';
          }
        }

        // The model thinks before its first chunk arrives, so thinking time counts from here
        const requestStart = Date.now();
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
          signal: run.signal,
        });

        if (!response.ok) {
          const responseText = await response.text();
          throw new Error(
            extractErrorMessage(responseText) || `HTTP error! status: ${response.status}`
          );
        }

        // Read the stream
        const reader = response.body?.getReader();
        if (!reader) throw new Error('Response body is not readable');

        const decoder = new TextDecoder();
        let fullContent = '';
        let fullReasoning = '';
        let usageData: MessageUsage | undefined;
        const startTime = Date.now();
        // Thinking time: each gap that ends with a reasoning chunk counts as thinking, also the
        // wait for the first chunk when that chunk is reasoning
        let reasoningMs = 0;
        let lastEventAt = requestStart;

        // Track pending tool calls
        const toolCalls = new Map<string, StreamToolCall>();
        // Kiro's open questions: requestId → the tool call that shows it
        const openQuestions = new Map<string, string>();
        // The reply in stream order, with the full tool outputs (D0-1). It is saved with the
        // reply, and the next request sends it (buildChatMessages).
        const replyParts: StoredPart[] = [];
        assistantMessage.storedParts = replyParts;
        // A tool call is one part; a later event for the same call updates it
        const addToolCallPart = (toolCallId: string, toolName: string, input: unknown) => {
          const known = replyParts.find(
            (p) => p.type === 'tool-call' && p.toolCallId === toolCallId
          );
          if (known?.type === 'tool-call') Object.assign(known, { toolName, input });
          else replyParts.push({ type: 'tool-call', toolCallId, toolName, input });
        };

        // Helper to build parts array with reasoning, tool calls, and content
        const buildParts = (): MessagePart[] => {
          const parts: MessagePart[] = [];
          if (fullReasoning) {
            parts.push({ type: 'reasoning', reasoning: fullReasoning } as MessagePart);
          }
          // Add tool calls
          for (const [id, tc] of toolCalls) {
            parts.push({
              type: 'tool-call',
              toolCallId: id,
              toolName: tc.toolName,
              args: tc.args,
              result: tc.result,
              status: tc.status,
              ...(tc.approvals && { approvals: tc.approvals }),
              ...(tc.askUser && { askUser: tc.askUser }),
            } as MessagePart);
          }
          if (fullContent) {
            parts.push({ type: 'text', text: fullContent });
          }
          return parts;
        };

        // Push the assistant message's current parts into state (replaces the streaming one)
        const flushAssistantMessage = (change?: (parts: MessagePart[]) => MessagePart[]) => {
          assistantMessage.parts = change ? change(buildParts()) : buildParts();
          run.setMessages((prev) => {
            const newMessages = [...prev];
            const lastIdx = newMessages.length - 1;
            if (lastIdx >= 0 && newMessages[lastIdx].role === 'assistant') {
              newMessages[lastIdx] = { ...assistantMessage };
            } else {
              newMessages.push({ ...assistantMessage });
            }
            return newMessages;
          });
        };

        // Coalesce per-chunk updates to at most one state update per animation frame.
        // Streamdown re-parses the whole reply on every render, so one render per chunk
        // (hundreds per reply) is the hot path. Callers still call this on every event;
        // the final flush on done/error/abort guarantees the last chunk is shown.
        let rafId: number | null = null;
        const showAssistantMessage = () => {
          if (rafId !== null) return;
          rafId = requestAnimationFrame(() => {
            rafId = null;
            flushAssistantMessage();
          });
        };
        const flushNow = () => {
          // Only a pending frame needs flushing; this also keeps an error that arrives before
          // any content from adding an empty assistant message
          if (rafId === null) return;
          cancelAnimationFrame(rafId);
          rafId = null;
          flushAssistantMessage();
        };
        // Stop or an error: no question stays open, also when no frame is pending. A tool that
        // still runs shows as failed now, before the save: a save that fails keeps no spinner.
        flushOnAbort = () => {
          let toolEnded = false;
          for (const [id, tc] of toolCalls) {
            if (tc.status !== 'pending') continue;
            const stored = toStoredToolCall({ type: 'tool-call', toolCallId: id, ...tc });
            toolCalls.set(id, { ...tc, status: 'error', result: stored.result });
            toolEnded = true;
          }
          if (openQuestions.size === 0 && !toolEnded) return flushNow();
          if (rafId !== null) cancelAnimationFrame(rafId);
          rafId = null;
          flushAssistantMessage(withQuestionsEnded);
        };
        // After a stop or a failure, with the reply's parts flushed: save what arrived, so that it
        // stays after a reload and the next request has it (#134). A tool that still ran is stored
        // and shown as failed. No usage: the provider sends it only at the end.
        savePartialReply = async (endedAs) => {
          const parts = assistantMessage.parts;
          const partialToolCalls = parts
            .filter((p): p is ToolCallPart => p.type === 'tool-call')
            .map(toStoredToolCall);
          if (!fullContent && !fullReasoning && partialToolCalls.length === 0) return undefined;
          // A chat that was deleted while the reply ran gets no message
          if (!(await getConversation(currentConversationId))) return undefined;
          const ended = new Map(partialToolCalls.map((tc) => [tc.toolCallId, tc]));
          const shownParts = parts.map((p) =>
            p.type === 'tool-call' && p.status === 'pending'
              ? {
                  ...p,
                  status: ended.get(p.toolCallId)?.status ?? 'error',
                  result: ended.get(p.toolCallId)?.result,
                }
              : p
          );
          const partialReasoningMs = fullReasoning && reasoningMs > 0 ? reasoningMs : undefined;
          endOpenToolCalls(replyParts);
          const saved = await addMessage({
            conversationId: currentConversationId,
            role: 'assistant',
            content: storedReplyContent(fullContent, fullReasoning),
            createdAt: new Date(),
            provider,
            modelId,
            modelName,
            parameters,
            ...(partialToolCalls.length > 0 && { toolCalls: partialToolCalls }),
            parts: replyParts,
            partsVersion: 1,
            ...(partialReasoningMs && { reasoningMs: partialReasoningMs }),
            ...(assistantMessage.filesNotResent && {
              filesNotResent: assistantMessage.filesNotResent,
            }),
            endedAs,
          });
          if (!saved) return undefined;
          // The shown reply as stored: its id (so a rating finds the row) and its mark. Through
          // the store, not the run: a send right after a stop has its own entry with this reply.
          const shown: UIMessage = {
            ...assistantMessage,
            id: saved.id,
            parts: shownParts,
            ...(partialReasoningMs && { reasoningMs: partialReasoningMs }),
            endedAs,
          };
          replyStore.editMessages(currentConversationId, (prev) =>
            prev.map((m) => (m.id === assistantMessage.id ? shown : m))
          );
          return { hasText: fullContent.trim().length > 0 };
        };

        // Every chat route sends SSE: data: {"content": "..."} or data: {"metadata": {...}}
        const sseLines = createSseLineReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          for (const parsed of sseLines.push(decoder.decode(value, { stream: true }))) {
            const now = Date.now();
            if (parsed.reasoning) reasoningMs += now - lastEventAt;
            lastEventAt = now;

            // Kiro: the session of this reply. A new session has seen none of the chat.
            if (kiroRequest && isKiroSessionEvent(parsed.session)) {
              // A new session has no turns. A known one keeps its turn count, and its time
              // of the last sync, so a later open adds only the turns made elsewhere (K7). A
              // known one counts its turns on only when the next event shows that the chat
              // holds every turn: else the reply stores no count and the next open counts
              // again, so no sync imports a turn twice or out of order (K11).
              const known = !parsed.session.created && storedKiro?.sessionId === parsed.session.id;
              kiroSession = {
                sessionId: parsed.session.id,
                seenMessages: parsed.session.created ? 0 : kiroRequest.seenMessages,
                ...(parsed.session.created && { turns: 0 }),
                ...(known && storedKiro?.updatedAt && { updatedAt: storedKiro.updatedAt }),
                // The next sessionOptions event gives the session's values
                ...(storedKiro?.options && { options: storedKiro.options }),
              };
              // The database keeps the stored count until the reply ends: when Kiro refuses
              // the message (another program holds the session), the next open still adds
              // the terminal turns from it, in Kiro's order (K11)
              await setKiroSession(currentConversationId, {
                ...kiroSession,
                ...(known && storedKiro?.turns !== undefined && { turns: storedKiro.turns }),
              });
              // The server sends it right before Kiro gets the message: "Starting Kiro…" is over
              run.update({ streamStatus: null });
            }
            // Kiro: the session's agent and options, after the session event and on each change.
            // The service keeps the lists for the controls; the chat's record keeps the values.
            if (kiroRequest && kiroSession && parsed.sessionOptions !== undefined) {
              kiroOptionEvents += 1;
              await saveSessionOptionsEvent(
                parsed.sessionOptions,
                currentConversationId,
                kiroSession.sessionId
              );
            }
            // Kiro: its time of the session before this message. The same time as the chat's
            // last sync: the chat holds every turn, so it counts on (K11). A new object, not the
            // record: the React Compiler lint counts a passed record as changed.
            if (
              kiroSession &&
              kiroSession.turns === undefined &&
              storedKiro?.sessionId === kiroSession.sessionId &&
              isKiroChatInSync(
                { turns: storedKiro.turns, updatedAt: storedKiro.updatedAt },
                parseKiroSessionStamp(parsed.sessionUpdatedBefore)
              )
            ) {
              kiroSession = { ...kiroSession, turns: storedKiro.turns };
            }
            // Kiro: an event of the turn shows that Kiro took the message (K11)
            if (kiroSession && !kiroStarted) {
              kiroStarted = isKiroTurnEvent(parsed) || kiroOptionEvents > 1;
            }
            // Kiro: its time of the session after this turn (K11)
            if (kiroRequest) {
              kiroUpdatedAt = parseKiroSessionStamp(parsed.sessionUpdatedAt) ?? kiroUpdatedAt;
            }
            // Kiro: its short title replaces the automatic one
            if (kiroRequest && typeof parsed.title === 'string' && parsed.title.trim()) {
              await setTitleFromKiro(currentConversationId, parsed.title).catch((err: unknown) =>
                console.error('Failed to save the Kiro title:', err)
              );
            }
            // Progress before the first output; the first output clears it
            if (typeof parsed.status === 'string') {
              run.update({ streamStatus: parsed.status || null });
            } else if (
              parsed.content ||
              parsed.reasoning ||
              parsed.toolCall ||
              parsed.toolResult ||
              parsed.permission ||
              parsed.askUser
            ) {
              run.update({ streamStatus: null });
            }

            // Handle explicit error payloads in stream
            if (parsed.error) {
              const streamError = extractErrorMessage(parsed.error) || extractErrorMessage(parsed);
              throw new Error(streamError || 'Stream error');
            }

            // Handle reasoning content (e.g., MiniMax models)
            if (parsed.reasoning) {
              fullReasoning += parsed.reasoning as string;
              appendStreamText(replyParts, 'reasoning', parsed.reasoning as string);
              showAssistantMessage();
            }

            // Handle tool call
            if (parsed.toolCall) {
              const toolCall = parsed.toolCall as {
                id: string;
                name: string;
                args: Record<string, unknown>;
              };
              const { id, name, args } = toolCall;
              addToolCallPart(id, name, args);
              // A question can come before its tool call: keep it
              const { approvals: asked, askUser } = toolCalls.get(id) ?? {};
              toolCalls.set(id, {
                toolName: name,
                args,
                status: 'pending',
                ...(asked && { approvals: asked }),
                ...(askUser && { askUser }),
              });
              showAssistantMessage();
            }

            // Kiro: a question about a tool call, and its end
            const question = kiroRequest
              ? parseKiroPermissionQuestion(parsed.permission)
              : undefined;
            if (question) {
              const id = questionTarget(question, [...toolCalls.keys()]);
              const entry = toolCalls.get(id) ?? questionToolCall(question);
              toolCalls.set(id, {
                ...entry,
                approvals: [...(entry.approvals ?? []), openApproval(question)],
              });
              openQuestions.set(question.requestId, id);
              showAssistantMessage();
              // The sidebar says "Waiting for your answer"; off screen, a toast says it too
              run.update({ waiting: true });
              void notifyReply(currentConversationId, 'waiting');
            }
            const answer = kiroRequest
              ? parseKiroPermissionResult(parsed.permissionResult)
              : undefined;
            const answered = answer ? openQuestions.get(answer.requestId) : undefined;
            const entry = answered ? toolCalls.get(answered) : undefined;
            if (answer && answered && entry) {
              openQuestions.delete(answer.requestId);
              toolCalls.set(answered, {
                ...entry,
                approvals: entry.approvals?.map((a) =>
                  a.requestId === answer.requestId && a.state === 'open'
                    ? endApproval(a, answer)
                    : a
                ),
              });
              showAssistantMessage();
              run.update({ waiting: openQuestions.size > 0 });
            }

            // The model asks the user (ask_user); the tool result ends the question
            const askUser = kiroRequest ? undefined : parseAskUserRequest(parsed.askUser);
            if (askUser) {
              const entry = toolCalls.get(askUser.toolCallId) ?? {
                toolName: ASK_USER_TOOL,
                args: {},
                status: 'pending' as const,
              };
              toolCalls.set(askUser.toolCallId, { ...entry, askUser });
              showAssistantMessage();
              run.update({ waiting: true });
              void notifyReply(currentConversationId, 'waiting');
            }

            // Handle tool result
            if (parsed.toolResult) {
              const toolResult = parsed.toolResult as {
                id: string;
                result?: unknown;
                /** Set when the tool failed: see server/tool-loop.ts toolErrorEvent */
                error?: string;
              };
              const { id, result, error } = toolResult;
              const existing = toolCalls.get(id);
              if (existing && !error && isWebSearchTool(existing.toolName)) {
                notifyWebSearch(result);
              }
              if (
                existing &&
                !replyParts.some((p) => p.type === 'tool-result' && p.toolCallId === id)
              ) {
                addToolCallPart(id, existing.toolName, existing.args);
                replyParts.push({
                  type: 'tool-result',
                  toolCallId: id,
                  toolName: existing.toolName,
                  ...capToolOutput(error ?? result),
                  ...(error && { isError: true }),
                });
              }
              if (existing) {
                const { askUser: answered, ...rest } = existing;
                toolCalls.set(
                  id,
                  error
                    ? { ...rest, result: error, status: 'error' }
                    : { ...rest, result, status: 'complete' }
                );
                showAssistantMessage();
                // Another ask_user of the same step can still wait for its answer
                if (answered)
                  run.update({ waiting: [...toolCalls.values()].some((t) => t.askUser) });
              }
            }

            // Handle regular content
            if (parsed.content) {
              fullContent += parsed.content as string;
              appendStreamText(replyParts, 'text', parsed.content as string);
              showAssistantMessage();
            } else if (parsed.metadata) {
              const metadata = parsed.metadata as { usage?: unknown; latencyMs?: unknown };
              const usage =
                metadata.usage && typeof metadata.usage === 'object'
                  ? parseMessageUsage({ ...metadata.usage, latencyMs: metadata.latencyMs })
                  : undefined;
              // Mantle sends no latency: measure it here
              if (usage) usageData = { latencyMs: Date.now() - startTime, ...usage };
            }
          }
        }

        // A question that is still open was not answered
        for (const id of new Set(openQuestions.values())) {
          const entry = toolCalls.get(id);
          if (entry) toolCalls.set(id, withQuestionEnded(entry));
          showAssistantMessage();
        }
        openQuestions.clear();
        // Flush the last pending frame so the final chunk always shows
        flushNow();

        // A tool without a result when the reply ends failed; keep the thinking time
        const storedToolCalls = buildParts()
          .filter((p): p is ToolCallPart => p.type === 'tool-call')
          .map(toStoredToolCall);
        for (const tc of storedToolCalls) {
          const existing = toolCalls.get(tc.toolCallId);
          if (existing?.status === 'pending') {
            toolCalls.set(tc.toolCallId, { ...existing, status: 'error', result: tc.result });
          }
        }
        if (fullReasoning && reasoningMs > 0) assistantMessage.reasoningMs = reasoningMs;
        flushAssistantMessage();

        // Show the reply's usage; the context meter and the cost are read from the messages
        if (usageData) {
          const usage = usageData;
          assistantMessage.usage = usage;
          run.setMessages((prev) =>
            prev.map((m) => (m.id === assistantMessage.id ? { ...m, usage } : m))
          );
        }

        // Persist assistant message to DB - include reasoning in <think> tags
        endOpenToolCalls(replyParts);
        const saved = await addMessage({
          conversationId: currentConversationId,
          role: 'assistant',
          content: storedReplyContent(fullContent, fullReasoning),
          createdAt: new Date(),
          provider,
          modelId,
          modelName,
          parameters,
          usage: usageData,
          ...(storedToolCalls.length > 0 && { toolCalls: storedToolCalls }),
          parts: replyParts,
          partsVersion: 1,
          ...(assistantMessage.reasoningMs && { reasoningMs: assistantMessage.reasoningMs }),
          ...(assistantMessage.filesNotResent && {
            filesNotResent: assistantMessage.filesNotResent,
          }),
        });
        // Saved: a later failure (a Kiro record write) does not save it again as a partial reply
        savePartialReply = null;
        // The chat was deleted while the reply ran: nothing to show or to tell
        if (!saved) {
          run.end('done');
          return;
        }
        // Give the shown message the stored id, so feedback on it finds the DB row. The user
        // message's files that the database could not keep say so now, as after a reload.
        // Through the store, not the run: a send right after a stop has its own entry with this
        // reply (#181).
        replyStore.editMessages(currentConversationId, (prev) =>
          withFilesNotKept(
            prev.map((m) => (m.id === assistantMessage.id ? { ...m, id: saved.id } : m)),
            savedUser?.id ?? userMessage.id,
            savedUser?.attachments?.map((a) => a.kept) ?? []
          )
        );

        // Kiro has seen the chat, the new message, and its reply. The next history leaves out
        // a reply with no text (tools or thinking only), so count it only when it has text.
        if (kiroRequest && kiroSession) {
          await setKiroSession(currentConversationId, {
            ...kiroSession,
            seenMessages: kiroRequest.history.length + 1 + (fullContent.trim() ? 1 : 0),
            ...nextTurns(kiroSession),
            // The next open then runs no replay for this reply (D25)
            ...(kiroSession.turns !== undefined && kiroUpdatedAt && { updatedAt: kiroUpdatedAt }),
          });
        }

        // A stop during the save comes too late: the reply is stored in full, so it ends as
        // done (#181). A run that a newer run replaced does not end, and gets no toast.
        if (run.end('done')) void notifyReply(currentConversationId, 'done');
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          console.log('Generation stopped by user');
          // Keep the text received before the abort (the store keeps it until finish)
          flushOnAbort?.();
          run.end('stopped');
          // Save the reply so far, before `finish`: a delete or a new send waits for it
          const partial = await savePartial(savePartialReply, 'stopped');
          // The server sends the session event right before Kiro gets the message, so with it
          // Kiro got the new message, and the reply so far is in its session. Count that reply as
          // a normal one: only when it has text, as the next history leaves out one without.
          // Without the session event, Kiro never got the message and the record stays as it was.
          if (kiroRequest && kiroSession) {
            await setKiroSession(currentConversationId, {
              ...kiroSession,
              seenMessages: kiroRequest.history.length + 1 + (partial?.hasText ? 1 : 0),
              ...nextTurns(kiroSession),
            }).catch((saveErr: unknown) =>
              console.error('Failed to save the Kiro session:', saveErr)
            );
          }
          return;
        }

        console.error('Chat error:', err);
        // Keep whatever streamed before the error, and save it when it has something (#134). A
        // failure with nothing in it saves nothing: the chat shows the error and Retry.
        flushOnAbort?.();
        const partial = await savePartial(savePartialReply, 'failed');
        // Kiro took the message and then failed (it stopped, or the connection broke): Kiro may
        // have the turn, so the chat no longer knows its count, and the next open counts again
        // (K11). When Kiro refused the message, the record keeps the count of the session event.
        // A saved reply with text counts as seen, as after a stop.
        if (kiroRequest && kiroSession && kiroStarted) {
          await setKiroSession(currentConversationId, {
            ...kiroSession,
            seenMessages: kiroRequest.history.length + 1 + (partial?.hasText ? 1 : 0),
            turns: undefined,
          }).catch((saveErr: unknown) =>
            console.error('Failed to save the Kiro session:', saveErr)
          );
        }
        if (run.isActive()) {
          run.end('failed', (err as Error).message || 'Failed to send message');
          void notifyReply(currentConversationId, 'failed');
        }
      } finally {
        // After the last database write: a stop or a delete waits for it
        run.finish();
      }
    },
    [
      selectedModel,
      status,
      activeConversationId,
      shownMessages,
      maxTokens,
      maxToolSteps,
      thinkingEffort,
      enableWebSearch,
      enableAskUser,
      createConversation,
      addMessage,
      getConversation,
      getMessages,
      setKiroSession,
      setTitleFromKiro,
      onConversationChange,
    ]
  );

  // Set while a resend or a fork waits for the stopped run of its chat (#221)
  const waitingForStoppedRun = useRef(false);

  /**
   * Sends the user message at `userIndex` again with `content` and the message's files, after it
   * deletes that message and everything after it. sendMessage adds the user message again, so the
   * chat holds it once and sends it once. A send that cannot run (a file that the model cannot
   * read) is refused before the delete, so it never loses the turn.
   */
  const resendFrom = useCallback(
    async (userIndex: number, content: string, action: string) => {
      if (isRunningStatus(status) || !selectedModel || !activeConversationId) return;
      const message = shownMessages[userIndex];
      if (message?.role !== 'user') return;
      // The same files go again (D-G)
      const files = filesOf(message);
      const blocked = resendBlockReason(selectedModel, content, message, action);
      if (blocked) {
        toast.error(blocked);
        return;
      }
      // One resend or fork waits at a time: a second click during the wait does nothing (#221)
      if (waitingForStoppedRun.current) return;
      waitingForStoppedRun.current = true;
      let history: UIMessage[];
      try {
        // A stopped run can still save its reply so far. Wait for it, so that the delete removes it.
        await replyStore.whenFinished(activeConversationId);
        // The wait can give a shown message its stored id: read the messages before it again
        history = (replyStore.get(activeConversationId)?.messages ?? shownMessages).slice(
          0,
          userIndex
        );
        // Keep the stored rows of `history` only. The shown position is not the stored sequence:
        // an imported Kiro chat starts at 0, and a stopped send can show a message that is not stored.
        const rows = await getMessages(activeConversationId);
        const firstDeleted = rows[storedCount(rows, history)];
        if (firstDeleted) {
          await deleteMessagesFromSequence(activeConversationId, firstDeleted.sequence);
        }
      } catch (err) {
        // The callers do not wait for the promise: show the failure in the chat (as forkAndSend)
        console.error('Resend failed:', err);
        replyStore.fail(
          activeConversationId,
          replyStore.get(activeConversationId)?.messages ?? shownMessages,
          (err as Error).message || 'Failed to send message'
        );
        return;
      } finally {
        waitingForStoppedRun.current = false;
      }
      replyStore.dismiss(activeConversationId);
      // The user opened another chat during the wait: the resend runs in the background
      const onScreen = latestConversationId.current === activeConversationId;
      if (onScreen) setMessages(history);
      await sendMessage(content, files, {
        conversationId: activeConversationId,
        history,
        onScreen,
      });
    },
    [
      status,
      selectedModel,
      shownMessages,
      activeConversationId,
      getMessages,
      deleteMessagesFromSequence,
      sendMessage,
    ]
  );

  // Regenerate a reply: send the user message before it again
  const regenerate = useCallback(
    async (assistantMessageIndex: number) => {
      let userIndex = -1;
      for (let i = assistantMessageIndex - 1; i >= 0; i--) {
        if (shownMessages[i].role === 'user') {
          userIndex = i;
          break;
        }
      }
      if (userIndex === -1) {
        console.error('Could not find user message to regenerate from');
        return;
      }
      await resendFrom(
        userIndex,
        getTextContent(shownMessages[userIndex]),
        'regenerate this reply'
      );
    },
    [shownMessages, resendFrom]
  );

  // Resend the last user message after a failed reply, with its files (D-G)
  const retryLast = useCallback(async () => {
    let lastUserIndex = -1;
    shownMessages.forEach((m, i) => {
      if (m.role === 'user') lastUserIndex = i;
    });
    if (lastUserIndex === -1) return;
    await resendFrom(
      lastUserIndex,
      getTextContent(shownMessages[lastUserIndex]),
      'send this message again'
    );
  }, [shownMessages, resendFrom]);

  // Edit a user message: its new text goes with its files, and the replies after it are deleted
  const editAndResend = useCallback(
    async (messageIndex: number, content: string) => {
      // Kiro keeps its own history, so a Kiro chat cannot change an earlier turn (D12)
      if (shownMessages.some((m) => m.model?.provider === 'kiro')) return;
      await resendFrom(messageIndex, content, 'send this message');
    },
    [shownMessages, resendFrom]
  );

  // Copy the conversation up to and including messageIndex into a new
  // conversation, switch to it, and send content there
  const forkAndSend = useCallback(
    async (messageIndex: number, content: string) => {
      if (!activeConversationId || !selectedModel || isRunningStatus(status)) return;
      // One resend or fork waits at a time (see resendFrom)
      if (waitingForStoppedRun.current) return;
      waitingForStoppedRun.current = true;

      try {
        let shown: UIMessage[];
        let forked: Awaited<ReturnType<typeof forkConversation>>;
        try {
          // A stopped run can still save its reply so far: wait, then read the shown ids again
          await replyStore.whenFinished(activeConversationId);
          shown = (replyStore.get(activeConversationId)?.messages ?? shownMessages).slice(
            0,
            messageIndex + 1
          );
          // Copy only the stored rows that the chat shows up to this message (see resendFrom)
          const rows = await getMessages(activeConversationId);
          forked = await forkConversation(activeConversationId, storedCount(rows, shown));
        } finally {
          waitingForStoppedRun.current = false;
        }
        // The fork shows its own rows' ids: a resend in the fork finds its rows by id
        const history = shown.map((m) => {
          const id = forked.messageIds.get(m.id);
          return id ? { ...m, id } : m;
        });
        // The user opened another chat during the wait: the fork replies in the background
        const onScreen = latestConversationId.current === activeConversationId;
        if (onScreen) {
          setInternalConversationId(forked.id);
          onConversationChange?.(forked.id);
          setMessages(history);
        }
        await sendMessage(content, undefined, { conversationId: forked.id, history, onScreen });
      } catch (err) {
        console.error('Fork failed:', err);
        replyStore.fail(
          activeConversationId,
          replyStore.get(activeConversationId)?.messages ?? shownMessages,
          (err as Error).message || 'Failed to fork conversation'
        );
      }
    },
    [
      activeConversationId,
      selectedModel,
      status,
      shownMessages,
      getMessages,
      forkConversation,
      onConversationChange,
      sendMessage,
    ]
  );

  // Rate a message. The same rating again clears it. The UI updates first; the DB follows.
  // The newest call for each message, so that only its failure rolls back
  const ratingCalls = useRef({ count: 0, latest: new Map<string, number>() });
  const rateMessage = useCallback(
    async (messageId: string, feedback: MessageFeedback) => {
      const current = shownMessages.find((m) => m.id === messageId)?.feedback;
      const next = current === feedback ? null : feedback;
      // The last call for a message wins: an older call that fails changes nothing
      const call = ++ratingCalls.current.count;
      ratingCalls.current.latest.set(messageId, call);
      const isLatest = () => ratingCalls.current.latest.get(messageId) === call;
      // The chat of this call: the rollback goes there, also after a switch
      const conversationId = activeConversationId;
      const change = (prev: UIMessage[]) =>
        prev.map((m) => (m.id === messageId ? { ...m, feedback: next ?? undefined } : m));
      setMessages(change);
      // An ended reply that the chat still shows from the store
      if (conversationId) replyStore.editMessages(conversationId, change);
      try {
        await setMessageFeedback(messageId, next);
        toast.success(next ? 'Feedback saved' : 'Feedback removed');
      } catch (err) {
        console.error('Failed to save feedback:', err);
        toast.error('Could not save feedback');
        // A later call for this message has set its own value: keep it
        if (!isLatest()) return;
        // Undo the rating, unless something else changed it again
        const rollback = (prev: UIMessage[]) =>
          prev.map((m) =>
            m.id === messageId && m.feedback === (next ?? undefined)
              ? { ...m, feedback: current }
              : m
          );
        setMessages(rollback);
        if (conversationId) replyStore.editMessages(conversationId, rollback);
      } finally {
        if (isLatest()) ratingCalls.current.latest.delete(messageId);
      }
    },
    [shownMessages, activeConversationId, setMessageFeedback]
  );

  return {
    messages: shownMessages,
    status,
    error: reply?.error ?? null,
    wasInterrupted: reply?.wasInterrupted ?? false,
    streamStatus: reply?.streamStatus ?? null,
    sendMessage,
    regenerate,
    retryLast,
    forkAndSend,
    editAndResend,
    rateMessage,
    stopGeneration,
    clearMessages,
  };
}

/** The error of a send to a chat that another tab deleted (#220) */
const CHAT_DELETED_ERROR = 'This chat was deleted in another tab.';

/** A reply's stored content: its thinking in `<think>` tags, then its text */
function storedReplyContent(text: string, reasoning: string): string {
  return reasoning ? `<think>${reasoning}</think>\n${text}` : text;
}

/** Saves the reply so far, if the stream got that far. A failed save keeps it on screen only. */
async function savePartial(
  save: ((endedAs: ReplyEnd) => Promise<{ hasText: boolean } | undefined>) | null,
  endedAs: ReplyEnd
): Promise<{ hasText: boolean } | undefined> {
  if (!save) return undefined;
  try {
    return await save(endedAs);
  } catch (err) {
    console.error('Failed to save the reply so far:', err);
    return undefined;
  }
}

/** One more Kiro turn, when the chat knows how many turns its session has (K7) */
function nextTurns(session: KiroConversationSession): { turns?: number } {
  return session.turns === undefined ? {} : { turns: session.turns + 1 };
}

/**
 * The `sessionOptions` event of the Kiro route (K9): keeps its lists for the session's controls,
 * stores its values with the chat, and ends the chat's picks. A bad event changes nothing.
 */
async function saveSessionOptionsEvent(
  raw: unknown,
  conversationId: string,
  sessionId: string
): Promise<void> {
  const snapshot = parseSessionOptionsSnapshot(raw);
  if (!snapshot) return;
  kiroService.rememberSessionOptions(sessionId, snapshot);
  // A failed write must not end the reply: the session has the values, and the next event writes
  await conversationService
    .setKiroSessionOptions(conversationId, sessionId, snapshotValues(snapshot))
    .catch((error: unknown) => console.warn('Could not store the Kiro session options:', error));
  // The session shows what it took: the picks that it took are done, the others stay
  clearPendingSessionOptions(conversationId, snapshotValues(snapshot));
}

/** An event that only comes once Kiro works on the message (K11) */
function isKiroTurnEvent(parsed: Record<string, unknown>): boolean {
  return [
    'content',
    'reasoning',
    'toolCall',
    'toolResult',
    'permission',
    'permissionResult',
    'title',
    'sessionUpdatedAt',
    'metadata',
  ].some((key) => parsed[key] !== undefined);
}

/** The `session` event of the Kiro route */
function isKiroSessionEvent(value: unknown): value is { id: string; created: boolean } {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && v.id.length > 0 && typeof v.created === 'boolean';
}

/** The format that the chat sends with a file, from its name and media type; undefined when the app cannot send it */
function formatOf(p: FilePart): string | undefined {
  return classifyFile(p.filename || 'file', p.mediaType || '').format;
}

/** The file parts of a message */
function fileParts(message: UIMessage): FilePart[] {
  return message.parts.filter((p): p is FilePart => p.type === 'file');
}

/** A message's files, to send again (regenerate, retry) */
function filesOf(message: UIMessage): ChatFile[] {
  return fileParts(message).flatMap((p) => {
    const format = formatOf(p);
    // A file type that the app no longer sends (an SVG from before): not sent again
    if (!format) return [];
    return [
      {
        name: p.filename || 'file',
        format,
        ...(p.data ? { bytes: p.data } : { size: p.size ?? 0 }),
      },
    ];
  });
}

/**
 * Why a stored user message cannot be sent again with `model` (regenerate, retry), or null when
 * it can. The same rule as the composer: the files that `filesOf` keeps must be ones that the
 * model reads, and the message must have text or a file to send.
 */
function resendBlockReason(
  model: { provider: string; accepts?: FileAccepts },
  content: string,
  message: UIMessage,
  action: string
): string | null {
  const files = fileParts(message).filter((p) => formatOf(p) !== undefined);
  if (!content.trim() && files.length === 0) {
    return 'This message has no text and no file that the app can send.';
  }
  const accepts = model.accepts ?? fileAccepts(model.provider);
  const unreadable = files
    .filter(
      (p) => !acceptsKind(accepts, classifyFile(p.filename || 'file', p.mediaType || '').kind)
    )
    .map((p) => p.filename || 'file');
  if (unreadable.length > 0) {
    return `This model cannot read ${listNames(unreadable)}. Pick a different model to ${action}.`;
  }
  // A message stored before the file checks can break them; the server would refuse it
  const kept = files.filter((p) => p.data !== undefined);
  if (kept.some((p) => hasUnsafeNameCharacter(p.filename || 'file'))) {
    return `A file name in this message has a hidden or control character, so the app cannot ${action}. Send the message again with the file renamed.`;
  }
  const limit = messageLimitReason(
    kept.map((p) => ({
      kind: classifyFile(p.filename || 'file', p.mediaType || '').kind,
      size: base64Size(p.data ?? ''),
    }))
  );
  if (limit) {
    return `${limit} This message was sent before that limit, so the app cannot ${action}. Send the message again with fewer files.`;
  }
  return null;
}

/** A file of the chat input as the database stores it */
function toNewAttachment(file: ChatFile): NewAttachment {
  return {
    name: file.name,
    format: file.format,
    mediaType: getMediaTypeFromFormat(file.format),
    size: file.bytes ? base64Size(file.bytes) : (file.size ?? 0),
    ...(file.bytes && { data: base64ToBytes(file.bytes) }),
  };
}

/** How many stored rows (in sequence order) come up to the last stored message of `history` */
function storedCount(rows: Message[], history: UIMessage[]): number {
  const ids = new Set(history.map((m) => m.id));
  for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i].id)) return i + 1;
  return 0;
}

/**
 * Mark the files of message `id` whose bytes the database did not keep (`kept`, in the order of
 * the file parts)
 */
function withFilesNotKept(messages: UIMessage[], id: string, kept: boolean[]): UIMessage[] {
  if (!kept.includes(false)) return messages;
  return messages.map((message) => {
    if (message.id !== id) return message;
    let i = 0;
    return {
      ...message,
      parts: message.parts.map((p) =>
        p.type === 'file' && kept[i++] === false ? { ...p, kept: false } : p
      ),
    };
  });
}

/** The line that stands for a file that the request does not carry (D-E) */
const earlierFileLine = (name: string): string => `[Earlier file: ${quoteFileName(name)}]`;

/** The line for a file of the new message whose bytes the app did not keep */
const notKeptFileLine = (name: string): string => `[File not kept: ${quoteFileName(name)}]`;

const utf8 = new TextEncoder();
/** The bytes of a value in the request's JSON */
const jsonSize = (value: unknown): number => utf8.encode(JSON.stringify(value)).length;

type SentFile = { name: string; format: string; bytes: string };

/**
 * The messages of a request. The new message's files always go. Earlier files go again, newest
 * first, while the whole history (texts, file lines, and files) fits in `REQUEST_BUDGET`; the
 * older ones, and earlier files whose bytes were not kept, go as a line `[Earlier file: "name"]`
 * in their message's text (D-E). A file of the new message without bytes goes as
 * `[File not kept: "name"]` and is not an earlier file. With `accepts`, an earlier file that the
 * current model cannot read goes as the same line and counts as not sent again (D-B).
 */
export function buildChatMessages(
  messages: UIMessage[],
  accepts?: FileAccepts
): {
  chatMessages: Array<{
    role: UIMessage['role'];
    content: string;
    files: SentFile[];
    parts?: WirePart[];
  }>;
  filesNotResent: number;
} {
  // Messages with no text, no files, and no tool calls are left out, as before
  const sent = messages.filter(
    (m) =>
      getTextContent(m).trim().length > 0 ||
      fileParts(m).length > 0 ||
      m.storedParts?.some((p) => p.type === 'tool-call')
  );
  const last = sent.length - 1;
  // A reply with tool calls sends its text and tool steps in order (D0-4). Its content is then
  // the text of its parts, which the server checks.
  const wireParts = toWireParts(sent, { fullTurns: 2 });
  const textOf = (m: UIMessage, index: number): string => {
    const parts = wireParts[index];
    if (!parts) return getTextContent(m);
    return parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
  };
  const fileOf = (p: FilePart): SentFile => ({
    name: p.filename || 'file',
    format: formatOf(p) ?? '',
    bytes: p.data ?? '',
  });
  // An earlier file that the request can carry for this model. A file with a hidden or control
  // character in its name (a chat from before the name check) goes as a line: the server refuses it
  const readable = (p: FilePart): boolean => {
    const info = classifyFile(p.filename || 'file', p.mediaType || '');
    return (
      info.format !== undefined &&
      !hasUnsafeNameCharacter(p.filename || 'file') &&
      (!accepts || acceptsKind(accepts, info.kind))
    );
  };

  // First the parts that always go: every text and the new message's own files
  let room = REQUEST_BUDGET;
  sent.forEach((m, index) => {
    const parts = wireParts[index];
    room -= jsonSize({ role: m.role, content: textOf(m, index), files: [], parts });
  });
  const newFiles = last >= 0 ? fileParts(sent[last]).filter((p) => p.data !== undefined) : [];
  for (const p of newFiles) room -= jsonSize(fileOf(p)) + 1;

  // An earlier message keeps, newest first, the files that fit the limits of one message (D-H:
  // 20 images, 5 documents, 7.5 MB raw); a chat from before the limits can hold more
  const overLimit = new Set<FilePart>();
  sent.forEach((m, index) => {
    if (index === last) return;
    const kept: Array<{ kind: FileKind; size: number }> = [];
    for (const p of [...fileParts(m)].reverse()) {
      if (p.data === undefined || !readable(p)) continue;
      const kind = classifyFile(p.filename || 'file', p.mediaType || '').kind;
      const next = [...kept, { kind, size: base64Size(p.data) }];
      if (messageLimitReason(next)) overLimit.add(p);
      else kept.push(next[next.length - 1]);
    }
  });

  let full = false;
  let filesNotResent = 0;
  const chatMessages = sent
    .map((m, index) => ({ m, index }))
    .reverse()
    .map(({ m, index }) => {
      const files: SentFile[] = [];
      const lines: string[] = [];
      for (const p of fileParts(m)) {
        const name = p.filename || 'file';
        if (index === last) {
          if (p.data !== undefined) files.push(fileOf(p));
          else lines.push(notKeptFileLine(name));
          continue;
        }
        const cost = p.data === undefined ? 0 : jsonSize(fileOf(p)) + 1;
        if (!readable(p)) {
          // The current model cannot read it: a line, also before the budget is full
          const line = earlierFileLine(name);
          room -= utf8.encode(line).length + 2;
          lines.push(line);
          filesNotResent += 1;
        } else if (overLimit.has(p)) {
          // Over the limits of one message: a line, and the budget stays for the other files
          const line = earlierFileLine(name);
          room -= utf8.encode(line).length + 2;
          lines.push(line);
          filesNotResent += 1;
        } else if (p.data !== undefined && !full && cost <= room) {
          room -= cost;
          files.push(fileOf(p));
        } else {
          // Past the budget every older file goes as a line too, so the newest ones go as bytes
          if (p.data !== undefined) full = true;
          const line = earlierFileLine(name);
          room -= utf8.encode(line).length + 2;
          lines.push(line);
          filesNotResent += 1;
        }
      }
      const text = textOf(m, index);
      const parts = wireParts[index];
      return {
        role: m.role,
        content: lines.length > 0 ? `${text}\n\n${lines.join('\n')}` : text,
        files,
        ...(parts && { parts }),
      };
    })
    .reverse();
  return { chatMessages, filesNotResent };
}
