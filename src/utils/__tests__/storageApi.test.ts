import { describe, expect, expectTypeOf, it } from 'vitest';

import type { Conversation, Message, SavedPrompt, StoredAttachment } from '../../db/types';
import { MAX_FILES_PER_MESSAGE, MAX_FILE_BYTES } from '../attachments';
import {
  IMPORT_FILE_MAX_BYTES,
  type Parsed,
  STORAGE_DEFAULT_LIMIT,
  STORAGE_ERROR_STATUS,
  STORAGE_OPS,
  type StorageArgs,
  StorageError,
  type StorageOp,
  type StorageParsedArgs,
  type StorageResult,
  base64ToBytes,
  bytesToBase64,
  isStorageId,
  isStorageOp,
  parseStorageChange,
  parseStorageErrorBody,
} from '../storageApi';

const ID = '3f0c7a52-1b7e-4c55-9d3e-0f6c2a9b8e11';
const OTHER = 'b6d1c1d4-8f43-4a8e-a0f5-6a8b0d9f1c22';
const T1 = new Date('2026-12-01T10:00:00.000Z');
const T2 = new Date('2026-12-02T11:30:00.000Z');

/** What the browser sends, as the server reads it */
function overTheWire<O extends StorageOp>(
  op: O,
  args: StorageArgs<O>
): Parsed<StorageParsedArgs<O>> {
  const spec = STORAGE_OPS[op];
  const body: unknown = JSON.parse(JSON.stringify(spec.toWire(args as never)));
  return spec.parse(body) as Parsed<StorageParsedArgs<O>>;
}

/** What the server sends back, as the browser reads it */
function resultOverTheWire<O extends StorageOp>(op: O, value: StorageResult<O>): StorageResult<O> {
  const codec = STORAGE_OPS[op].result;
  return codec.fromWire(JSON.parse(JSON.stringify(codec.toWire(value as never) ?? null))) as never;
}

const conversation: Conversation = {
  id: ID,
  title: 'Trip plan',
  createdAt: T1,
  updatedAt: T2,
  status: 'active',
  messageCount: 2,
  providers: ['kiro', 'ollama'],
  models: ['auto', 'llama3'],
  kiro: {
    sessionId: OTHER,
    seenMessages: 2,
    updatedAt: '2026-12-02T11:30:00.000Z',
    turns: 1,
    options: { agent: 'default' },
  },
  titleFromKiro: true,
  kiroPicks: { model: 'auto' },
};

const message: Message = {
  id: OTHER,
  conversationId: ID,
  role: 'assistant',
  content: '<think>hm</think>\nHello',
  sequence: 2,
  createdAt: T1,
  provider: 'ollama',
  modelId: 'llama3',
  modelName: 'Llama 3',
  parameters: { maxTokens: 1024, thinkingEffort: 'high' },
  usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
  toolCalls: [
    { toolCallId: 't1', toolName: 'web_search', args: { q: 'x' }, status: 'complete', result: 'r' },
  ],
  reasoningMs: 1200,
  attachments: [{ id: ID, name: 'a.png', format: 'png', sizeBytes: 3, kept: true }],
  filesNotResent: 1,
  endedAs: 'stopped',
  feedback: 'helpful',
  parts: [
    { type: 'reasoning', text: 'hm' },
    { type: 'text', text: 'Hello' },
    { type: 'file', attachmentId: ID },
  ],
  partsVersion: 1,
};

/** The message as `addMessage` takes it: no id and no sequence */
const messageInput: Omit<Message, 'id' | 'sequence'> = Object.fromEntries(
  Object.entries(message).filter(([key]) => key !== 'id' && key !== 'sequence')
) as Omit<Message, 'id' | 'sequence'>;

const prompt: SavedPrompt = {
  id: ID,
  name: 'Review',
  content: 'Review this code',
  category: 'default',
  createdAt: T1,
  updatedAt: T2,
};

const file = (size: number, id = ID): StoredAttachment => ({
  id,
  messageId: OTHER,
  conversationId: ID,
  name: 'a.bin',
  mediaType: 'application/octet-stream',
  size,
  data: new Uint8Array(size).fill(7).buffer,
});

