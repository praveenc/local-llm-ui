/**
 * The storage operations (design 0002, D2-3): their names, argument parsers, body limits, and
 * wire codecs, plus the error codes (D2-13), the id rule (D2-14), and the change event (D2-5).
 *
 * - The browser (`storageClient`) sends `toWire(args)` and reads `result.fromWire(json)`.
 * - The server (`server/storage/routes.ts`) runs `parse(body)` before any database work (SEC-22)
 *   and sends `result.toWire(value)`.
 * - Dates are epoch milliseconds on the wire. File bytes are base64.
 *
 * Shared code: no DOM and no Node imports.
 */
import type {
  Conversation,
  CreateMessageInput,
  KiroConversationSession,
  Message,
  MessageAttachment,
  MessageFeedback,
  NewAttachment,
  Provider,
  SavedPrompt,
  StoredAttachment,
} from '../db/types.ts';
import { MAX_FILES_PER_MESSAGE, MAX_FILE_BYTES, MAX_MESSAGE_FILE_BYTES } from './attachments.ts';
import { isRecord } from './isRecord.ts';
import {
  KIRO_IMPORT_MAX_BYTES,
  type KiroSessionOpenResponse,
  parseKiroSessionOpenResponse,
} from './kiroSessions.ts';
import { parseStoredParts } from './messageParts.ts';
import { ALL_PROVIDERS } from './providerSelection.ts';
import { type SessionOptionValues, parseSessionOptionsRequest } from './sessionOptions.ts';
import { isThinkingEffort } from './thinkingEffort.ts';
import type { StoredToolCall } from './toolResults.ts';
import type { MessageUsage } from './usage.ts';

// --- ids and errors ---

/** Every id that crosses the wire (D2-14). UUIDs match. */
const STORAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const isStorageId = (value: unknown): value is string =>
  typeof value === 'string' && STORAGE_ID.test(value);

export type StorageErrorCode = 'not-found' | 'conflict' | 'too-large' | 'invalid' | 'unavailable';

/** The HTTP status of each error code */
export const STORAGE_ERROR_STATUS: Readonly<Record<StorageErrorCode, number>> = {
  'not-found': 404,
  conflict: 409,
  'too-large': 413,
  invalid: 400,
  unavailable: 503,
};

/**
 * A failed storage operation. The message is a reason for the user: it never holds SQL, a path,
 * or a value from the request.
 */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

const isErrorCode = (value: unknown): value is StorageErrorCode =>
  typeof value === 'string' && Object.hasOwn(STORAGE_ERROR_STATUS, value);

/** The error body of a failed operation, `{ error, code }`, or null when the body is not one */
export function parseStorageErrorBody(
  value: unknown
): { error: string; code: StorageErrorCode } | null {
  if (!isRecord(value) || typeof value.error !== 'string' || !isErrorCode(value.code)) return null;
  return { error: value.error, code: value.code };
}

// --- the change event (D2-5) ---

export type StorageChangeKind = 'conversations' | 'messages' | 'prompts';

/** One committed write, as `GET /api/storage/events` sends it */
export interface StorageChange {
  v: 1;
  kind: StorageChangeKind;
  conversationId?: string;
}

const CHANGE_KINDS: readonly StorageChangeKind[] = ['conversations', 'messages', 'prompts'];

export function parseStorageChange(value: unknown): StorageChange | null {
  if (!isRecord(value) || value.v !== 1) return null;
  if (!CHANGE_KINDS.includes(value.kind as StorageChangeKind)) return null;
  if (value.conversationId !== undefined && !isStorageId(value.conversationId)) return null;
  return {
    v: 1,
    kind: value.kind as StorageChangeKind,
    ...(value.conversationId !== undefined && { conversationId: value.conversationId }),
  };
}

// --- wire shapes and codecs ---

type Wire<T> = {
  [K in keyof T]: T[K] extends Date
    ? number
    : T[K] extends Date | undefined
      ? number | undefined
      : T[K];
};
export type WireConversation = Wire<Conversation>;
export type WireMessage = Wire<Message>;
export type WireSavedPrompt = Wire<SavedPrompt>;

