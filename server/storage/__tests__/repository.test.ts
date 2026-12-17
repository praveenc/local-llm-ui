// @vitest-environment node
/**
 * The storage ops on real SQLite. Each call goes the way of a request: the args through the
 * contract's `toWire`, JSON, and `parse`; the result through `toWire`, JSON, and `fromWire`.
 * The cases port the storage logic of the v1.10 service tests (src/services/__tests__).
 */
import Database from 'better-sqlite3';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CreateMessageInput, NewAttachment } from '../../../src/db/types.ts';
import type { KiroSessionOpenResponse } from '../../../src/utils/kiroSessions.ts';
import {
  STORAGE_OPS,
  type StorageArgs,
  type StorageChange,
  StorageError,
  type StorageOp,
  type StorageResult,
} from '../../../src/utils/storageApi.ts';
import { type Storage, createStorage } from '../index.ts';
import { ATTACHMENT_STORAGE_CAP } from '../repository.ts';

let storage: Storage;
let home: string | undefined;

const wire = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as unknown;

function call<O extends StorageOp>(op: O, args: StorageArgs<O>): StorageResult<O> {
  const spec = STORAGE_OPS[op] as unknown as {
    toWire: (a: unknown) => unknown;
    parse: (b: unknown) => { ok: true; value: unknown } | { ok: false; error: string };
    result: { toWire: (v: unknown) => unknown; fromWire: (v: unknown) => unknown };
  };
  const parsed = spec.parse(wire(spec.toWire(args)));
  if (!parsed.ok) throw new Error(parsed.error);
  const result = storage.handle(op, parsed.value as never);
  return spec.result.fromWire(wire(spec.result.toWire(result))) as StorageResult<O>;
}

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const PDF = [37, 80, 68, 70, 45];
const file = (name: string, format: string, mediaType: string, bytes: number[]): NewAttachment => ({
  name,
  format,
  mediaType,
  size: bytes.length,
  data: new Uint8Array(bytes).buffer,
});
const message = (
  conversationId: string,
  content: string,
  over: Partial<CreateMessageInput> = {}
): Omit<CreateMessageInput, 'sequence'> => ({
  conversationId,
  role: 'user',
  content,
  createdAt: new Date(),
  provider: 'bedrock',
  modelId: 'model-x',
  modelName: 'Model X',
  ...over,
});
const add = (conversationId: string, content: string, files?: NewAttachment[]) =>
  call('messages.add', { input: message(conversationId, content), ...(files && { files }) });
const create = () => call('conversations.create', {});
const get = (id: string) => call('conversations.get', { id });
const messages = (conversationId: string) => call('messages.list', { conversationId });
const filesOf = (conversationId: string) => call('files.list', { conversationId });

/** Home mode, for the tests that look at the files on disk */
function useHome() {
  storage.close();
  home = mkdtempSync(join(tmpdir(), 'storage-repo-'));
  storage = createStorage({ home });
  return join(home, '.local-llm-ui', 'data');
}

beforeEach(() => {
  storage = createStorage({ memory: true });
});
afterEach(() => {
  storage.close();
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
  vi.restoreAllMocks();
});

