/**
 * Chat messages with files -> AI SDK messages for one provider (D-A c).
 *
 * Each provider gets the files that it reads natively as `file` parts. Text files are decoded as
 * UTF-8 and go into the message text as `<file name="NAME">CONTENT</file>`. A file that the
 * provider cannot take at all is refused before the stream starts (`FileNotAcceptedError`, a
 * 400 that names the file type, never the content).
 */
import type { AssistantModelMessage, ModelMessage, ToolModelMessage, ToolResultPart } from 'ai';
import type { ServerResponse } from 'node:http';

import type { Provider } from '../src/db/types.ts';
import {
  BEDROCK_TEXT_DOCUMENT_FORMATS,
  PROVIDER_NAMES,
  acceptsKind,
  fileAccepts,
  kindOfFormat,
  quoteFileName,
} from '../src/utils/attachments.ts';
import type { FileKind } from '../src/utils/attachments.ts';
import { lookupMediaType } from '../src/utils/mediaTypes.ts';
import type { WirePart } from '../src/utils/messageParts.ts';
import { sendJsonError } from './security.ts';
import type { ChatRequestMessage } from './security.ts';

/** A file that the provider cannot take. The message is safe to send to the browser */
export class FileNotAcceptedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileNotAcceptedError';
  }
}

/** The text part that a message with files and no text gets, in the request only */
export const FILES_ONLY_TEXT = 'See the attached files.';

const KIND_NAMES: Record<FileKind, string> = {
  image: 'Images',
  pdf: 'PDF files',
  office: 'Office files',
  text: 'Text files',
  unsupported: 'Files of this type',
};

/**
 * Refuse a request whose files the provider cannot take at all. Images count as possible for
 * the providers where they depend on the model (the browser checks the model).
 */
function checkMessageFiles(messages: ChatRequestMessage[], provider: Provider): void {
  const accepts = fileAccepts(provider, { vision: true });
  for (const message of messages) {
    for (const file of message.files ?? []) {
      const kind = kindOfFormat(file.format);
      if (!acceptsKind(accepts, kind)) {
        throw new FileNotAcceptedError(
          kind === 'unsupported'
            ? 'This file type is not supported'
            : `${KIND_NAMES[kind]} are not supported for ${PROVIDER_NAMES[provider]}`
        );
      }
    }
  }
}

/** True when any file of the request is a PDF */
export const hasPdf = (messages: ChatRequestMessage[]): boolean =>
  messages.some((m) => (m.files ?? []).some((f) => kindOfFormat(f.format) === 'pdf'));

/** A name for an XML attribute */
function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const utf8 = new TextDecoder('utf-8');

/** The line for a file that does not decode as text */
const notReadableLine = (name: string): string =>
  `[File not readable as text: ${quoteFileName(name)}]`;

/**
 * The text block of a text file. A NUL byte or many replacement characters mean that the file
 * is not text: then the block is a line that says so. Never throws.
 */
export function textFileBlock(name: string, base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.includes(0)) return notReadableLine(name);
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return notReadableLine(name);
  }
  let replacements = 0;
  for (const ch of text) if (ch === '\uFFFD') replacements += 1;
  if (replacements > 0 && replacements > text.length / 100) return notReadableLine(name);
  // A file cannot close its own block or open a fake one: `</file` and `<file` get a backslash
  const safe = text.replace(/<(?=\/?file)/gi, '<\\');
  return `<file name="${escapeAttribute(name)}">\n${safe}\n</file>`;
}

/**
 * A document name that Bedrock Converse takes: letters, digits, single spaces, hyphens,
 * parentheses, and square brackets, at most 200 characters, unique in the message.
 */