const toWireConversation = (c: Conversation): WireConversation => ({
  ...c,
  createdAt: c.createdAt.getTime(),
  updatedAt: c.updatedAt.getTime(),
});
const fromWireConversation = (w: WireConversation): Conversation => ({
  ...w,
  createdAt: new Date(w.createdAt),
  updatedAt: new Date(w.updatedAt),
});
const toWireMessage = <T extends { createdAt: Date }>(m: T) => ({
  ...m,
  createdAt: m.createdAt.getTime(),
});
const fromWireMessage = (w: WireMessage): Message => ({
  ...w,
  createdAt: new Date(w.createdAt),
});
const toWireSavedPrompt = (p: SavedPrompt): WireSavedPrompt => ({
  ...p,
  createdAt: p.createdAt.getTime(),
  updatedAt: p.updatedAt.getTime(),
});
const fromWireSavedPrompt = (w: WireSavedPrompt): SavedPrompt => ({
  ...w,
  createdAt: new Date(w.createdAt),
  updatedAt: new Date(w.updatedAt),
});

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  // In chunks: one spread of a large array overflows the call stack
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The bytes of a base64 text, or null when the text is not base64 */
export function base64ToBytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return null;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// --- field checks ---

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; tooLarge?: true };

/** A failed field check; `field` names the field, never its value */
class Invalid extends Error {
  readonly field: string;
  readonly tooLarge: boolean;
  constructor(field: string, tooLarge = false) {
    super(tooLarge ? `${field} is too large` : `${field} is not valid`);
    this.field = field;
    this.tooLarge = tooLarge;
  }
}

const fail = (field: string): never => {
  throw new Invalid(field);
};

function parsed<T>(read: () => T): Parsed<T> {
  try {
    return { ok: true, value: read() };
  } catch (err) {
    if (err instanceof Invalid) {
      return { ok: false, error: err.message, ...(err.tooLarge && { tooLarge: true as const }) };
    }
    throw err;
  }
}

/** The object without its undefined fields, so a parsed row equals the stored row */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

const rec = (value: unknown, field = 'body'): Record<string, unknown> =>
  isRecord(value) ? value : fail(field);
const id = (value: unknown, field: string): string => (isStorageId(value) ? value : fail(field));
const text = (value: unknown, field: string): string =>
  typeof value === 'string' ? value : fail(field);
const count = (value: unknown, field: string): number =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : fail(field);
const time = (value: unknown, field: string): Date => new Date(count(value, field));
const list = (value: unknown, field: string): unknown[] =>
  Array.isArray(value) ? value : fail(field);
const oneOf = <T extends string>(values: readonly T[], value: unknown, field: string): T =>
  values.includes(value as T) ? (value as T) : fail(field);
/** Absent and null are both "not set" */
const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined =>
  value === undefined || value === null ? undefined : read(value);
const flag = (value: unknown, field: string) =>
  optional(value, (v) => (typeof v === 'boolean' ? v : fail(field)));
const FEEDBACK: readonly MessageFeedback[] = ['helpful', 'not-helpful'];
const provider = (value: unknown): Provider => oneOf(ALL_PROVIDERS, value, 'provider');
const picks = (value: unknown): SessionOptionValues | undefined =>
  parseSessionOptionsRequest(rec(value, 'options'));

function kiroSession(value: unknown): KiroConversationSession {
  const r = rec(value, 'kiro');
  return compact({
    sessionId: kiroSessionId(r.sessionId),
    seenMessages: count(r.seenMessages, 'kiro.seenMessages'),
    updatedAt: optional(r.updatedAt, (v) => text(v, 'kiro.updatedAt')),
    turns: optional(r.turns, (v) => count(v, 'kiro.turns')),
    options: optional(r.options, picks),
  });
}

/** Kiro's ids are `sess_` and a UUID; any id of the D2-14 alphabet is kept */
const kiroSessionId = (value: unknown): string => id(value, 'sessionId');