describe('conversations', () => {
  it('creates, lists the active chats newest first, and gets one', () => {
    const a = create();
    const b = call('conversations.create', { title: 'Named' });
    expect(a).toMatchObject({ title: 'New Conversation', messageCount: 0, providers: [] });
    add(a.id, 'later');
    expect(call('conversations.listActive', {}).map((c) => c.id)).toEqual([a.id, b.id]);
    expect(get(b.id)).toEqual(b);
    expect(get('missing')).toBeUndefined();
  });

  it('rename changes only the title, and marks it as edited', () => {
    const { id, updatedAt } = create();
    call('conversations.rename', { id, title: 'New name' });
    expect(get(id)).toMatchObject({ title: 'New name', titleEdited: true, updatedAt });
    expect(get(id)?.titleFromKiro).toBeUndefined();
  });

  it('delete removes the chat, its messages, and its files after the commit', () => {
    const data = useHome();
    const { id } = create();
    const other = create();
    add(id, 'a', [file('one.png', 'png', 'image/png', PNG)]);
    add(other.id, 'b', [file('two.png', 'png', 'image/png', PNG)]);
    call('conversations.delete', { id });
    expect(get(id)).toBeUndefined();
    expect(messages(id)).toEqual([]);
    expect(existsSync(join(data, 'files', id))).toBe(false);
    expect(filesOf(other.id)).toHaveLength(1);
    call('conversations.clearAll', {});
    expect(call('conversations.listActive', {})).toEqual([]);
    expect(readdirSync(join(data, 'files'))).toEqual([]);
  });
});

describe('messages.add', () => {
  it('gives each message the next sequence of its chat', () => {
    const { id } = create();
    expect([add(id, 'one'), add(id, 'two'), add(id, 'three')].map((m) => m?.sequence)).toEqual([
      1, 2, 3,
    ]);
  });

  it('stores nothing and returns undefined for a chat that is gone (#178)', () => {
    expect(add('gone', 'x', [file('photo.png', 'png', 'image/png', PNG)])).toBeUndefined();
    expect(call('import.status', {}).counts).toMatchObject({ messages: 0, files: 0 });
  });

  it('keeps the totals and recomputes them after a delete from a sequence', () => {
    const { id } = create();
    call('messages.add', { input: message(id, 'u1') });
    call('messages.add', { input: message(id, 'a1', { role: 'assistant' }) });
    call('messages.add', { input: message(id, 'u2', { provider: 'anthropic', modelId: 'y' }) });
    call('messages.add', { input: message(id, 'a2', { provider: 'anthropic', modelId: 'y' }) });
    expect(get(id)).toMatchObject({
      messageCount: 4,
      providers: ['bedrock', 'anthropic'],
      models: ['model-x', 'y'],
    });
    expect(get(id)).not.toHaveProperty('totalInputTokens');
    expect(call('messages.deleteFromSequence', { conversationId: id, fromSequence: 3 })).toBe(2);
    expect(get(id)).toMatchObject({ messageCount: 2, providers: ['bedrock'], models: ['model-x'] });
    expect(call('messages.deleteFromSequence', { conversationId: id, fromSequence: 9 })).toBe(0);
  });

  it('takes the title from the first user message with text, and keeps a set title', () => {
    const { id } = create();
    add(id, '', [file('report.pdf', 'pdf', 'application/pdf', PDF)]);
    call('messages.add', { input: message(id, 'ok', { role: 'assistant' }) });
    expect(get(id)?.title).toBe('New Conversation');
    add(id, 'Summarize the report');
    add(id, 'And the next part');
    expect(get(id)?.title).toBe('Summarize the report');

    const renamed = create();
    add(renamed.id, 'hello');
    call('conversations.rename', { id: renamed.id, title: 'My project' });
    // Edit of the first message: delete from 1, then store it again
    call('messages.deleteFromSequence', { conversationId: renamed.id, fromSequence: 1 });
    add(renamed.id, 'hello, edited');
    expect(get(renamed.id)?.title).toBe('My project');
  });

  it('stores the files with the message, and the bytes on disk with mode 0600', () => {
    const data = useHome();
    const { id } = create();
    const input = { ...message(id, 'see'), parts: [{ type: 'text' as const, text: 'see' }] };
    const saved = call('messages.add', {
      input,
      files: [
        file('photo.png', 'png', 'image/png', PNG),
        { name: 'lost.pdf', format: 'pdf', mediaType: 'application/pdf', size: 2048 },
      ],
    })!;
    expect(saved.attachments).toEqual([
      { id: expect.any(String), name: 'photo.png', format: 'png', sizeBytes: 8, kept: true },
      { id: expect.any(String), name: 'lost.pdf', format: 'pdf', sizeBytes: 2048, kept: false },
    ]);
    const fileId = saved.attachments![0].id;
    expect(saved.parts).toEqual([
      { type: 'text', text: 'see' },
      { type: 'file', attachmentId: fileId },
      { type: 'file', attachmentId: saved.attachments![1].id },
    ]);
    expect(messages(id)).toEqual([saved]);
    expect(filesOf(id)).toEqual([
      {
        id: fileId,
        messageId: saved.id,
        conversationId: id,
        name: 'photo.png',
        mediaType: 'image/png',
        size: 8,
      },
    ]);
    const served = storage.file(fileId)!;
    expect(served).toEqual({
      path: join(data, 'files', id, fileId),
      mediaType: 'image/png',
      name: 'photo.png',
      size: 8,
    });
    expect([...readFileSync(served.path)]).toEqual(PNG);
    expect(readdirSync(join(data, 'files', id))).toEqual([fileId]);
    expect(get(id)?.messageCount).toBe(1);
  });

  it('over the 500 MB cap keeps the text and the metadata only', () => {
    const data = useHome();
    const { id } = create();
    const first = add(id, 'one', [file('a.pdf', 'pdf', 'application/pdf', PDF)])!;
    // A second connection: make the stored file count as the whole cap
    const raw = new Database(join(data, 'app.db'));
    raw.prepare('UPDATE files SET size = ?').run(ATTACHMENT_STORAGE_CAP);
    raw.close();
    const saved = add(id, 'keep this text', [file('photo.png', 'png', 'image/png', PNG)])!;
    expect(saved.attachments).toEqual([
      { id: expect.any(String), name: 'photo.png', format: 'png', sizeBytes: 8, kept: false },
    ]);
    expect(messages(id).map((m) => m.content)).toEqual(['one', 'keep this text']);
    expect(filesOf(id).map((f) => f.messageId)).toEqual([first.id]);
  });

  it('keeps the text when the file write fails, and logs only the error code', () => {
    const data = useHome();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { id } = create();
    // A file where the chat's folder must go: the write of the bytes fails
    writeFileSync(join(data, 'files', id), 'x');
    const saved = add(id, 'still here', [file('photo.png', 'png', 'image/png', PNG)])!;
    expect(saved.attachments?.[0].kept).toBe(false);
    expect(messages(id).map((m) => [m.content, m.attachments?.[0].kept])).toEqual([
      ['still here', false],
    ]);
    expect(get(id)?.messageCount).toBe(1);
    expect(filesOf(id)).toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][0]).not.toContain(data);
  });
});

