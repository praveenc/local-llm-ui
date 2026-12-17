/**
 * One handler for each storage operation (design 0002, section 5). `createStorage` runs each
 * handler in one `db.transaction()`. The handlers keep the logic of the IndexedDB services of
 * v1.10 (`conversationService`, `promptsService`, `kiroImport`): each guard and edge case stays.
 * Rows map to the types of `src/db/types.ts`; the args come from the parsers of `storageApi.ts`.
 */
import type { Database } from 'better-sqlite3';
import { randomUUID } from 'crypto';

import type {
  Conversation,
  KiroConversationSession,
  Message,
  MessageAttachment,
  SavedPrompt,
} from '../../src/db/types.ts';
import { getTextContent, toUIMessages } from '../../src/types/ai-messages.ts';
import {
  type KiroImportedMessage,
  type KiroSessionOpenResponse,
  countTextMessages,
  seenAfterSync,
} from '../../src/utils/kiroSessions.ts';
import { snapshotValues } from '../../src/utils/sessionOptions.ts';
import {
  type FileMeta,
  type ImportCounts,
  type ImportSkip,
  type KiroModelRef,
  type ParsedImportRows,
  type StorageChangeKind,
  StorageError,
  type StorageOp,
  type StorageParsedArgs,
  type StorageResult,
} from '../../src/utils/storageApi.ts';
import { errorCode } from '../private-files.ts';
import type { FileStore } from './files.ts';

/** What a handler tells the transaction around it */
export interface OpContext {
  /** A change to publish after the commit (D2-5) */
  changed(kind: StorageChangeKind, conversationId?: string): void;
  /** Work for after the commit: removing files */
  afterCommit(run: () => void): void;
  /** A file that this op wrote: it is removed when the op fails */
  wrote(path: string): void;
}

export type Handlers = {
  [O in StorageOp]: (args: StorageParsedArgs<O>, ctx: OpContext) => StorageResult<O>;
};

/** The title of a chat before its first message with text */
const DEFAULT_TITLE = 'New Conversation';
/** The longest title that Kiro may set */
const KIRO_TITLE_MAX = 120;
/** The most bytes that the stored files of all chats may take (D-H) */
export const ATTACHMENT_STORAGE_CAP = 500 * 1024 * 1024;
/** Kiro's own choice of model, for a session whose model Kiro does not say */
const KIRO_AUTO_MODEL: KiroModelRef = { id: 'auto', name: 'auto' };

const generateTitle = (content: string, maxLength = 50): string => {
  const cleaned = content.trim().replace(/\s+/g, ' ');
  if (cleaned.length <= maxLength) return cleaned;
  return cleaned.substring(0, maxLength - 3) + '...';
};

const totalsOf = (
  messages: Message[]
): Pick<Conversation, 'messageCount' | 'providers' | 'models'> => ({
  messageCount: messages.length,
  providers: [...new Set(messages.map((m) => m.provider))],
  models: [...new Set(messages.map((m) => m.modelId))],
});

// --- rows ---

type Row = Record<string, unknown>;

const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
const fromJson = <T>(value: unknown): T | undefined =>
  typeof value === 'string' ? (JSON.parse(value) as T) : undefined;
const orUndefined = <T>(value: T | null): T | undefined => value ?? undefined;
/** The object without its undefined fields, as IndexedDB returned a row */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

const CONVERSATION_SELECT = `SELECT c.*, e.session_id AS kiro_session, e.state AS kiro_state
  FROM conversations c LEFT JOIN external_sessions e ON e.conversation_id = c.id AND e.kind = 'kiro'`;

function toConversation(row: Row): Conversation {
  const legacy = fromJson<Pick<Conversation, 'totalInputTokens' | 'totalOutputTokens'>>(row.legacy);
  const kiro =
    typeof row.kiro_session === 'string'
      ? ({
          sessionId: row.kiro_session,
          ...fromJson<Omit<KiroConversationSession, 'sessionId'>>(row.kiro_state),
        } as KiroConversationSession)
      : undefined;
  return defined({
    id: row.id as string,
    title: row.title as string,
    createdAt: new Date(row.created_at as number),
    updatedAt: new Date(row.updated_at as number),
    status: row.status as Conversation['status'],
    messageCount: row.message_count as number,
    ...legacy,
    providers: fromJson<Conversation['providers']>(row.providers) ?? [],
    models: fromJson<string[]>(row.models) ?? [],
    kiro,
    titleEdited: row.title_edited ? true : undefined,
    titleFromKiro: row.title_from_kiro ? true : undefined,
    kiroPicks: fromJson<Conversation['kiroPicks']>(row.kiro_picks),
  });
}

