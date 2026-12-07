/**
 * AI SDK UIMessage types and adapter functions
 *
 * These types align with AI SDK's UIMessage format used by AI Elements components.
 * Adapter functions convert between our DB format and UIMessage format.
 */
import type {
  Message as DbMessage,
  MessageFeedback,
  MessageUsage,
  Provider,
  ReplyEnd,
  StoredAttachment,
} from '../db/types.ts';
import type { AskUserRequest } from '../utils/askUser.ts';
import { isRecord } from '../utils/isRecord.ts';
import { type ToolApproval, readStoredApprovals } from '../utils/kiroPermissions.ts';
import { getMediaTypeFromFormat } from '../utils/mediaTypes.ts';
import { type StoredPart, legacyParts, parseStoredParts } from '../utils/messageParts.ts';
import { type StoredToolCall, toStoredToolCall } from '../utils/toolResults.ts';

/**
 * Text part of a message
 */
interface TextPart {
  type: 'text';
  text: string;
}

/**
 * Reasoning/thinking part of a message (for models that support it)
 */
interface ReasoningPart {
  type: 'reasoning';
  reasoning: string;
}

/**
 * File attachment part
 */
export interface FilePart {
  type: 'file';
  filename?: string;
  mediaType?: string;
  url?: string;
  data?: string; // base64 encoded
  /** Size of the file in bytes, when known */
  size?: number;
  /** False when the app could not keep the bytes: the chat says "File not kept" (D-C) */
  kept?: boolean;
}

/**
 * Tool call part (for web search, etc.)
 */
export interface ToolCallPart {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: unknown;
  status: 'pending' | 'complete' | 'error';
  /** Kiro's questions about this tool call, in order (K6). Stored ones are never open. */
  approvals?: ToolApproval[];
  /** The open `ask_user` question set while the reply waits. Never stored. */
  askUser?: AskUserRequest;
}

/**
 * Union of all message part types
 */
export type MessagePart = TextPart | ReasoningPart | FilePart | ToolCallPart;

/**
 * UI Message format compatible with AI SDK and AI Elements
 */
export interface UIMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  parts: MessagePart[];
  createdAt?: Date;
  /** The user's thumbs up or thumbs down, when set */
  feedback?: MessageFeedback;
  /** The model that wrote an assistant message */
  model?: { provider: Provider; id: string; name?: string };
  /** Token usage of an assistant message, when the provider sent it */
  usage?: MessageUsage;
  /** About how long the model thought, for the work row */
  reasoningMs?: number;
  /** An assistant reply: how many earlier files went as a text line, not as bytes (D-E) */
  filesNotResent?: number;
  /** An assistant reply that the user stopped, or that failed after some output */
  endedAs?: ReplyEnd;
  /** An assistant reply's stored parts, with the full tool outputs: the next request sends them */
  storedParts?: StoredPart[];
}

/** A stored `endedAs` that the app knows */
function isReplyEnd(value: unknown): value is ReplyEnd {
  return value === 'stopped' || value === 'failed';
}

/**
 * Convert a database message to UIMessage format
 */
export function toUIMessage(
  dbMessage: DbMessage,
  files?: ReadonlyMap<string, StoredAttachment>
): UIMessage {
  // A reply shows its parts in stream order. A row without parts gets the order of before (D0-6).
  const storedParts =
    dbMessage.role === 'assistant'
      ? (parseStoredParts(dbMessage.parts) ?? legacyParts(dbMessage))
      : undefined;
  const parts: MessagePart[] = storedParts
    ? shownParts(storedParts, dbMessage.toolCalls)
    : dbMessage.content
      ? [{ type: 'text', text: dbMessage.content }]
      : [];

  // File attachments, with their stored bytes; a file without bytes is marked not kept
  for (const attachment of dbMessage.attachments ?? []) {
    const stored = attachment.kept ? files?.get(attachment.id) : undefined;
    parts.push({
      type: 'file',
      filename: attachment.name,
      mediaType: stored?.mediaType ?? getMediaTypeFromFormat(attachment.format),
      size: attachment.sizeBytes,
      ...(stored ? { data: bytesToBase64(stored.data) } : { kept: false }),
    });
  }

  return {
    id: dbMessage.id,
    role: dbMessage.role === 'system' ? 'system' : dbMessage.role,
    parts,
    createdAt: dbMessage.createdAt,
    ...(dbMessage.feedback ? { feedback: dbMessage.feedback } : {}),
    ...(dbMessage.role === 'assistant' && {
      model: { provider: dbMessage.provider, id: dbMessage.modelId, name: dbMessage.modelName },
    }),
    ...(dbMessage.usage ? { usage: dbMessage.usage } : {}),
    ...(dbMessage.reasoningMs ? { reasoningMs: dbMessage.reasoningMs } : {}),
    ...(dbMessage.filesNotResent ? { filesNotResent: dbMessage.filesNotResent } : {}),
    ...(dbMessage.role === 'assistant' && isReplyEnd(dbMessage.endedAs)
      ? { endedAs: dbMessage.endedAs }
      : {}),
    ...(storedParts && { storedParts }),
  };
}