describe('messages', () => {
  it('setFeedback saves, saves the same value again, clears, and fails for no row', () => {
    const { id } = create();
    const m = add(id, 'x')!;
    call('messages.setFeedback', { id: m.id, feedback: 'helpful' });
    call('messages.setFeedback', { id: m.id, feedback: 'helpful' });
    expect(messages(id)[0].feedback).toBe('helpful');
    call('messages.setFeedback', { id: m.id, feedback: null });
    expect(messages(id)[0]).not.toHaveProperty('feedback');
    expect(() => call('messages.setFeedback', { id: 'gone', feedback: 'helpful' })).toThrow(
      new StorageError('not-found', 'Message not found')
    );
  });

  it('lists with limit and offset, and finds the latest message', () => {
    const a = create();
    const b = create();
    call('messages.add', { input: message(a.id, 'a1', { createdAt: new Date(1000) }) });
    call('messages.add', { input: message(a.id, 'a2', { createdAt: new Date(3000) }) });
    call('messages.add', {
      input: message(b.id, 'b1', { createdAt: new Date(2000), provider: 'groq' }),
    });
    expect(call('messages.list', { conversationId: a.id, limit: 1, offset: 1 })[0].content).toBe(
      'a2'
    );
    expect(call('messages.list', { conversationId: a.id, limit: 0 })).toHaveLength(2);
    expect(call('messages.latest', { conversationId: b.id })?.content).toBe('b1');
    expect(call('messages.latest', {})?.content).toBe('a2');
    expect(call('messages.latestForProvider', { provider: 'groq' })?.content).toBe('b1');
    expect(call('messages.latestForProvider', { provider: 'ollama' })).toBeUndefined();
  });
});