const conversationColumns = (c: Conversation) => ({
  id: c.id,
  title: c.title,
  created_at: c.createdAt.getTime(),
  updated_at: c.updatedAt.getTime(),
  status: c.status,
  message_count: c.messageCount,
  providers: JSON.stringify(c.providers),
  models: JSON.stringify(c.models),
  title_edited: c.titleEdited ? 1 : 0,
  title_from_kiro: c.titleFromKiro ? 1 : 0,
  kiro_picks: json(c.kiroPicks),
  legacy:
    c.totalInputTokens === undefined && c.totalOutputTokens === undefined
      ? null
      : JSON.stringify(
          defined({ totalInputTokens: c.totalInputTokens, totalOutputTokens: c.totalOutputTokens })
        ),
});

/** The session without its id, which has its own column (JSON leaves out undefined) */
const kiroState = (kiro: KiroConversationSession) =>
  JSON.stringify({ ...kiro, sessionId: undefined });

function toMessage(row: Row): Message {
  return defined({
    id: row.id as string,
    conversationId: row.conversation_id as string,
    role: row.role as Message['role'],
    content: row.content as string,
    sequence: row.sequence as number,
    createdAt: new Date(row.created_at as number),
    provider: row.provider as Message['provider'],
    modelId: row.model_id as string,
    modelName: row.model_name as string,
    parameters: fromJson<Message['parameters']>(row.parameters),
    usage: fromJson<Message['usage']>(row.usage),
    toolCalls: fromJson<Message['toolCalls']>(row.tool_calls),
    reasoningMs: orUndefined(row.reasoning_ms as number | null),
    attachments: fromJson<Message['attachments']>(row.attachments),
    filesNotResent: orUndefined(row.files_not_resent as number | null),
    endedAs: orUndefined(row.ended_as as Message['endedAs'] | null),
    feedback: orUndefined(row.feedback as Message['feedback'] | null),
    parts: fromJson<Message['parts']>(row.parts),
    partsVersion: orUndefined(row.parts_version as 1 | null),
  });
}

const messageColumns = (m: Message) => ({
  id: m.id,
  conversation_id: m.conversationId,
  sequence: m.sequence,
  role: m.role,
  created_at: m.createdAt.getTime(),
  provider: m.provider,
  model_id: m.modelId,
  model_name: m.modelName,
  content: m.content,
  tool_calls: json(m.toolCalls),
  parts: json(m.parts),
  parts_version: m.partsVersion ?? null,
  parameters: json(m.parameters),
  usage: json(m.usage),
  reasoning_ms: m.reasoningMs ?? null,
  attachments: json(m.attachments),
  files_not_resent: m.filesNotResent ?? null,
  ended_as: m.endedAs ?? null,
  feedback: m.feedback ?? null,
});

const toFileMeta = (row: Row): FileMeta => ({
  id: row.id as string,
  messageId: row.message_id as string,
  conversationId: row.conversation_id as string,
  name: row.name as string,
  mediaType: row.media_type as string,
  size: row.size as number,
});

const toPrompt = (row: Row): SavedPrompt => ({
  id: row.id as string,
  name: row.name as string,
  content: row.content as string,
  category: row.category as string,
  createdAt: new Date(row.created_at as number),
  updatedAt: new Date(row.updated_at as number),
});

const promptColumns = (p: SavedPrompt) => ({
  id: p.id,
  name: p.name,
  content: p.content,
  category: p.category,
  created_at: p.createdAt.getTime(),
  updated_at: p.updatedAt.getTime(),
});

/** The columns as named parameters: `(a, b)` and `(@a, @b)` */
const insertSql = (table: string, columns: Record<string, unknown>, verb = 'INSERT') => {
  const names = Object.keys(columns);
  return `${verb} INTO ${table} (${names.join(', ')}) VALUES (${names.map((n) => '@' + n).join(', ')})`;
};

// --- Kiro (as kiroImport.ts) ---

function cleanKiroTitle(title: string): string {
  const cleaned = title.trim().replace(/\s+/g, ' ').slice(0, KIRO_TITLE_MAX);
  return cleaned || 'Kiro session';
}

