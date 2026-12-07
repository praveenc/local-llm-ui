/**
 * The parts of a stored message, in stream order (design 0001, D0-1 to D0-8), and the parts of
 * an assistant message that go to the server.
 *
 * Keep this file free of DOM and Node imports: the browser and the server use it.
 */
import type { Message } from '../db/types.ts';
import { isRecord } from './isRecord.ts';
import { TOOL_ENDED_EARLY, toStoredToolCall } from './toolResults.ts';

export type StoredPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
  | {
      type: 'tool-result';
      toolCallId: string;
      toolName: string;
      /** The full output (D0-3), a JSON value or a string */
      output: unknown;
      isError?: boolean;
      truncated?: boolean;
      /** The output is the compact form (a legacy row, or an older turn on the wire) */
      compact?: boolean;
    }
  /** A file of a user message: points at `MessageAttachment.id` */
  | { type: 'file'; attachmentId: string };

/** The assistant parts that go on the wire (no reasoning, no file) */
export type WirePart = Extract<StoredPart, { type: 'text' | 'tool-call' | 'tool-result' }>;

type ToolResultPart = Extract<StoredPart, { type: 'tool-result' }>;

export const MESSAGE_PARTS_LIMITS = {
  /** Most parts of one message on the wire */
  parts: 200,
  idLength: 128,
  nameLength: 128,
  /** Most bytes of one stored tool output, as JSON or text (D0-3) */
  outputBytes: 256 * 1024,
} as const;

const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.:@/-]+$/;

const optionalBoolean = (value: unknown) => value === undefined || typeof value === 'boolean';

function isStoredPart(value: unknown): value is StoredPart {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'text':
    case 'reasoning':
      return typeof value.text === 'string';
    case 'tool-call':
      return typeof value.toolCallId === 'string' && typeof value.toolName === 'string';
    case 'tool-result':
      return (
        typeof value.toolCallId === 'string' &&
        typeof value.toolName === 'string' &&
        optionalBoolean(value.isError) &&
        optionalBoolean(value.truncated) &&
        optionalBoolean(value.compact)
      );
    case 'file':
      return typeof value.attachmentId === 'string';
    default:
      return false;
  }
}

/** The stored parts of a message, or undefined when the value is not a valid parts array */
export function parseStoredParts(value: unknown): StoredPart[] | undefined {
  return Array.isArray(value) && value.every(isStoredPart) ? value : undefined;
}

/** Split the <think> block at the start of a stored reply from its text */
function parseThinkingContent(content: string): {
  thinkingContent: string | null;
  mainContent: string;
} {
  const thinkRegex = /^<think>(.*?)<\/think>/s;
  const match = content.match(thinkRegex);
  if (!match) return { thinkingContent: null, mainContent: content };
  return { thinkingContent: match[1].trim(), mainContent: content.replace(thinkRegex, '').trim() };
}

/**
 * The parts of a message that was stored without parts (D0-6): the thinking, then each tool call
 * with its compact result, then the text, then the files. This is the order that the chat showed.
 */
export function legacyParts(
  message: Pick<Message, 'role' | 'content' | 'toolCalls' | 'attachments'>
): StoredPart[] {
  const parts: StoredPart[] = [];
  const { thinkingContent, mainContent } =
    message.role === 'assistant'
      ? parseThinkingContent(message.content)
      : { thinkingContent: null, mainContent: message.content };
  if (thinkingContent) parts.push({ type: 'reasoning', text: thinkingContent });
  for (const call of message.toolCalls ?? []) {
    parts.push({
      type: 'tool-call',
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      input: call.args,
    });
    parts.push({
      type: 'tool-result',
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      output: call.result,
      ...(call.status === 'error' && { isError: true }),
      compact: true,
    });
  }
  if (mainContent) parts.push({ type: 'text', text: mainContent });
  for (const file of message.attachments ?? []) {
    parts.push({ type: 'file', attachmentId: file.id });
  }
  return parts;
}

const encoder = new TextEncoder();

/**
 * A tool output as it is stored (D0-3): whole up to 256 KB of JSON or text. A bigger output is
 * cut to 256 KB of text and marked `truncated`. A string stays a string.
 */
export function capToolOutput(output: unknown): { output: unknown; truncated?: true } {
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  if (text === undefined) return { output };
  const bytes = encoder.encode(text);
  if (bytes.length <= MESSAGE_PARTS_LIMITS.outputBytes) return { output };
  // A character that the cut splits decodes as U+FFFD: remove it
  const cut = new TextDecoder()
    .decode(bytes.subarray(0, MESSAGE_PARTS_LIMITS.outputBytes))
    .replace(/�+$/, '');
  return { output: cut, truncated: true };
}