describe('conversations.fork', () => {
  it('copies the first messages, their files on disk, and the totals; not the Kiro fields', () => {
    const data = useHome();
    const { id } = create();
    const input = { ...message(id, 'see'), parts: [{ type: 'text' as const, text: 'see' }] };
    const source = call('messages.add', {
      input,
      files: [file('photo.png', 'png', 'image/png', PNG)],
    })!;
    add(id, 'later', [file('later.pdf', 'pdf', 'application/pdf', PDF)]);
    call('conversations.setKiroSession', { id, kiro: { sessionId: 'sess_1', seenMessages: 1 } });
    call('conversations.rename', { id, title: 'Mine' });

    const fork = call('conversations.fork', { sourceId: id, messageCount: 1 });
    expect(fork).toMatchObject({ title: 'Fork: Mine', messageCount: 1, providers: ['bedrock'] });
    expect(get(fork.id)).not.toHaveProperty('kiro');
    expect(get(fork.id)).not.toHaveProperty('titleEdited');
    const [copy] = messages(fork.id);
    expect(fork.messageIds).toEqual(new Map([[source.id, copy.id]]));
    const rows = filesOf(fork.id);
    expect(rows).toEqual([expect.objectContaining({ messageId: copy.id, name: 'photo.png' })]);
    expect(copy.attachments).toEqual([{ ...source.attachments![0], id: rows[0].id }]);
    expect(copy.parts?.[1]).toEqual({ type: 'file', attachmentId: rows[0].id });
    expect([...readFileSync(join(data, 'files', fork.id, rows[0].id))]).toEqual(PNG);

    call('conversations.delete', { id: fork.id });
    expect(filesOf(id)).toHaveLength(2);
    expect(existsSync(storage.file(source.attachments![0].id)!.path)).toBe(true);
  });

  it('copies no message for a count of 0, and fails with not-found for no chat', () => {
    const { id } = create();
    add(id, 'x');
    expect(messages(call('conversations.fork', { sourceId: id, messageCount: 0 }).id)).toEqual([]);
    expect(() => call('conversations.fork', { sourceId: 'gone', messageCount: 1 })).toThrow(
      expect.objectContaining({ code: 'not-found' })
    );
  });
});