const sessionValues = (session: KiroSessionOpenResponse) =>
  session.sessionOptions ? { options: snapshotValues(session.sessionOptions) } : {};

/** Stored as `useChat` stores a reply: the thinking in `<think>` tags before the text */
const kiroContent = (message: KiroImportedMessage): string =>
  message.role === 'assistant' && message.reasoning
    ? `<think>${message.reasoning}</think>\n${message.content}`
    : message.content;

function kiroUsage(message: KiroImportedMessage): Message['usage'] {
  if (message.role !== 'assistant') return undefined;
  const usage = defined({
    credits: message.credits,
    contextPercent: message.contextPercent,
    latencyMs: message.latencyMs,
  });
  return Object.keys(usage).length > 0 ? usage : undefined;
}

const kiroMessages = (
  conversationId: string,
  messages: readonly KiroImportedMessage[],
  firstSequence: number,
  model: KiroModelRef,
  createdAt: Date
): Message[] =>
  messages.map((message, index) =>
    defined({
      id: randomUUID(),
      conversationId,
      role: message.role,
      content: kiroContent(message),
      sequence: firstSequence + index,
      createdAt,
      provider: 'kiro' as const,
      modelId: model.id,
      modelName: model.name,
      usage: kiroUsage(message),
      toolCalls: message.toolCalls?.length ? message.toolCalls : undefined,
    })
  );

// --- the handlers ---