export function bedrockDocumentName(name: string, used: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const base =
    stem
      .replace(/[^a-zA-Z0-9 ()[\]-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 190)
      .trim() || 'document';
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})`;
  used.add(candidate.toLowerCase());
  return candidate;
}

type UserPart =
  | { type: 'text'; text: string }
  | { type: 'file'; data: Uint8Array; mediaType: string; filename?: string };

/** Whether `provider` takes a file of `kind` and `format` as a `file` part */
function goesAsFilePart(provider: Provider, kind: FileKind, format: string): boolean {
  if (kind === 'image' || kind === 'pdf' || kind === 'office') return true;
  // Bedrock reads some text types as documents (as before); the rest go as text
  return (
    provider === 'bedrock' &&
    (BEDROCK_TEXT_DOCUMENT_FORMATS as readonly string[]).includes(format.toLowerCase())
  );
}

/**
 * The AI SDK messages of a chat request for one provider. Throws `FileNotAcceptedError` for a
 * file that the provider cannot take.
 */
export function toModelMessages(
  messages: ChatRequestMessage[],
  provider: Provider
): ModelMessage[] {
  checkMessageFiles(messages, provider);
  return messages.flatMap((message): ModelMessage | ModelMessage[] => {
    if (message.role === 'system') return { role: 'system', content: message.content };
    if (message.role === 'assistant') {
      return message.parts
        ? assistantSteps(message.parts)
        : [{ role: 'assistant', content: message.content }];
    }
    const files = message.files ?? [];
    if (files.length === 0) return { role: 'user', content: message.content };

    const used = new Set<string>();
    const fileParts: UserPart[] = [];
    const blocks: string[] = [];
    for (const file of files) {
      const kind = kindOfFormat(file.format);
      if (goesAsFilePart(provider, kind, file.format)) {
        fileParts.push({
          type: 'file',
          // A Buffer is a Uint8Array: no second copy of the bytes
          data: Buffer.from(file.bytes, 'base64'),
          mediaType: lookupMediaType(file.format) ?? 'application/octet-stream',
          filename: provider === 'bedrock' ? bedrockDocumentName(file.name, used) : file.name,
        });
      } else {
        blocks.push(textFileBlock(file.name, file.bytes));
      }
    }
    const text = [message.content, ...blocks].filter((t) => t.trim().length > 0).join('\n\n');
    if (fileParts.length === 0) return { role: 'user', content: text };
    return {
      role: 'user',
      content: [{ type: 'text', text: text || FILES_ONLY_TEXT }, ...fileParts],
    };
  });
}

/**
 * The AI SDK messages of a reply's parts (design 0001 §2.4): for each step, an assistant message
 * with its text and tool calls in order, then a tool message with its results. A step ends at a
 * text or a tool call that comes after a tool result.
 */
function assistantSteps(parts: WirePart[]): ModelMessage[] {
  const messages: ModelMessage[] = [];
  let content: Exclude<AssistantModelMessage['content'], string> = [];
  let results: ToolResultPart[] = [];
  const endStep = () => {
    if (content.length > 0) messages.push({ role: 'assistant', content });
    if (results.length > 0) messages.push({ role: 'tool', content: results });
    content = [];
    results = [];
  };
  for (const part of parts) {
    if (part.type === 'tool-result') {
      results.push({
        type: 'tool-result',
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        output: toolOutput(part.output, part.isError),
      });
      continue;
    }
    if (results.length > 0) endStep();
    content.push(
      part.type === 'text'
        ? { type: 'text', text: part.text }
        : {
            type: 'tool-call',
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
          }
    );
  }
  endStep();
  return messages;
}

/** A stored tool output as an AI SDK tool output: a string is text, any other value is JSON */
function toolOutput(output: unknown, isError?: boolean): ToolResultPart['output'] {
  if (typeof output === 'string') return { type: isError ? 'error-text' : 'text', value: output };
  // JSON.parse made the value, so it is a JSON value; a missing output is null
  const value = (output ?? null) as JSONValue;
  return isError ? { type: 'error-json', value } : { type: 'json', value };
}

type JSONValue = Extract<ToolResultPart['output'], { type: 'json' }>['value'];

/** A tool step as text, for a model that does not have the tool now (D0-5) */
function toolResultBlock(toolName: string, output: string): string {
  // As in textFileBlock: the output cannot close its own block or open a fake one
  const safe = output.replace(/<(?=\/?tool_result)/gi, '<\\');
  return `<tool_result name="${escapeAttribute(toolName)}">${safe}</tool_result>`;
}

const outputText = (output: unknown): string =>
  typeof output === 'string' ? output : (JSON.stringify(output) ?? '');

/**
 * The flatten rule (D0-5): a tool call of an earlier reply whose tool is not in `toolNames` goes
 * as text in its assistant message, `<tool_result name="NAME">OUTPUT</tool_result>`, and its
 * result leaves the tool message. Some providers refuse a tool step in the history when the
 * request does not define that tool (Anthropic does), and an MCP server can be off now.
 */
export function applyFlattenRule(
  messages: ModelMessage[],
  toolNames: ReadonlySet<string>
): ModelMessage[] {
  const flat = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (part.type === 'tool-result' && !toolNames.has(part.toolName)) {
        const { output } = part;
        flat.set(part.toolCallId, 'value' in output ? outputText(output.value) : '');
      }
    }
  }
  if (flat.size === 0) return messages;
  const out: ModelMessage[] = [];
  for (const message of messages) {
    let next: ModelMessage | undefined = message;
    if (message.role === 'tool') {
      const content = message.content.filter(
        (p) => p.type !== 'tool-result' || !flat.has(p.toolCallId)
      );
      next = content.length > 0 ? ({ ...message, content } as ToolModelMessage) : undefined;
    } else if (message.role === 'assistant' && Array.isArray(message.content)) {
      next = {
        ...message,
        content: message.content.map((p) =>
          p.type === 'tool-call' && flat.has(p.toolCallId)
            ? { type: 'text' as const, text: toolResultBlock(p.toolName, flat.get(p.toolCallId)!) }
            : p
        ),
      };
    }
    if (!next) continue;
    // A step whose tool message is gone joins the next assistant message
    const previous = out[out.length - 1];
    if (
      next.role === 'assistant' &&
      previous?.role === 'assistant' &&
      Array.isArray(previous.content) &&
      Array.isArray(next.content)
    ) {
      out[out.length - 1] = { ...previous, content: [...previous.content, ...next.content] };
    } else {
      out.push(next);
    }
  }
  return out;
}

/**
 * A message as one text, for a proxy that sends no tool steps (Mantle): each tool step of a reply
 * goes as `<tool_result name="NAME">OUTPUT</tool_result>` in its place (D0-5).
 */
export function flattenedText(message: ChatRequestMessage): string {
  if (!message.parts) return message.content;
  return message.parts
    .map((p) =>
      p.type === 'text'
        ? p.text
        : p.type === 'tool-result'
          ? toolResultBlock(p.toolName, outputText(p.output))
          : ''
    )
    .filter((text) => text.length > 0)
    .join('\n\n');
}

/** True when `error` is a refused file */
function isFileNotAccepted(error: unknown): error is FileNotAcceptedError {
  return error instanceof FileNotAcceptedError;
}

/**
 * `toModelMessages` for a proxy: on a refused file it answers the 400 JSON itself and returns
 * null; the proxy then returns. Call it before any key check, MCP start, or SSE header.
 */
export function modelMessagesOr400(
  res: ServerResponse,
  messages: ChatRequestMessage[],
  provider: Provider
): ModelMessage[] | null {
  try {
    return toModelMessages(messages, provider);
  } catch (error) {
    if (!isFileNotAccepted(error)) throw error;
    sendJsonError(res, 400, error.message);
    return null;
  }
}

/** A 400 for any file: for the providers that take no files (Mantle) */
export function refuseFilesOr400(
  res: ServerResponse,
  messages: ChatRequestMessage[],
  provider: Provider
): boolean {
  try {
    checkMessageFiles(messages, provider);
    return true;
  } catch (error) {
    if (!isFileNotAccepted(error)) throw error;
    sendJsonError(res, 400, error.message);
    return false;
  }
}