const kiroOpenAnswer = (value: unknown): KiroSessionOpenResponse =>
  parseKiroSessionOpenResponse(value) ?? fail('session');

function conversation(value: unknown): Conversation {
  const r = rec(value, 'conversation');
  return compact({
    id: id(r.id, 'id'),
    title: text(r.title, 'title'),
    createdAt: time(r.createdAt, 'createdAt'),
    updatedAt: time(r.updatedAt, 'updatedAt'),
    status: oneOf(['active', 'archived'], r.status, 'status'),
    messageCount: count(r.messageCount, 'messageCount'),
    totalInputTokens: optional(r.totalInputTokens, (v) => count(v, 'totalInputTokens')),
    totalOutputTokens: optional(r.totalOutputTokens, (v) => count(v, 'totalOutputTokens')),
    providers: list(r.providers, 'providers').map(provider),
    models: list(r.models, 'models').map((v) => text(v, 'models')),
    kiro: optional(r.kiro, kiroSession),
    titleEdited: flag(r.titleEdited, 'titleEdited'),
    titleFromKiro: flag(r.titleFromKiro, 'titleFromKiro'),
    kiroPicks: optional(r.kiroPicks, picks),
  });
}

const attachment = (value: unknown): MessageAttachment => {
  const r = rec(value, 'attachments');
  return {
    id: id(r.id, 'attachments.id'),
    name: text(r.name, 'attachments.name'),
    format: text(r.format, 'attachments.format'),
    sizeBytes: count(r.sizeBytes, 'attachments.sizeBytes'),
    kept: typeof r.kept === 'boolean' ? r.kept : fail('attachments.kept'),
  };
};

const toolCall = (value: unknown): StoredToolCall => {
  const r = rec(value, 'toolCalls');
  if (typeof r.toolCallId !== 'string' || typeof r.toolName !== 'string') fail('toolCalls');
  return r as unknown as StoredToolCall;
};

function parameters(value: unknown): Message['parameters'] {
  const r = rec(value, 'parameters');
  return compact({
    maxTokens: optional(r.maxTokens, (v) => count(v, 'parameters.maxTokens')),
    thinkingEffort: optional(r.thinkingEffort, (v) =>
      isThinkingEffort(v) ? v : fail('parameters.thinkingEffort')
    ),
  });
}

/** The fields of a message without its id and sequence */
function messageFields(r: Record<string, unknown>): Omit<CreateMessageInput, 'sequence'> {
  return compact({
    conversationId: id(r.conversationId, 'conversationId'),
    role: oneOf(['user', 'assistant', 'system'], r.role, 'role'),
    content: text(r.content, 'content'),
    createdAt: time(r.createdAt, 'createdAt'),
    provider: provider(r.provider),
    modelId: text(r.modelId, 'modelId'),
    modelName: text(r.modelName, 'modelName'),
    parameters: optional(r.parameters, parameters),
    // Stored as the proxies reported it: a record of counts
    usage: optional(r.usage, (v) => rec(v, 'usage') as MessageUsage),
    toolCalls: optional(r.toolCalls, (v) => list(v, 'toolCalls').map(toolCall)),
    reasoningMs: optional(r.reasoningMs, (v) => count(v, 'reasoningMs')),
    attachments: optional(r.attachments, (v) => list(v, 'attachments').map(attachment)),
    filesNotResent: optional(r.filesNotResent, (v) => count(v, 'filesNotResent')),
    endedAs: optional(r.endedAs, (v) => oneOf(['stopped', 'failed'], v, 'endedAs')),
    feedback: optional(r.feedback, (v) => oneOf(FEEDBACK, v, 'feedback')),
    parts: optional(r.parts, (v) => parseStoredParts(v) ?? fail('parts')),
    partsVersion: optional(r.partsVersion, (v) => (v === 1 ? (1 as const) : fail('partsVersion'))),
  });
}

function message(value: unknown): Message {
  const r = rec(value, 'message');
  return { id: id(r.id, 'id'), sequence: count(r.sequence, 'sequence'), ...messageFields(r) };
}