describe('isStorageId (D2-14)', () => {
  it('accepts UUIDs and the id alphabet, and nothing else', () => {
    expect(isStorageId(ID)).toBe(true);
    expect(isStorageId('a_b-C9')).toBe(true);
    expect(isStorageId('x'.repeat(128))).toBe(true);
    expect(isStorageId('x'.repeat(129))).toBe(false);
    expect(isStorageId('')).toBe(false);
    expect(isStorageId('../etc')).toBe(false);
    expect(isStorageId('a/b')).toBe(false);
    expect(isStorageId(42)).toBe(false);
  });
});

describe('isStorageOp', () => {
  it('knows the ops and not the names of the object prototype', () => {
    expect(isStorageOp('messages.add')).toBe(true);
    expect(isStorageOp('toString')).toBe(false);
    expect(isStorageOp('__proto__')).toBe(false);
    expect(isStorageOp('messages.drop')).toBe(false);
  });
});

describe('body limits', () => {
  it('gives each op a limit, larger only where the design says', () => {
    expect(STORAGE_OPS['conversations.get'].limit).toBe(STORAGE_DEFAULT_LIMIT);
    expect(STORAGE_OPS['messages.add'].limit).toBe(11 * 1024 * 1024);
    expect(STORAGE_OPS['import.batch'].limit).toBe(12 * 1024 * 1024);
    expect(STORAGE_OPS['import.file'].limit).toBe(7 * 1024 * 1024);
    // A base64 file of the largest import size fits in the import.file body
    expect(Math.ceil(IMPORT_FILE_MAX_BYTES / 3) * 4).toBeLessThan(STORAGE_OPS['import.file'].limit);
  });
});

describe('errors (D2-13)', () => {
  it('maps each code to an HTTP status', () => {
    expect(STORAGE_ERROR_STATUS).toEqual({
      'not-found': 404,
      conflict: 409,
      'too-large': 413,
      invalid: 400,
      unavailable: 503,
    });
  });

  it('reads an error body and rejects other bodies', () => {
    expect(parseStorageErrorBody({ error: 'Not found', code: 'not-found' })).toEqual({
      error: 'Not found',
      code: 'not-found',
    });
    expect(parseStorageErrorBody({ error: 'x', code: 'teapot' })).toBeNull();
    expect(parseStorageErrorBody({ code: 'invalid' })).toBeNull();
    expect(parseStorageErrorBody('oops')).toBeNull();
  });

  it('StorageError keeps its code', () => {
    const err = new StorageError('conflict', 'Already saved');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('conflict');
    expect(err.name).toBe('StorageError');
  });

  it('never repeats a value of the request in a parse error', () => {
    const result = STORAGE_OPS['conversations.get'].parse({ id: 'secret/../../path' });
    expect(result).toEqual({ ok: false, error: 'id is not valid' });
  });
});

describe('parseStorageChange', () => {
  it('reads a change and rejects anything else', () => {
    expect(parseStorageChange({ v: 1, kind: 'messages', conversationId: ID })).toEqual({
      v: 1,
      kind: 'messages',
      conversationId: ID,
    });
    expect(parseStorageChange({ v: 1, kind: 'prompts' })).toEqual({ v: 1, kind: 'prompts' });
    expect(parseStorageChange({ v: 2, kind: 'prompts' })).toBeNull();
    expect(parseStorageChange({ v: 1, kind: 'tables' })).toBeNull();
    expect(parseStorageChange({ v: 1, kind: 'messages', conversationId: '../x' })).toBeNull();
  });
});

describe('base64', () => {
  it('round-trips bytes, also more than one chunk', () => {
    const data = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(data))).toEqual(data);
    expect(base64ToBytes(bytesToBase64(new Uint8Array()))).toEqual(new Uint8Array());
  });

  it('rejects text that is not base64', () => {
    expect(base64ToBytes('abc')).toBeNull();
    expect(base64ToBytes('ab$=')).toBeNull();
  });
});