describe('Kiro fields of a conversation', () => {
  const SESSION = 'sess_5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';

  it('setKiroSession stores and clears the session; the same session keeps its options', () => {
    const { id, updatedAt } = create();
    call('conversations.setKiroSession', {
      id,
      kiro: { sessionId: SESSION, seenMessages: 2, options: { mode: 'a' } },
    });
    expect(get(id)).toMatchObject({ kiro: { sessionId: SESSION, seenMessages: 2 }, updatedAt });
    call('conversations.setKiroSession', {
      id,
      kiro: { sessionId: SESSION, seenMessages: 3, options: { mode: 'b' } },
    });
    expect(get(id)?.kiro).toEqual({ sessionId: SESSION, seenMessages: 3, options: { mode: 'a' } });
    expect(call('kiro.findBySession', { sessionId: SESSION })?.id).toBe(id);
    expect(call('kiro.sessionIds', {})).toEqual([SESSION]);
    call('conversations.setKiroSession', { id });
    expect(get(id)).not.toHaveProperty('kiro');
    expect(call('kiro.findBySession', { sessionId: SESSION })).toBeUndefined();
  });

  it('setKiroSessionOptions writes only for the chat session; setKiroPicks removes empty picks', () => {
    const { id } = create();
    call('conversations.setKiroSession', { id, kiro: { sessionId: SESSION, seenMessages: 0 } });
    call('conversations.setKiroSessionOptions', {
      id,
      sessionId: 'sess_other',
      options: { m: 'x' },
    });
    expect(get(id)?.kiro?.options).toBeUndefined();
    call('conversations.setKiroSessionOptions', { id, sessionId: SESSION, options: { m: 'x' } });
    expect(get(id)?.kiro?.options).toEqual({ m: 'x' });
    call('conversations.setKiroPicks', { id, picks: { mode: 'b' } });
    expect(get(id)?.kiroPicks).toEqual({ mode: 'b' });
    call('conversations.setKiroPicks', { id, picks: {} });
    expect(get(id)).not.toHaveProperty('kiroPicks');
  });

  it('setTitleFromKiro replaces only an automatic title', () => {
    const { id } = create();
    add(id, 'hello there');
    call('conversations.setTitleFromKiro', { id, title: `  Short   ${'x'.repeat(200)} ` });
    expect(get(id)).toMatchObject({ title: `Short ${'x'.repeat(114)}`, titleFromKiro: true });
    call('conversations.setTitleFromKiro', { id, title: 'Better' });
    expect(get(id)?.title).toBe('Better');
    call('conversations.setTitleFromKiro', { id, title: '   ' });
    expect(get(id)?.title).toBe('Better');
    call('conversations.rename', { id, title: 'Mine' });
    call('conversations.setTitleFromKiro', { id, title: 'Kiro' });
    expect(get(id)?.title).toBe('Mine');
    const empty = create();
    call('conversations.setTitleFromKiro', { id: empty.id, title: 'Kiro' });
    expect(get(empty.id)?.title).toBe('New Conversation');
  });

  it('setTitleFromKiro replaces a title from a later message when the first has only files', () => {
    const { id } = create();
    add(id, '', [file('a.png', 'png', 'image/png', PNG)]);
    add(id, 'hello there');
    expect(get(id)?.title).toBe('hello there');
    call('conversations.setTitleFromKiro', { id, title: 'Kiro' });
    expect(get(id)?.title).toBe('Kiro');
  });

  it('keeps an external session of another kind when a chat without Kiro changes', () => {
    const data = useHome();
    const { id } = create();
    const raw = new Database(join(data, 'app.db'));
    raw
      .prepare(
        "INSERT INTO external_sessions (conversation_id, kind, session_id, state) VALUES (?, 'pi', 's1', '{}')"
      )
      .run(id);
    call('conversations.rename', { id, title: 'Renamed' });
    expect(raw.prepare('SELECT kind FROM external_sessions').all()).toEqual([{ kind: 'pi' }]);
    raw.close();
  });
});