function savedPrompt(value: unknown): SavedPrompt {
  const r = rec(value, 'prompt');
  return {
    id: id(r.id, 'id'),
    name: text(r.name, 'name'),
    content: text(r.content, 'content'),
    category: text(r.category, 'category'),
    createdAt: time(r.createdAt, 'createdAt'),
    updatedAt: time(r.updatedAt, 'updatedAt'),
  };
}

/** Base64 bytes of at most `max` bytes */
function bytes(value: unknown, field: string, max: number): ArrayBuffer {
  const data = base64ToBytes(text(value, field)) ?? fail(field);
  if (data.byteLength > max) throw new Invalid(field, true);
  return data.buffer;
}

function newAttachments(value: unknown): NewAttachment[] {
  const files = list(value, 'files').map((v): NewAttachment => {
    const r = rec(v, 'files');
    return compact({
      name: text(r.name, 'files.name'),
      format: text(r.format, 'files.format'),
      mediaType: text(r.mediaType, 'files.mediaType'),
      size: count(r.size, 'files.size'),
      data: optional(r.data, (d) => bytes(d, 'files.data', MAX_FILE_BYTES)),
    });
  });
  if (files.length > MAX_FILES_PER_MESSAGE) throw new Invalid('files', true);
  const total = files.reduce((n, f) => n + (f.data?.byteLength ?? 0), 0);
  if (total > MAX_MESSAGE_FILE_BYTES) throw new Invalid('files', true);
  return files;
}

// --- import (design §4) ---

/** The largest file that the import sends; a larger one is skipped as `too-large` */
export const IMPORT_FILE_MAX_BYTES = 5 * 1024 * 1024;

export type ImportTable = 'conversations' | 'messages' | 'files' | 'prompts';
export type ImportCounts = Record<ImportTable, number>;
/** A row that the import did not store, and why. It never holds a value of the row. */
export interface ImportSkip {
  table: ImportTable;
  reason: 'id' | 'invalid' | 'too-large' | 'orphan';
}

export interface ImportRows {
  conversations: Conversation[];
  messages: Message[];
  files: StoredAttachment[];
  prompts: SavedPrompt[];
}
/** What the server stores: the rows that passed the checks, and the rows that did not */
export type ParsedImportRows = ImportRows & { skipped: ImportSkip[] };
export interface ImportResult {
  inserted: ImportCounts;
  skipped: ImportSkip[];
}

function importFile(value: unknown): StoredAttachment {
  const r = rec(value, 'file');
  return {
    id: id(r.id, 'id'),
    messageId: id(r.messageId, 'messageId'),
    conversationId: id(r.conversationId, 'conversationId'),
    name: text(r.name, 'name'),
    mediaType: text(r.mediaType, 'mediaType'),
    size: count(r.size, 'size'),
    data: bytes(r.data, 'data', IMPORT_FILE_MAX_BYTES),
  };
}

const IMPORT_ROW_PARSERS = {
  conversations: conversation,
  messages: message,
  files: importFile,
  prompts: savedPrompt,
} satisfies Record<ImportTable, (value: unknown) => unknown>;

/** Each row is checked alone: a bad row is skipped with its reason, the rest still go in */
function importRows(value: unknown): ParsedImportRows {
  const r = rec(value);
  const result: ParsedImportRows = {
    conversations: [],
    messages: [],
    files: [],
    prompts: [],
    skipped: [],
  };
  for (const table of Object.keys(IMPORT_ROW_PARSERS) as ImportTable[]) {
    for (const row of list(r[table] ?? [], table)) {
      try {
        (result[table] as unknown[]).push(IMPORT_ROW_PARSERS[table](row));
      } catch (err) {
        if (!(err instanceof Invalid)) throw err;
        const reason = err.tooLarge
          ? 'too-large'
          : /(^|\.)id$|Id$/.test(err.field)
            ? 'id'
            : 'invalid';
        result.skipped.push({ table, reason });
      }
    }
  }
  return result;
}