describe('result codecs', () => {
  it('gives back Date objects and the same rows', () => {
    expect(resultOverTheWire('conversations.get', conversation)).toEqual(conversation);
    expect(resultOverTheWire('messages.list', [message])).toEqual([message]);
    expect(resultOverTheWire('prompts.list', [prompt])).toEqual([prompt]);
    expect(resultOverTheWire('conversations.get', conversation)?.createdAt).toBeInstanceOf(Date);
  });

  it('sends "none" as null and reads it as undefined', () => {
    expect(STORAGE_OPS['conversations.get'].result.toWire(undefined)).toBeNull();
    expect(resultOverTheWire('conversations.get', undefined)).toBeUndefined();
    expect(resultOverTheWire('messages.add', undefined)).toBeUndefined();
    expect(resultOverTheWire('conversations.rename', undefined)).toBeUndefined();
  });

  it('keeps the message id map of a fork', () => {
    const forked = { ...conversation, messageIds: new Map([[ID, OTHER]]) };
    const back = resultOverTheWire('conversations.fork', forked);
    expect(back.messageIds).toEqual(new Map([[ID, OTHER]]));
    expect(back.createdAt).toEqual(T1);
  });
});

describe('argument parsers', () => {
  it('reads each op that takes no args, and rejects a body that is not an object', () => {
    expect(STORAGE_OPS['conversations.listActive'].parse({})).toEqual({ ok: true, value: {} });
    expect(STORAGE_OPS['prompts.list'].parse([])).toEqual({
      ok: false,
      error: 'body is not valid',
    });
    expect(STORAGE_OPS['prompts.list'].parse(null).ok).toBe(false);
  });

  it('drops fields that the op does not know', () => {
    expect(overTheWire('conversations.get', { id: ID, extra: 1 } as never)).toEqual({
      ok: true,
      value: { id: ID },
    });
  });

  it('reads a message to add with its files', () => {
    const input = messageInput;
    const data = new Uint8Array([1, 2, 3]).buffer;
    const files = [
      { name: 'a.png', format: 'png', mediaType: 'image/png', size: 3, data },
      { name: 'b.pdf', format: 'pdf', mediaType: 'application/pdf', size: 9 },
    ];
    const result = overTheWire('messages.add', { input, files });
    expect(result).toEqual({ ok: true, value: { input, files } });
    if (result.ok) expectTypeOf(result.value).toEqualTypeOf<StorageParsedArgs<'messages.add'>>();
  });

  it('rejects a message with a bad field and names only the field', () => {
    const bad = (input: Record<string, unknown>) => {
      const rest = messageInput;
      return STORAGE_OPS['messages.add'].parse({
        input: {
          ...(STORAGE_OPS['messages.add'].toWire({ input: rest }) as { input: object }).input,
          ...input,
        },
      });
    };
    expect(bad({ conversationId: 'a b' })).toEqual({
      ok: false,
      error: 'conversationId is not valid',
    });
    expect(bad({ role: 'admin' })).toEqual({ ok: false, error: 'role is not valid' });
    expect(bad({ provider: 'nope' })).toEqual({ ok: false, error: 'provider is not valid' });
    expect(bad({ createdAt: '2026-12-01' })).toEqual({
      ok: false,
      error: 'createdAt is not valid',
    });
    expect(bad({ parts: [{ type: 'script' }] })).toEqual({
      ok: false,
      error: 'parts is not valid',
    });
    expect(bad({ attachments: [{ id: '../x' }] }).ok).toBe(false);
  });

  it('rejects too many files and too many bytes', () => {
    const input = messageInput;
    const small = { name: 'a', format: 'png', mediaType: 'image/png', size: 1 };
    const many = Array.from({ length: MAX_FILES_PER_MESSAGE + 1 }, () => small);
    expect(overTheWire('messages.add', { input, files: many })).toEqual({
      ok: false,
      error: 'files is too large',
      tooLarge: true,
    });
    const big = { ...small, data: new ArrayBuffer(MAX_FILE_BYTES + 1) };
    expect(overTheWire('messages.add', { input, files: [big] })).toEqual({
      ok: false,
      error: 'files.data is too large',
      tooLarge: true,
    });
  });

  it('reads the Kiro ops and checks the session id', () => {
    const session = {
      title: 'S',
      updatedAt: '2026-12-02T11:30:00.000Z',
      messages: [{ role: 'user' as const, content: 'hi' }],
      turns: 1,
      imagesLeftOut: 0,
      turnsLeftOut: 0,
    };
    const result = overTheWire('kiro.importSession', {
      sessionId: OTHER,
      session,
      fallbackModel: { id: 'auto', name: 'auto' },
    });
    expect(result.ok).toBe(true);
    expect(STORAGE_OPS['kiro.findBySession'].parse({ sessionId: 'x y' }).ok).toBe(false);
    expect(
      overTheWire('conversations.setKiroSession', { id: ID, kiro: conversation.kiro })
    ).toEqual({ ok: true, value: { id: ID, kiro: conversation.kiro } });
    expect(overTheWire('conversations.setKiroSession', { id: ID })).toEqual({
      ok: true,
      value: { id: ID },
    });
  });

  it('reads feedback and its removal', () => {
    expect(overTheWire('messages.setFeedback', { id: ID, feedback: null })).toEqual({
      ok: true,
      value: { id: ID, feedback: null },
    });
    expect(STORAGE_OPS['messages.setFeedback'].parse({ id: ID, feedback: 'meh' }).ok).toBe(false);
  });

  it('reads prompts to add with their dates', () => {
    expect(overTheWire('prompts.addMany', { prompts: [prompt] })).toEqual({
      ok: true,
      value: { prompts: [prompt] },
    });
  });
});