/**
 * The parts that the chat shows for a reply's stored parts. A tool call and its result are one
 * row, with the compact result. Kiro's answers come from `toolCalls`; a stored tool call that the
 * parts do not have (a Kiro question with no tool call) shows at the end.
 */
function shownParts(stored: StoredPart[], toolCalls: StoredToolCall[] = []): MessagePart[] {
  const calls = new Map(toolCalls.map((call) => [call.toolCallId, call]));
  const results = new Map(
    stored.flatMap((p) => (p.type === 'tool-result' ? [[p.toolCallId, p] as const] : []))
  );
  const parts: MessagePart[] = [];
  const pushCall = ({ approvals, ...call }: StoredToolCall) => {
    const shown = readStoredApprovals(approvals);
    parts.push({ type: 'tool-call', ...call, ...(shown && { approvals: shown }) });
  };
  for (const part of stored) {
    if (part.type === 'text') parts.push({ type: 'text', text: part.text });
    if (part.type === 'reasoning') parts.push({ type: 'reasoning', reasoning: part.text });
    if (part.type !== 'tool-call') continue;
    const result = results.get(part.toolCallId);
    const call: ToolCallPart = {
      type: 'tool-call',
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args: isRecord(part.input) ? part.input : {},
      status: result && !result.isError ? 'complete' : 'error',
      result: result?.output,
    };
    pushCall({
      ...(result?.compact ? call : toStoredToolCall(call)),
      approvals: calls.get(part.toolCallId)?.approvals,
    });
    calls.delete(part.toolCallId);
  }
  for (const call of calls.values()) pushCall(call);
  return parts;
}

/**
 * Convert array of database messages to UIMessage array. `files` are the stored bytes of the
 * chat's attachments (`conversationService.getAttachments`); without them every file part is
 * marked not kept.
 */
export function toUIMessages(
  dbMessages: DbMessage[],
  files?: readonly StoredAttachment[]
): UIMessage[] {
  const byId = new Map((files ?? []).map((file) => [file.id, file]));
  return dbMessages.map((m) => toUIMessage(m, byId));
}

// The chat converts the same stored bytes again on each message write: keep the text
const base64Cache = new WeakMap<ArrayBuffer, string>();

/** Base64 text of stored bytes */
export function bytesToBase64(data: ArrayBuffer): string {
  const cached = base64Cache.get(data);
  if (cached !== undefined) return cached;
  const bytes = new Uint8Array(data);
  let binary = '';
  // In chunks: one call with millions of arguments overflows the stack
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const text = btoa(binary);
  base64Cache.set(data, text);
  return text;
}

/** The bytes of base64 text */
export function base64ToBytes(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** The size in bytes of base64 text */
export function base64Size(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((text.length * 3) / 4) - padding);
}

/**
 * Create a new UIMessage from text content
 */
export function createUIMessage(
  role: 'user' | 'assistant',
  content: string,
  id?: string
): UIMessage {
  return {
    id: id || `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    role,
    parts: [{ type: 'text', text: content }],
    createdAt: new Date(),
  };
}

/**
 * Extract text content from UIMessage parts
 */
export function getTextContent(message: UIMessage): string {
  return message.parts
    .filter((p): p is TextPart => p.type === 'text')
    .map((p) => p.text)
    .join('\n');
}