const fileToWire = (f: { data?: ArrayBuffer }) =>
  f.data ? { ...f, data: bytesToBase64(new Uint8Array(f.data)) } : f;

const importRowsToWire = (rows: ImportRows) => ({
  conversations: rows.conversations.map(toWireConversation),
  messages: rows.messages.map(toWireMessage),
  files: rows.files.map(fileToWire),
  prompts: rows.prompts.map(toWireSavedPrompt),
});

// --- the operations (design §5) ---

/** How a result goes over the wire */
interface Codec<T> {
  toWire: (value: T) => unknown;
  fromWire: (value: unknown) => T;
}

interface OpSpec<A, R, P> {
  /** The most bytes of the request body */
  limit: number;
  /** The args as JSON (browser) */
  toWire: (args: A) => unknown;
  /** Checks the JSON body before any database work (server) */
  parse: (body: unknown) => Parsed<P>;
  result: Codec<R>;
}

export const STORAGE_DEFAULT_LIMIT = 64 * 1024;
const MB = 1024 * 1024;

const plain = <T>(): Codec<T> => ({ toWire: (v) => v ?? null, fromWire: (v) => v as T });
const none: Codec<void> = { toWire: () => null, fromWire: () => undefined };
const maybe = <T>(codec: Codec<T>): Codec<T | undefined> => ({
  toWire: (v) => (v === undefined ? null : codec.toWire(v)),
  fromWire: (v) => (v === null || v === undefined ? undefined : codec.fromWire(v)),
});
const many = <T>(codec: Codec<T>): Codec<T[]> => ({
  toWire: (v) => v.map(codec.toWire),
  fromWire: (v) => (v as unknown[]).map(codec.fromWire),
});
const conversationCodec: Codec<Conversation> = {
  toWire: toWireConversation,
  fromWire: (v) => fromWireConversation(v as WireConversation),
};
const messageCodec: Codec<Message> = {
  toWire: toWireMessage,
  fromWire: (v) => fromWireMessage(v as WireMessage),
};
const promptCodec: Codec<SavedPrompt> = {
  toWire: toWireSavedPrompt,
  fromWire: (v) => fromWireSavedPrompt(v as WireSavedPrompt),
};
type Forked = Conversation & { messageIds: Map<string, string> };
const forkCodec: Codec<Forked> = {
  toWire: (v) => ({ ...toWireConversation(v), messageIds: Object.fromEntries(v.messageIds) }),
  fromWire: (v) => {
    const w = v as WireConversation & { messageIds: Record<string, string> };
    return { ...fromWireConversation(w), messageIds: new Map(Object.entries(w.messageIds)) };
  },
};

function op<A, R, P = A>(spec: {
  parse: (body: Record<string, unknown>) => P;
  result: Codec<R>;
  limit?: number;
  toWire?: (args: A) => unknown;
}): OpSpec<A, R, P> {
  return {
    limit: spec.limit ?? STORAGE_DEFAULT_LIMIT,
    toWire: spec.toWire ?? ((args) => args),
    parse: (body) => parsed(() => spec.parse(rec(body))),
    result: spec.result,
  };
}

type Empty = Record<string, never>;
const empty = (): Empty => ({});
const byId = (b: Record<string, unknown>) => ({ id: id(b.id, 'id') });
const byConversation = (b: Record<string, unknown>) => ({
  conversationId: id(b.conversationId, 'conversationId'),
});

export interface KiroModelRef {
  id: string;
  name: string;
}
const modelRef = (value: unknown): KiroModelRef => {
  const r = rec(value, 'fallbackModel');
  return { id: text(r.id, 'fallbackModel.id'), name: text(r.name, 'fallbackModel.name') };
};

/** One file's metadata; the bytes come from `GET /api/storage/files/<id>` */
export type FileMeta = Omit<StoredAttachment, 'data'>;