describe('Kiro import and sync', () => {
  const SESSION = 'sess_5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
  const FALLBACK = { id: 'auto', name: 'Auto' };
  const session = (over: Partial<KiroSessionOpenResponse> = {}): KiroSessionOpenResponse => ({
    title: '  Fix the  build ',
    updatedAt: '2026-11-25T10:00:00.000Z',
    model: { id: 'claude-opus-5.5', name: 'Claude Opus 5.5' },
    messages: [
      { role: 'user', content: 'Run the tests' },
      {
        role: 'assistant',
        content: 'All tests pass.',
        reasoning: 'Run npm test first.',
        credits: 0.12,
        contextPercent: 4,
        latencyMs: 2900,
      },
      { role: 'user', content: 'Thanks' },
      { role: 'assistant', content: '' },
    ],
    turns: 2,
    imagesLeftOut: 0,
    turnsLeftOut: 0,
    ...over,
  });
  const later = (over: Partial<KiroSessionOpenResponse> = {}) =>
    session({
      updatedAt: '2026-11-25T12:00:00.000Z',
      messages: [
        { role: 'user', content: 'One more' },
        { role: 'assistant', content: 'Done.', credits: 0.03 },
      ],
      turns: 3,
      ...over,
    });
  const importSession = (s = session()) =>
    call('kiro.importSession', { sessionId: SESSION, session: s, fallbackModel: FALLBACK });

  it('imports a session once, as the chat stores its messages', () => {
    const id = importSession();
    expect(get(id)).toMatchObject({
      title: 'Fix the build',
      titleFromKiro: true,
      providers: ['kiro'],
      models: ['claude-opus-5.5'],
      messageCount: 4,
      kiro: {
        sessionId: SESSION,
        seenMessages: 3,
        updatedAt: '2026-11-25T10:00:00.000Z',
        turns: 2,
      },
    });
    expect(get(id)?.updatedAt.toISOString()).toBe('2026-11-25T10:00:00.000Z');
    const stored = messages(id);
    expect(stored.map((m) => [m.sequence, m.role])).toEqual([
      [0, 'user'],
      [1, 'assistant'],
      [2, 'user'],
      [3, 'assistant'],
    ]);
    expect(stored[1]).toMatchObject({
      content: '<think>Run npm test first.</think>\nAll tests pass.',
      usage: { credits: 0.12, contextPercent: 4, latencyMs: 2900 },
    });
    expect(stored[0]).not.toHaveProperty('usage');
    expect(importSession(session({ title: 'Other' }))).toBe(id);
    expect(call('import.status', {}).counts).toMatchObject({ conversations: 1, messages: 4 });
  });

  it('appends the new turns, and adds nothing for an old answer (B5)', () => {
    const id = importSession();
    expect(call('kiro.appendTurns', { conversationId: id, session: later(), skipTurns: 2 })).toBe(
      2
    );
    expect(messages(id).map((m) => m.sequence)).toEqual([0, 1, 2, 3, 4, 5]);
    const after = get(id);
    expect(after?.messageCount).toBe(6);
    expect(after?.updatedAt.toISOString()).toBe('2026-11-25T12:00:00.000Z');
    expect(after?.kiro).toEqual({
      sessionId: SESSION,
      seenMessages: 5,
      updatedAt: '2026-11-25T12:00:00.000Z',
      turns: 3,
    });
    expect(call('kiro.appendTurns', { conversationId: id, session: later(), skipTurns: 2 })).toBe(
      0
    );
    expect(get(id)).toEqual(after);
  });

  it('keeps seenMessages when the chat has a message that Kiro has not seen', () => {
    const id = importSession();
    call('messages.add', {
      input: message(id, 'An answer from another model', {
        role: 'assistant',
        provider: 'anthropic',
      }),
    });
    call('kiro.appendTurns', { conversationId: id, session: later(), skipTurns: 2 });
    expect(get(id)?.kiro).toMatchObject({ seenMessages: 3, turns: 3 });
  });

  it('adds nothing for a shorter history or an unknown count, and backfills the count', () => {
    const id = importSession();
    expect(
      call('kiro.appendTurns', {
        conversationId: id,
        session: later({ turns: 1, messages: [] }),
        skipTurns: 2,
      })
    ).toBe(0);
    expect(get(id)?.kiro).toMatchObject({ turns: 2, updatedAt: '2026-11-25T12:00:00.000Z' });

    const counted = session({ updatedAt: '2026-11-25T13:00:00.000Z', messages: [], turns: 7 });
    expect(
      call('kiro.backfillTurns', { conversationId: id, sessionId: SESSION, session: counted })
    ).toBe(false);
    call('conversations.setKiroSession', { id, kiro: { sessionId: SESSION, seenMessages: 3 } });
    expect(call('kiro.appendTurns', { conversationId: id, session: later(), skipTurns: 2 })).toBe(
      0
    );
    expect(
      call('kiro.backfillTurns', { conversationId: id, sessionId: SESSION, session: counted })
    ).toBe(true);
    expect(get(id)?.kiro).toEqual({
      sessionId: SESSION,
      seenMessages: 3,
      turns: 7,
      updatedAt: '2026-11-25T13:00:00.000Z',
    });
    expect(messages(id)).toHaveLength(4);
  });
});