/** Add a text or thinking chunk of the stream: it goes on the last part when that part has its type */
export function appendStreamText(parts: StoredPart[], type: 'text' | 'reasoning', text: string) {
  const last = parts[parts.length - 1];
  if (last?.type === type) last.text += text;
  else parts.push({ type, text });
}

/** A tool call without a result when the reply ends failed: it gets an error result */
export function endOpenToolCalls(parts: StoredPart[]): void {
  const done = new Set(parts.flatMap((p) => (p.type === 'tool-result' ? [p.toolCallId] : [])));
  for (const p of [...parts]) {
    if (p.type !== 'tool-call' || done.has(p.toolCallId)) continue;
    parts.push({
      type: 'tool-result',
      toolCallId: p.toolCallId,
      toolName: p.toolName,
      output: TOOL_ENDED_EARLY,
      isError: true,
    });
  }
}

const isId = (value: unknown, max: number) =>
  typeof value === 'string' && value.length >= 1 && value.length <= max;

/** True when the text has a control character other than a tab, a line feed, or a return */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/**
 * The check of the parts of an assistant message in a chat request (design 0001 §2.3, SEC-22):
 * at most 200 parts, safe ids and tool names, text with no control character other than
 * `\n\t\r`, each tool call once, and each tool call with exactly one result after it.
 */
export function isWireParts(value: unknown): value is WirePart[] {
  if (!Array.isArray(value) || value.length > MESSAGE_PARTS_LIMITS.parts) return false;
  const calls = new Set<string>();
  const results = new Set<string>();
  for (const part of value) {
    if (!isRecord(part)) return false;
    if (part.type === 'text') {
      if (typeof part.text !== 'string' || hasControlCharacter(part.text)) return false;
      continue;
    }
    if (part.type !== 'tool-call' && part.type !== 'tool-result') return false;
    const { toolCallId: id, toolName: name } = part;
    if (!isId(id, MESSAGE_PARTS_LIMITS.idLength) || hasControlCharacter(id as string)) return false;
    if (!isId(name, MESSAGE_PARTS_LIMITS.nameLength) || !TOOL_NAME_PATTERN.test(name as string)) {
      return false;
    }
    if (part.type === 'tool-call') {
      if (calls.has(id as string)) return false;
      calls.add(id as string);
    } else {
      if (!calls.has(id as string) || results.has(id as string)) return false;
      if (!optionalBoolean(part.isError) || !optionalBoolean(part.truncated)) return false;
      if (!optionalBoolean(part.compact)) return false;
      results.add(id as string);
    }
  }
  return results.size === calls.size;
}

/** The compact form of a tool result, as the chat stores it with `toolCalls` */
function compactResult(result: ToolResultPart, input: unknown): ToolResultPart {
  if (result.compact) return result;
  const { result: output } = toStoredToolCall({
    type: 'tool-call',
    toolCallId: result.toolCallId,
    toolName: result.toolName,
    args: isRecord(input) ? input : {},
    status: result.isError ? 'error' : 'complete',
    result: result.output,
  });
  return {
    type: 'tool-result',
    toolCallId: result.toolCallId,
    toolName: result.toolName,
    output,
    ...(result.isError && { isError: true }),
    compact: true,
  };
}

/**
 * The wire parts of each message of a history (D0-4). An assistant message with tool calls gets
 * its text, tool calls, and tool results; the other messages get undefined. Thinking and files
 * never go. Tool outputs are whole for the last `fullTurns` user turns and compact before them.
 * Parts that the server would refuse give undefined: the message then goes as its text only.
 */
export function toWireParts(
  history: ReadonlyArray<{ role: string; storedParts?: readonly StoredPart[] }>,
  { fullTurns }: { fullTurns: number }
): Array<WirePart[] | undefined> {
  const userIndexes = history.flatMap((m, i) => (m.role === 'user' ? [i] : []));
  const fullFrom = userIndexes[userIndexes.length - fullTurns] ?? 0;
  return history.map((message, index) => {
    const stored = message.storedParts;
    if (message.role !== 'assistant' || !stored?.some((p) => p.type === 'tool-call')) {
      return undefined;
    }
    const inputs = new Map<string, unknown>();
    const wire: WirePart[] = [];
    for (const part of stored) {
      if (part.type === 'reasoning' || part.type === 'file') continue;
      if (part.type === 'tool-call') inputs.set(part.toolCallId, part.input);
      wire.push(
        part.type === 'tool-result' && index < fullFrom
          ? compactResult(part, inputs.get(part.toolCallId))
          : part
      );
    }
    return isWireParts(wire) ? wire : undefined;
  });
}