export const STORAGE_OPS = {
  'conversations.listActive': op<Empty, Conversation[]>({
    parse: empty,
    result: many(conversationCodec),
  }),
  'conversations.get': op<{ id: string }, Conversation | undefined>({
    parse: byId,
    result: maybe(conversationCodec),
  }),
  'conversations.create': op<{ title?: string }, Conversation>({
    parse: (b) => compact({ title: optional(b.title, (v) => text(v, 'title')) }),
    result: conversationCodec,
  }),
  'conversations.rename': op<{ id: string; title: string }, void>({
    parse: (b) => ({ ...byId(b), title: text(b.title, 'title') }),
    result: none,
  }),
  'conversations.delete': op<{ id: string }, void>({ parse: byId, result: none }),
  'conversations.setKiroSession': op<{ id: string; kiro?: KiroConversationSession }, void>({
    parse: (b) => compact({ ...byId(b), kiro: optional(b.kiro, kiroSession) }),
    result: none,
  }),
  'conversations.setKiroSessionOptions': op<
    { id: string; sessionId: string; options: SessionOptionValues },
    void
  >({
    parse: (b) => ({
      ...byId(b),
      sessionId: kiroSessionId(b.sessionId),
      options: picks(b.options) ?? {},
    }),
    result: none,
  }),
  'conversations.setKiroPicks': op<{ id: string; picks?: SessionOptionValues }, void>({
    parse: (b) => compact({ ...byId(b), picks: optional(b.picks, picks) }),
    result: none,
  }),
  'conversations.setTitleFromKiro': op<{ id: string; title: string }, void>({
    parse: (b) => ({ ...byId(b), title: text(b.title, 'title') }),
    result: none,
  }),
  'conversations.fork': op<{ sourceId: string; messageCount: number }, Forked>({
    parse: (b) => ({
      sourceId: id(b.sourceId, 'sourceId'),
      messageCount: count(b.messageCount, 'messageCount'),
    }),
    result: forkCodec,
  }),
  'conversations.clearAll': op<Empty, void>({ parse: empty, result: none }),

  'kiro.findBySession': op<{ sessionId: string }, Conversation | undefined>({
    parse: (b) => ({ sessionId: kiroSessionId(b.sessionId) }),
    result: maybe(conversationCodec),
  }),
  'kiro.sessionIds': op<Empty, string[]>({ parse: empty, result: plain() }),
  'kiro.importSession': op<
    { sessionId: string; session: KiroSessionOpenResponse; fallbackModel: KiroModelRef },
    string
  >({
    limit: KIRO_IMPORT_MAX_BYTES + STORAGE_DEFAULT_LIMIT,
    parse: (b) => ({
      sessionId: kiroSessionId(b.sessionId),
      session: kiroOpenAnswer(b.session),
      fallbackModel: modelRef(b.fallbackModel),
    }),
    result: plain(),
  }),
  'kiro.appendTurns': op<
    { conversationId: string; session: KiroSessionOpenResponse; skipTurns: number },
    number
  >({
    limit: KIRO_IMPORT_MAX_BYTES + STORAGE_DEFAULT_LIMIT,
    parse: (b) => ({
      ...byConversation(b),
      session: kiroOpenAnswer(b.session),
      skipTurns: count(b.skipTurns, 'skipTurns'),
    }),
    result: plain(),
  }),
  'kiro.backfillTurns': op<
    { conversationId: string; sessionId: string; session: KiroSessionOpenResponse },
    boolean
  >({
    limit: KIRO_IMPORT_MAX_BYTES + STORAGE_DEFAULT_LIMIT,
    parse: (b) => ({
      ...byConversation(b),
      sessionId: kiroSessionId(b.sessionId),
      session: kiroOpenAnswer(b.session),
    }),
    result: plain(),
  }),

  'messages.list': op<{ conversationId: string; limit?: number; offset?: number }, Message[]>({
    parse: (b) =>
      compact({
        ...byConversation(b),
        limit: optional(b.limit, (v) => count(v, 'limit')),
        offset: optional(b.offset, (v) => count(v, 'offset')),
      }),
    result: many(messageCodec),
  }),
  'messages.add': op<
    { input: Omit<CreateMessageInput, 'sequence'>; files?: NewAttachment[] },
    Message | undefined
  >({
    // 7.5 MB of files as base64 (× 4/3), plus the message
    limit: 11 * MB,
    toWire: (args) => ({
      input: toWireMessage(args.input),
      ...(args.files && { files: args.files.map(fileToWire) }),
    }),
    parse: (b) =>
      compact({
        input: messageFields(rec(b.input, 'input')),
        files: optional(b.files, newAttachments),
      }),
    result: maybe(messageCodec),
  }),
  'messages.setFeedback': op<{ id: string; feedback: MessageFeedback | null }, void>({
    parse: (b) => ({
      ...byId(b),
      feedback: optional(b.feedback, (v) => oneOf(FEEDBACK, v, 'feedback')) ?? null,
    }),
    result: none,
  }),
  'messages.latest': op<{ conversationId?: string }, Message | undefined>({
    parse: (b) =>
      compact({ conversationId: optional(b.conversationId, (v) => id(v, 'conversationId')) }),
    result: maybe(messageCodec),
  }),
  'messages.latestForProvider': op<{ provider: Provider }, Message | undefined>({
    parse: (b) => ({ provider: provider(b.provider) }),
    result: maybe(messageCodec),
  }),
  'messages.deleteFromSequence': op<{ conversationId: string; fromSequence: number }, number>({
    parse: (b) => ({ ...byConversation(b), fromSequence: count(b.fromSequence, 'fromSequence') }),
    result: plain(),
  }),

  'files.list': op<{ conversationId: string }, FileMeta[]>({
    parse: byConversation,
    result: plain(),
  }),

  'prompts.list': op<Empty, SavedPrompt[]>({ parse: empty, result: many(promptCodec) }),
  'prompts.save': op<{ name: string; content: string; category?: string }, SavedPrompt>({
    limit: MB,
    parse: (b) =>
      compact({
        name: text(b.name, 'name'),
        content: text(b.content, 'content'),
        category: optional(b.category, (v) => text(v, 'category')),
      }),
    result: promptCodec,
  }),
  'prompts.delete': op<{ id: string }, void>({ parse: byId, result: none }),
  /** `added` and `skipped` (same text as a saved prompt) hold the ids of the given prompts */
  'prompts.addMany': op<{ prompts: SavedPrompt[] }, { added: string[]; skipped: string[] }>({
    limit: 8 * MB,
    toWire: (args) => ({ prompts: args.prompts.map(toWireSavedPrompt) }),
    parse: (b) => ({ prompts: list(b.prompts, 'prompts').map(savedPrompt) }),
    result: plain(),
  }),

  /** `counts` are the rows of each table in the database now */
  'import.status': op<Empty, { counts: ImportCounts }>({ parse: empty, result: plain() }),
  'import.batch': op<ImportRows, ImportResult, ParsedImportRows>({
    limit: 12 * MB,
    toWire: importRowsToWire,
    parse: importRows,
    result: plain(),
  }),
  /** One file that does not fit in a batch */
  'import.file': op<{ file: StoredAttachment }, ImportResult, ParsedImportRows>({
    limit: 7 * MB,
    toWire: (args) => ({ files: [fileToWire(args.file)] }),
    parse: (b) => importRows({ files: b.files }),
    result: plain(),
  }),
  'import.finish': op<Empty, { counts: ImportCounts }>({ parse: empty, result: plain() }),
};

export type StorageOp = keyof typeof STORAGE_OPS;
type SpecOf<O extends StorageOp> = (typeof STORAGE_OPS)[O];
/** What the browser passes */
export type StorageArgs<O extends StorageOp> = Parameters<SpecOf<O>['toWire']>[0];
/** What the server handler gets after the parser */
export type StorageParsedArgs<O extends StorageOp> = Extract<
  ReturnType<SpecOf<O>['parse']>,
  { ok: true }
>['value'];
export type StorageResult<O extends StorageOp> = ReturnType<SpecOf<O>['result']['fromWire']>;

export const isStorageOp = (name: string): name is StorageOp => Object.hasOwn(STORAGE_OPS, name);