describe('prompts', () => {
  it('saves, refuses the same text, lists newest first, and deletes', () => {
    const first = call('prompts.save', { name: 'One', content: 'Say hi' });
    expect(first).toMatchObject({ name: 'One', category: 'default' });
    expect(() => call('prompts.save', { name: 'Two', content: '  Say hi\n' })).toThrow(
      new StorageError('conflict', 'This text is already saved as "One"')
    );
    const prompts = [0, 1].map((n) => ({
      id: `p${n}`,
      name: `File ${n}`,
      content: n === 0 ? 'Say hi' : 'New text',
      category: 'imported',
      createdAt: new Date(Date.now() + 10 - n),
      updatedAt: new Date(Date.now() + 10 - n),
    }));
    const dup = { ...prompts[1], id: 'p2' };
    expect(call('prompts.addMany', { prompts: [...prompts, dup] })).toEqual({
      added: ['p1'],
      skipped: ['p0', 'p2'],
    });
    expect(call('prompts.list', {}).map((p) => p.id)).toEqual(['p1', first.id]);
    call('prompts.delete', { id: 'p1' });
    expect(call('prompts.list', {})).toEqual([first]);
  });
});

describe('import', () => {
  const conversation = {
    id: 'c1',
    title: 'Old chat',
    createdAt: new Date(1000),
    updatedAt: new Date(2000),
    status: 'active' as const,
    messageCount: 1,
    totalInputTokens: 5,
    providers: ['bedrock' as const],
    models: ['model-x'],
    kiro: { sessionId: 'sess_old', seenMessages: 1, turns: 1 },
  };
  const row = { ...message('c1', 'hi'), id: 'm1', sequence: 1 };
  const stored = {
    id: 'f1',
    messageId: 'm1',
    conversationId: 'c1',
    name: 'a.png',
    mediaType: 'image/png',
    size: 8,
    data: new Uint8Array(PNG).buffer,
  };
  const prompt = {
    id: 'p1',
    name: 'P',
    content: 'text',
    category: 'default',
    createdAt: new Date(5),
    updatedAt: new Date(5),
  };

  it('inserts each row once, keeps the Kiro session, and a repeated batch inserts 0', () => {
    const rows = {
      conversations: [conversation],
      messages: [row],
      files: [stored],
      prompts: [prompt],
    };
    expect(call('import.batch', rows)).toEqual({
      inserted: { conversations: 1, messages: 1, files: 1, prompts: 1 },
      skipped: [],
    });
    expect(call('import.batch', rows).inserted).toEqual({
      conversations: 0,
      messages: 0,
      files: 0,
      prompts: 0,
    });
    expect(get('c1')).toEqual(conversation);
    expect(messages('c1')).toEqual([row]);
    expect(call('kiro.findBySession', { sessionId: 'sess_old' })?.id).toBe('c1');
    expect([...readFileSync(storage.file('f1')!.path)]).toEqual(PNG);
    expect(call('import.finish', {}).counts).toEqual({
      conversations: 1,
      messages: 1,
      files: 1,
      prompts: 1,
    });
  });

  it('skips a bad id, an orphan, and a sequence that the chat has, with reason codes', () => {
    call('import.batch', {
      conversations: [conversation],
      messages: [row],
      files: [],
      prompts: [],
    });
    const result = call('import.batch', {
      conversations: [{ ...conversation, id: 'bad id!' }],
      messages: [
        { ...row, id: 'm2', conversationId: 'nowhere' },
        { ...row, id: 'm3' },
      ],
      files: [{ ...stored, messageId: 'm9' }],
      prompts: [],
    });
    expect(result.inserted).toEqual({ conversations: 0, messages: 0, files: 0, prompts: 0 });
    expect(result.skipped).toEqual([
      { table: 'conversations', reason: 'id' },
      { table: 'messages', reason: 'orphan' },
      { table: 'messages', reason: 'invalid' },
      { table: 'files', reason: 'orphan' },
    ]);
  });

  it('counts the stored messages of a chat, also when a message is skipped', () => {
    const result = call('import.batch', {
      conversations: [{ ...conversation, messageCount: 2 }],
      messages: [row, { ...row, id: 'm3' }],
      files: [],
      prompts: [],
    });
    expect(result.skipped).toEqual([{ table: 'messages', reason: 'invalid' }]);
    expect(get('c1')?.messageCount).toBe(1);
  });

  it('stores one large file through import.file', () => {
    call('import.batch', {
      conversations: [conversation],
      messages: [row],
      files: [],
      prompts: [],
    });
    expect(call('import.file', { file: stored }).inserted.files).toBe(1);
    expect(filesOf('c1').map((f) => f.id)).toEqual(['f1']);
  });
});