export function createRepository(db: Database, files: FileStore): Handlers {
  const getConversation = (id: string): Conversation | undefined => {
    const row = db.prepare(`${CONVERSATION_SELECT} WHERE c.id = ?`).get(id) as Row | undefined;
    return row && toConversation(row);
  };
  const insertConversation = (c: Conversation, verb = 'INSERT') => {
    const columns = conversationColumns(c);
    return db.prepare(insertSql('conversations', columns, verb)).run(columns).changes;
  };
  const saveKiro = (id: string, kiro: KiroConversationSession | undefined) => {
    if (!kiro) {
      db.prepare("DELETE FROM external_sessions WHERE conversation_id = ? AND kind = 'kiro'").run(
        id
      );
      return;
    }
    db.prepare(
      `INSERT INTO external_sessions (conversation_id, kind, session_id, state)
       VALUES (?, 'kiro', ?, ?)
       ON CONFLICT (conversation_id) DO UPDATE
         SET kind = excluded.kind, session_id = excluded.session_id, state = excluded.state`
    ).run(id, kiro.sessionId, kiroState(kiro));
  };
  /** Writes every field of a stored conversation, as Dexie's `update` with the merged row */
  const putConversation = (c: Conversation) => {
    const { id, ...columns } = conversationColumns(c);
    const set = Object.keys(columns).map((n) => `${n} = @${n}`);
    db.prepare(`UPDATE conversations SET ${set.join(', ')} WHERE id = @id`).run({ id, ...columns });
    saveKiro(id, c.kiro);
  };
  const update = (id: string, patch: Partial<Conversation>): boolean => {
    const stored = getConversation(id);
    if (!stored) return false;
    putConversation({ ...stored, ...patch });
    return true;
  };

  const insertMessage = (m: Message, verb = 'INSERT') => {
    const columns = messageColumns(m);
    return db.prepare(insertSql('messages', columns, verb)).run(columns).changes;
  };
  const getMessages = (conversationId: string, limit = -1, offset = 0): Message[] =>
    (
      db
        .prepare(
          'SELECT * FROM messages WHERE conversation_id = ? ORDER BY sequence LIMIT ? OFFSET ?'
        )
        .all(conversationId, limit, offset) as Row[]
    ).map(toMessage);
  const lastMessage = (conversationId: string): Message | undefined => {
    const row = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY sequence DESC LIMIT 1')
      .get(conversationId) as Row | undefined;
    return row && toMessage(row);
  };
  const filePaths = (where: string, ...params: unknown[]): string[] =>
    (
      db.prepare(`SELECT id, conversation_id FROM files WHERE ${where}`).all(...params) as Row[]
    ).map((row) => files.path(row.conversation_id as string, row.id as string));
  const writeFile = (
    ctx: OpContext,
    row: FileMeta & { data: ArrayBuffer },
    written?: string[]
  ): void => {
    const sha256 = files.write(row.conversationId, row.id, row.data);
    const path = files.path(row.conversationId, row.id);
    ctx.wrote(path);
    written?.push(path);
    db.prepare(
      `INSERT INTO files (id, message_id, conversation_id, name, media_type, size, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(row.id, row.messageId, row.conversationId, row.name, row.mediaType, row.size, sha256);
  };

  /** Count a new message in its conversation's totals (as `addToTotals`) */
  const addToTotals = (input: Message): void => {
    const conversation = getConversation(input.conversationId);
    if (!conversation) return;
    const updates: Partial<Conversation> = {
      updatedAt: new Date(),
      messageCount: conversation.messageCount + 1,
    };
    // The title comes from the first user message with text. A message with only files has no
    // text: the chat keeps its title until a later message has text.
    if (input.role === 'user' && input.content.trim()) {
      if (conversation.messageCount === 0) {
        // Edit of the first message deletes all rows first. Keep a title that the user or Kiro set.
        if (conversation.titleEdited !== true && conversation.titleFromKiro !== true) {
          updates.title = generateTitle(input.content);
        }
      } else if (
        conversation.title === DEFAULT_TITLE &&
        conversation.titleEdited !== true &&
        conversation.titleFromKiro !== true
      ) {
        const hadText = getMessages(input.conversationId).some(
          (m) => m.role === 'user' && m.sequence < input.sequence && m.content.trim().length > 0
        );
        if (!hadText) updates.title = generateTitle(input.content);
      }
    }
    if (!conversation.providers.includes(input.provider)) {
      updates.providers = [...conversation.providers, input.provider];
    }
    if (!conversation.models.includes(input.modelId)) {
      updates.models = [...conversation.models, input.modelId];
    }
    putConversation({ ...conversation, ...updates });
  };

  const counts = (): ImportCounts => {
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return {
      conversations: count('conversations'),
      messages: count('messages'),
      files: count('files'),
      prompts: count('saved_prompts'),
    };
  };
  const exists = (table: string, id: string) =>
    db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;

  /** One saved prompt for one text (the Save Prompt dialog says this before Save) */
  const promptWithText = (content: string): SavedPrompt | undefined =>
    (db.prepare('SELECT * FROM saved_prompts').all() as Row[])
      .map(toPrompt)
      .find((p) => p.content.trim() === content.trim());

  const importRows = (rows: ParsedImportRows, ctx: OpContext) => {
    const inserted: ImportCounts = { conversations: 0, messages: 0, files: 0, prompts: 0 };
    const skipped: ImportSkip[] = [...rows.skipped];
    /** The chats whose message count can differ from their rows now */
    const recount = new Set<string>();
    for (const c of rows.conversations) {
      if (exists('conversations', c.id)) continue;
      inserted.conversations += insertConversation(c);
      recount.add(c.id);
      // A session that another chat holds stays with that chat
      if (c.kiro) {
        db.prepare(
          `INSERT OR IGNORE INTO external_sessions (conversation_id, kind, session_id, state)
           VALUES (?, 'kiro', ?, ?)`
        ).run(c.id, c.kiro.sessionId, kiroState(c.kiro));
      }
    }
    for (const m of rows.messages) {
      if (exists('messages', m.id)) continue;
      if (!exists('conversations', m.conversationId)) {
        skipped.push({ table: 'messages', reason: 'orphan' });
        continue;
      }
      recount.add(m.conversationId);
      // Another row with the same sequence in the chat
      const added = insertMessage(m, 'INSERT OR IGNORE');
      if (added === 0) skipped.push({ table: 'messages', reason: 'invalid' });
      inserted.messages += added;
    }
    for (const f of rows.files) {
      if (exists('files', f.id)) continue;
      const owner = db
        .prepare('SELECT conversation_id FROM messages WHERE id = ?')
        .get(f.messageId) as Row | undefined;
      if (owner?.conversation_id !== f.conversationId) {
        skipped.push({ table: 'files', reason: 'orphan' });
        continue;
      }
      writeFile(ctx, { ...f, size: f.data.byteLength });
      inserted.files++;
    }
    for (const p of rows.prompts) {
      inserted.prompts += db
        .prepare(insertSql('saved_prompts', promptColumns(p), 'INSERT OR IGNORE'))
        .run(promptColumns(p)).changes;
    }
    // The stored count follows the rows, also when a message was skipped
    const count = db.prepare(
      'UPDATE conversations SET message_count = (SELECT COUNT(*) FROM messages WHERE conversation_id = @id) WHERE id = @id'
    );
    for (const id of recount) count.run({ id });
    if (inserted.conversations + inserted.messages + inserted.files > 0) {
      ctx.changed('conversations');
      ctx.changed('messages');
    }
    if (inserted.prompts > 0) ctx.changed('prompts');
    return { inserted, skipped };
  };

  return {
    'conversations.listActive': () =>
      (
        db
          .prepare(
            `${CONVERSATION_SELECT} WHERE c.status = 'active' ORDER BY c.updated_at DESC, c.id DESC`
          )
          .all() as Row[]
      ).map(toConversation),

    'conversations.get': ({ id }) => getConversation(id),

    'conversations.create': ({ title }, ctx) => {
      const now = new Date();
      const conversation: Conversation = {
        id: randomUUID(),
        title: title || DEFAULT_TITLE,
        createdAt: now,
        updatedAt: now,
        status: 'active',
        messageCount: 0,
        providers: [],
        models: [],
      };
      insertConversation(conversation);
      ctx.changed('conversations', conversation.id);
      return conversation;
    },

    // Only the title: updatedAt stays, so a renamed chat keeps its place in the date groups
    'conversations.rename': ({ id, title }, ctx) => {
      if (update(id, { title, titleEdited: true, titleFromKiro: false })) {
        ctx.changed('conversations', id);
      }
    },

    'conversations.delete': ({ id }, ctx) => {
      if (db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes === 0) return;
      ctx.afterCommit(() => files.removeConversation(id));
      ctx.changed('conversations', id);
      ctx.changed('messages', id);
    },

    // For the same session, the stored option values stay: only setKiroSessionOptions changes them
    'conversations.setKiroSession': ({ id, kiro }, ctx) => {
      const stored = getConversation(id)?.kiro;
      const next = kiro && { ...kiro };
      if (next) {
        delete next.options;
        const options =
          stored?.sessionId === next.sessionId && stored.options ? stored.options : kiro?.options;
        if (options) next.options = options;
      }
      if (update(id, { kiro: next })) ctx.changed('conversations', id);
    },

    // Ignored when the chat holds another session now
    'conversations.setKiroSessionOptions': ({ id, sessionId, options }, ctx) => {
      const kiro = getConversation(id)?.kiro;
      if (kiro?.sessionId !== sessionId) return;
      update(id, { kiro: { ...kiro, options } });
      ctx.changed('conversations', id);
    },

    // Writes nothing when the stored picks are the same, or the chat does not exist
    'conversations.setKiroPicks': ({ id, picks }, ctx) => {
      const next = picks && Object.keys(picks).length ? { ...picks } : undefined;
      const conversation = getConversation(id);
      if (!conversation) return;
      if (JSON.stringify(conversation.kiroPicks) === JSON.stringify(next)) return;
      putConversation({ ...conversation, kiroPicks: next });
      ctx.changed('conversations', id);
    },

    // Kiro's title replaces only an automatic title (from the first user message, or Kiro's own)
    'conversations.setTitleFromKiro': ({ id, title }, ctx) => {
      const cleaned = title.trim().replace(/\s+/g, ' ').slice(0, KIRO_TITLE_MAX);
      if (!cleaned) return;
      const conversation = getConversation(id);
      if (!conversation || conversation.titleEdited === true) return;
      // As addToTotals: the title comes from the first user message with text
      const firstUser = getMessages(id).find((m) => m.role === 'user' && m.content.trim());
      const automatic = !!firstUser && conversation.title === generateTitle(firstUser.content);
      if (!automatic && conversation.titleFromKiro !== true) return;
      putConversation({ ...conversation, title: cleaned, titleFromKiro: true });
      ctx.changed('conversations', id);
    },

    // A copy of the first `messageCount` messages and their files; the source does not change
    'conversations.fork': ({ sourceId, messageCount }, ctx) => {
      const source = getConversation(sourceId);
      if (!source) throw new StorageError('not-found', 'The conversation does not exist');
      // A limit of 0 means no limit in getMessages: a fork of no rows copies none
      const sourceMessages = messageCount > 0 ? getMessages(sourceId, messageCount) : [];
      const now = new Date();
      const conversation: Conversation = {
        id: randomUUID(),
        title: generateTitle(`Fork: ${source.title}`),
        createdAt: now,
        updatedAt: now,
        status: 'active',
        ...totalsOf(sourceMessages),
        // No `kiro`: two chats must not share one Kiro session (D12)
      };
      const messageIds = new Map(sourceMessages.map((m) => [m.id, randomUUID()]));
      const sourceRows = (
        db
          .prepare('SELECT * FROM files WHERE conversation_id = ? ORDER BY id')
          .all(sourceId) as Row[]
      )
        .map((row) => ({ ...toFileMeta(row), sha256: row.sha256 as string }))
        .filter((row) => messageIds.has(row.messageId));
      const rowIds = new Map(sourceRows.map((row) => [row.id, randomUUID()]));

      insertConversation(conversation);
      for (const m of sourceMessages) {
        insertMessage({
          ...m,
          id: messageIds.get(m.id)!,
          conversationId: conversation.id,
          ...(m.attachments && {
            attachments: m.attachments.map((a) => ({ ...a, id: rowIds.get(a.id) ?? a.id })),
          }),
          ...(m.parts && {
            parts: m.parts.map((p) =>
              p.type === 'file'
                ? { ...p, attachmentId: rowIds.get(p.attachmentId) ?? p.attachmentId }
                : p
            ),
          }),
        });
      }
      for (const row of sourceRows) {
        const copy = { conversationId: conversation.id, id: rowIds.get(row.id)! };
        files.copy(row, copy);
        ctx.wrote(files.path(copy.conversationId, copy.id));
        db.prepare(
          `INSERT INTO files (id, message_id, conversation_id, name, media_type, size, sha256)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          copy.id,
          messageIds.get(row.messageId)!,
          copy.conversationId,
          row.name,
          row.mediaType,
          row.size,
          row.sha256
        );
      }
      ctx.changed('conversations', conversation.id);
      ctx.changed('messages', conversation.id);
      return { ...conversation, messageIds };
    },

    'conversations.clearAll': (_args, ctx) => {
      db.prepare('DELETE FROM conversations').run();
      ctx.afterCommit(() => files.removeAll());
      ctx.changed('conversations');
      ctx.changed('messages');
    },

    'kiro.findBySession': ({ sessionId }) => {
      const row = db.prepare(`${CONVERSATION_SELECT} WHERE e.session_id = ?`).get(sessionId) as
        Row | undefined;
      return row && toConversation(row);
    },

    'kiro.sessionIds': () =>
      (
        db
          .prepare(
            "SELECT session_id FROM external_sessions WHERE kind = 'kiro' ORDER BY session_id"
          )
          .all() as Row[]
      ).map((row) => row.session_id as string),

    // A chat that holds the session already (a second click, or another tab) is returned as it is
    'kiro.importSession': ({ sessionId, session, fallbackModel }, ctx) => {
      const existing = db
        .prepare(
          "SELECT conversation_id FROM external_sessions WHERE kind = 'kiro' AND session_id = ?"
        )
        .get(sessionId) as Row | undefined;
      if (existing) return existing.conversation_id as string;

      const model = session.model ?? fallbackModel;
      const updatedAt = new Date(session.updatedAt);
      const id = randomUUID();
      const messages = kiroMessages(id, session.messages, 0, model, updatedAt);
      insertConversation({
        id,
        title: cleanKiroTitle(session.title),
        createdAt: updatedAt,
        updatedAt,
        status: 'active',
        messageCount: messages.length,
        providers: ['kiro'],
        models: [model.id],
        titleFromKiro: true,
      });
      // Kiro has seen every imported message: the next prompt sends only the new one
      saveKiro(id, {
        sessionId,
        seenMessages: countTextMessages(session.messages),
        updatedAt: session.updatedAt,
        turns: session.turns,
        ...sessionValues(session),
      });
      for (const m of messages) insertMessage(m);
      ctx.changed('conversations', id);
      ctx.changed('messages', id);
      return id;
    },

    // The turns after the stored `kiro.turns`; an old answer (skipTurns differs) adds nothing
    'kiro.appendTurns': ({ conversationId, session, skipTurns }, ctx) => {
      const conversation = getConversation(conversationId);
      const kiro = conversation?.kiro;
      if (!conversation || !kiro || kiro.turns === undefined) return 0;
      if (kiro.turns !== skipTurns) return 0;
      ctx.changed('conversations', conversationId);

      if (session.turns <= kiro.turns || session.messages.length === 0) {
        // Nothing new, or a shorter history: keep the chat as it is and remember Kiro's time
        putConversation({
          ...conversation,
          kiro: { ...kiro, updatedAt: session.updatedAt, ...sessionValues(session) },
        });
        return 0;
      }

      const stored = getMessages(conversationId);
      const last = stored[stored.length - 1];
      const model =
        session.model ?? (last ? { id: last.modelId, name: last.modelName } : KIRO_AUTO_MODEL);
      const kiroTime = new Date(session.updatedAt);
      const added = kiroMessages(
        conversationId,
        session.messages,
        (last?.sequence ?? -1) + 1,
        model,
        kiroTime
      );
      for (const m of added) insertMessage(m);

      // The messages with text, counted as the chat counts its history for Kiro
      const textMessages = toUIMessages(stored).filter(
        (m) => m.role !== 'system' && getTextContent(m).trim().length > 0
      ).length;
      putConversation({
        ...conversation,
        messageCount: conversation.messageCount + added.length,
        updatedAt: kiroTime > conversation.updatedAt ? kiroTime : conversation.updatedAt,
        ...(!conversation.models.includes(model.id) && {
          models: [...conversation.models, model.id],
        }),
        ...(!conversation.providers.includes('kiro') && {
          providers: [...conversation.providers, 'kiro' as const],
        }),
        kiro: {
          ...kiro,
          seenMessages: seenAfterSync(kiro.seenMessages, textMessages, session.messages),
          updatedAt: session.updatedAt,
          turns: session.turns,
          ...sessionValues(session),
        },
      });
      ctx.changed('messages', conversationId);
      return added.length;
    },

    // Stores the turn count of a chat that has none (D24, K11); adds no message
    'kiro.backfillTurns': ({ conversationId, sessionId, session }, ctx) => {
      const kiro = getConversation(conversationId)?.kiro;
      if (!kiro || kiro.sessionId !== sessionId || kiro.turns !== undefined) return false;
      update(conversationId, {
        kiro: {
          ...kiro,
          turns: session.turns,
          updatedAt: session.updatedAt,
          ...sessionValues(session),
        },
      });
      ctx.changed('conversations', conversationId);
      return true;
    },

    'messages.list': ({ conversationId, limit, offset }) =>
      getMessages(conversationId, limit || -1, offset ?? 0),

    /**
     * The files of a user message go to disk and to `files` in the same transaction (D-C). Over
     * the cap, or when the write with the files fails, the message keeps the metadata only
     * (`kept: false`): the text is never lost. Undefined when the chat is gone (#178).
     */
    'messages.add': ({ input, files: newFiles }, ctx) => {
      const id = randomUUID();
      // A file without bytes (one that was not kept before) keeps its metadata only
      const entries = (newFiles ?? []).map((file) => ({
        file,
        row: file.data && {
          id: randomUUID(),
          messageId: id,
          conversationId: input.conversationId,
          name: file.name,
          mediaType: file.mediaType,
          size: file.data.byteLength,
          data: file.data,
        },
      }));
      const rows = entries.flatMap(({ row }) => (row ? [row] : []));
      const metadata = (keep: boolean): MessageAttachment[] =>
        entries.map(({ file, row }) => ({
          id: row?.id ?? randomUUID(),
          name: file.name,
          format: file.format,
          sizeBytes: row?.size ?? file.size,
          kept: keep && !!row,
        }));

      const write = (keep: boolean, written?: string[]): Message | undefined =>
        // A savepoint in the op's transaction: a failure with the files undoes only this write
        db.transaction(() => {
          if (!getConversation(input.conversationId)) return undefined;
          const attachments = metadata(keep);
          const message: Message = {
            ...input,
            id,
            sequence: (lastMessage(input.conversationId)?.sequence ?? 0) + 1,
            ...(entries.length > 0 && { attachments }),
            // Parts point at the files by their ids, which are made here
            ...(input.parts && {
              parts: [
                ...input.parts,
                ...attachments.map((a) => ({ type: 'file' as const, attachmentId: a.id })),
              ],
            }),
          };
          insertMessage(message);
          if (keep) for (const row of rows) writeFile(ctx, row, written);
          addToTotals(message);
          ctx.changed('messages', input.conversationId);
          ctx.changed('conversations', input.conversationId);
          return message;
        })();

      if (rows.length === 0) return write(false);
      const bytes = rows.reduce((n, row) => n + row.size, 0);
      const used = (db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM files').get() as Row)
        .n as number;
      if (used + bytes > ATTACHMENT_STORAGE_CAP) return write(false);
      const written: string[] = [];
      try {
        return write(true, written);
      } catch (err) {
        files.remove(written);
        console.error(
          `[storage] Could not keep the attached files (${errorCode(err) ?? 'error'}); the message is saved without them`
        );
        return write(false);
      }
    },

    // Does not touch updatedAt, so rating a message does not reorder the list
    'messages.setFeedback': ({ id, feedback }, ctx) => {
      const row = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(id) as
        Row | undefined;
      if (!row) throw new StorageError('not-found', 'Message not found');
      db.prepare('UPDATE messages SET feedback = ? WHERE id = ?').run(feedback, id);
      ctx.changed('messages', row.conversation_id as string);
    },

    'messages.latest': ({ conversationId }) => {
      if (conversationId) return lastMessage(conversationId);
      const row = db
        .prepare('SELECT * FROM messages ORDER BY created_at DESC, id DESC LIMIT 1')
        .get() as Row | undefined;
      return row && toMessage(row);
    },

    'messages.latestForProvider': ({ provider }) => {
      const row = db
        .prepare(
          'SELECT * FROM messages WHERE provider = ? ORDER BY created_at DESC, id DESC LIMIT 1'
        )
        .get(provider) as Row | undefined;
      return row && toMessage(row);
    },

    // For a regenerate: the messages from `fromSequence` on, and their files
    'messages.deleteFromSequence': ({ conversationId, fromSequence }, ctx) => {
      const paths = filePaths(
        'message_id IN (SELECT id FROM messages WHERE conversation_id = ? AND sequence >= ?)',
        conversationId,
        fromSequence
      );
      const deleteCount = db
        .prepare('DELETE FROM messages WHERE conversation_id = ? AND sequence >= ?')
        .run(conversationId, fromSequence).changes;
      if (deleteCount > 0) {
        ctx.afterCommit(() => files.remove(paths));
        // The totals of the messages that stay
        update(conversationId, { ...totalsOf(getMessages(conversationId)), updatedAt: new Date() });
        ctx.changed('messages', conversationId);
        ctx.changed('conversations', conversationId);
      }
      return deleteCount;
    },

    'files.list': ({ conversationId }) =>
      (
        db
          .prepare('SELECT * FROM files WHERE conversation_id = ? ORDER BY id')
          .all(conversationId) as Row[]
      ).map(toFileMeta),

    'prompts.list': () =>
      (
        db.prepare('SELECT * FROM saved_prompts ORDER BY created_at DESC, id DESC').all() as Row[]
      ).map(toPrompt),

    'prompts.save': ({ name, content, category }, ctx) => {
      const same = promptWithText(content);
      if (same) throw new StorageError('conflict', `This text is already saved as "${same.name}"`);
      const now = new Date();
      const prompt: SavedPrompt = {
        id: randomUUID(),
        name,
        content,
        category: category || 'default',
        createdAt: now,
        updatedAt: now,
      };
      db.prepare(insertSql('saved_prompts', promptColumns(prompt))).run(promptColumns(prompt));
      ctx.changed('prompts');
      return prompt;
    },

    'prompts.delete': ({ id }, ctx) => {
      if (db.prepare('DELETE FROM saved_prompts WHERE id = ?').run(id).changes > 0) {
        ctx.changed('prompts');
      }
    },

    // The same text twice, also in this call, is one prompt
    'prompts.addMany': ({ prompts }, ctx) => {
      const saved = new Set(
        (db.prepare('SELECT content FROM saved_prompts').all() as Row[]).map((row) =>
          (row.content as string).trim()
        )
      );
      const added: string[] = [];
      const skipped: string[] = [];
      for (const prompt of prompts) {
        const text = prompt.content.trim();
        if (saved.has(text)) {
          skipped.push(prompt.id);
          continue;
        }
        saved.add(text);
        db.prepare(insertSql('saved_prompts', promptColumns(prompt))).run(promptColumns(prompt));
        added.push(prompt.id);
      }
      if (added.length > 0) ctx.changed('prompts');
      return { added, skipped };
    },

    'import.status': () => ({ counts: counts() }),
    'import.batch': importRows,
    'import.file': importRows,
    'import.finish': () => ({ counts: counts() }),
  };
}