describe('import rows (design §4)', () => {
  it('keeps the good rows and skips each bad row with a reason', () => {
    const wire = STORAGE_OPS['import.batch'].toWire({
      conversations: [conversation, { ...conversation, id: 'bad id' }],
      messages: [message, { ...message, role: 'robot' as never }],
      files: [file(3)],
      prompts: [prompt],
    }) as Record<string, unknown[]>;
    // A file that is larger than the import sends
    wire.files.push({
      ...(wire.files[0] as object),
      data: bytesToBase64(new Uint8Array(IMPORT_FILE_MAX_BYTES + 1)),
    });
    const result = STORAGE_OPS['import.batch'].parse(JSON.parse(JSON.stringify(wire)));
    expect(result).toEqual({
      ok: true,
      value: {
        conversations: [conversation],
        messages: [message],
        files: [file(3)],
        prompts: [prompt],
        skipped: [
          { table: 'conversations', reason: 'id' },
          { table: 'messages', reason: 'invalid' },
          { table: 'files', reason: 'too-large' },
        ],
      },
    });
  });

  it('treats a missing table as empty and rejects a table that is not a list', () => {
    expect(STORAGE_OPS['import.batch'].parse({})).toEqual({
      ok: true,
      value: { conversations: [], messages: [], files: [], prompts: [], skipped: [] },
    });
    expect(STORAGE_OPS['import.batch'].parse({ messages: {} })).toEqual({
      ok: false,
      error: 'messages is not valid',
    });
  });

  it('sends one large file alone', () => {
    expect(overTheWire('import.file', { file: file(5) })).toEqual({
      ok: true,
      value: { conversations: [], messages: [], files: [file(5)], prompts: [], skipped: [] },
    });
  });
});

describe('types', () => {
  it('give the service shapes', () => {
    expectTypeOf<StorageResult<'conversations.get'>>().toEqualTypeOf<Conversation | undefined>();
    expectTypeOf<StorageResult<'messages.list'>>().toEqualTypeOf<Message[]>();
    expectTypeOf<StorageArgs<'messages.deleteFromSequence'>>().toEqualTypeOf<{
      conversationId: string;
      fromSequence: number;
    }>();
    expectTypeOf<StorageResult<'conversations.rename'>>().toEqualTypeOf<void>();
  });
});