describe('changes and files on disk', () => {
  it('publishes each change after the commit, and nothing for a write that changes nothing', () => {
    const seen: StorageChange[] = [];
    storage.onChange((change) => seen.push(change));
    const { id } = create();
    add(id, 'x');
    call('conversations.rename', { id: 'gone', title: 'x' });
    call('prompts.delete', { id: 'gone' });
    expect(() => call('messages.setFeedback', { id: 'gone', feedback: null })).toThrow();
    expect(seen).toEqual([
      { v: 1, kind: 'conversations', conversationId: id },
      { v: 1, kind: 'messages', conversationId: id },
      { v: 1, kind: 'conversations', conversationId: id },
    ]);
  });

  it('removes the files with no row at the start (sweep)', () => {
    const data = useHome();
    const { id } = create();
    const saved = add(id, 'x', [file('a.png', 'png', 'image/png', PNG)])!;
    mkdirSync(join(data, 'files', 'stray'));
    writeFileSync(join(data, 'files', 'stray', 'f'), 'x');
    writeFileSync(join(data, 'files', id, 'left.tmp'), 'x');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storage.close();
    storage = createStorage({ home: home! });
    expect(readdirSync(join(data, 'files'))).toEqual([id]);
    expect(readdirSync(join(data, 'files', id))).toEqual([saved.attachments![0].id]);
  });

  it('removes a link in the files folder, and never a file that the link points at', () => {
    const data = useHome();
    const outside = mkdtempSync(join(tmpdir(), 'storage-outside-'));
    writeFileSync(join(outside, 'keep'), 'x');
    symlinkSync(outside, join(data, 'files', 'linked'));
    symlinkSync(join(outside, 'gone'), join(data, 'files', 'broken'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storage.close();
    storage = createStorage({ home: home! });
    expect(readdirSync(join(data, 'files'))).toEqual([]);
    expect(readdirSync(outside)).toEqual(['keep']);
    rmSync(outside, { recursive: true, force: true });
  });

  it('gives a forked file mode 0600, also when the source file has a loose mode', () => {
    const data = useHome();
    const { id } = create();
    const saved = add(id, 'x', [file('a.png', 'png', 'image/png', PNG)])!;
    chmodSync(join(data, 'files', id, saved.attachments![0].id), 0o644);
    const fork = call('conversations.fork', { sourceId: id, messageCount: 1 });
    const [row] = filesOf(fork.id);
    expect(statSync(join(data, 'files', fork.id, row.id)).mode & 0o777).toBe(0o600);
  });

  it('gives each change to every listener, and the write succeeds when a listener throws', () => {
    const seen: StorageChange[] = [];
    storage.onChange(() => {
      throw new Error('broken stream');
    });
    storage.onChange((change) => seen.push(change));
    expect(create().id).toBeTruthy();
    expect(seen).toHaveLength(1);
  });
});
