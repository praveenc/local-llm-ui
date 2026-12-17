/**
 * Real SQLite in memory for the browser tests (design 0002, D2-11). `withInMemoryStorage()` gives
 * each test a new database and sets an in-process transport on `storageClient`: it runs the same
 * parsers and op handlers as the server, with a JSON round trip in place of HTTP. The server's
 * change events go to the client bus, as the feed sends them.
 *
 * Tests only: it imports the server code.
 */
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach } from 'vitest';

import type { Conversation, Message, SavedPrompt, StoredAttachment } from '@/db/types';
import { resetStorageQueries } from '@/hooks/useStorageQuery';
import {
  call,
  emitStorageChange,
  readStorageFile,
  setStorageTransport,
} from '@/services/storageClient';
import { type ImportCounts, STORAGE_OPS, StorageError, type StorageOp } from '@/utils/storageApi';

import { type Storage, createStorage } from '../../server/storage/index.ts';

const roundTrip = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));

function inProcess(storage: Storage) {
  return async (op: StorageOp, body: unknown): Promise<unknown> => {
    const spec = STORAGE_OPS[op];
    const parsed = spec.parse(roundTrip(body));
    if (!parsed.ok) throw new StorageError(parsed.tooLarge ? 'too-large' : 'invalid', parsed.error);
    // The parsed args and the result types of one op belong together
    const result = storage.handle(op, parsed.value as never);
    return roundTrip((spec.result.toWire as (value: unknown) => unknown)(result));
  };
}

function fileReader(storage: Storage) {
  return async (id: string): Promise<ArrayBuffer> => {
    const file = storage.file(id);
    if (!file) throw new StorageError('not-found', 'The file does not exist');
    return Uint8Array.from(await readFile(file.path)).buffer;
  };
}

/**
 * A new in-memory database for each test of the file. Call it at the top of a `describe` or of the
 * file. `storage` is the database of the running test.
 */
export function withInMemoryStorage(): { readonly storage: Storage } {
  let storage: Storage | undefined;
  let stop = () => {};
  beforeEach(() => {
    storage = createStorage({ memory: true });
    stop = storage.onChange(emitStorageChange);
    setStorageTransport(inProcess(storage), fileReader(storage));
  });
  afterEach(() => {
    stop();
    setStorageTransport(null);
    resetStorageQueries();
    storage?.close();
    storage = undefined;
  });
  return {
    get storage() {
      if (!storage) throw new Error('No storage outside a test');
      return storage;
    },
  };
}

export interface SeedRows {
  conversations?: Conversation[];
  messages?: Message[];
  files?: StoredAttachment[];
  prompts?: SavedPrompt[];
}

/** Stores the rows as they are (ids, sequences, and dates included), as the import does */
export async function seedRows(rows: SeedRows): Promise<void> {
  const all = {
    conversations: rows.conversations ?? [],
    messages: rows.messages ?? [],
    files: rows.files ?? [],
    prompts: rows.prompts ?? [],
  };
  const { inserted, skipped } = await call('import.batch', all);
  // A skipped row, or a row with an id that is stored already, is a mistake of the test
  const missing = Object.entries(all).filter(
    ([table, list]) => inserted[table as keyof typeof inserted] !== list.length
  );
  if (skipped.length > 0 || missing.length > 0) {
    throw new Error(
      `Seed rows not stored: ${JSON.stringify({ skipped, missing: missing.map(([t]) => t) })}`
    );
  }
}

/**
 * Changes fields of a stored chat, as a test wrote a row directly before 2.0. A field set to
 * undefined is removed. The chat is stored again with its messages and files.
 */
export async function patchConversation(id: string, patch: Partial<Conversation>): Promise<void> {
  const conversation = await call('conversations.get', { id });
  if (!conversation) throw new Error('No such chat to patch');
  const messages = await call('messages.list', { conversationId: id });
  const files = await Promise.all(
    (await call('files.list', { conversationId: id })).map(async (file) => ({
      ...file,
      data: await readStorageFile(file.id),
    }))
  );
  await call('conversations.delete', { id });
  await seedRows({ conversations: [{ ...conversation, ...patch }], messages, files });
}

/** The rows of each table */
export async function countRows(): Promise<ImportCounts> {
  return (await call('import.status', {})).counts;
}
