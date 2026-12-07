/**
 * The app's storage (design 0002): SQLite behind the local server. `handle` runs one operation in
 * one transaction and publishes its changes after the commit. The routes (`routes.ts`) and the
 * test harness (`src/test/storageHarness.ts`) both call it.
 */
import { existsSync } from 'fs';

import {
  type StorageChange,
  type StorageChangeKind,
  StorageError,
  type StorageOp,
  type StorageParsedArgs,
  type StorageResult,
} from '../../src/utils/storageApi.ts';
import { errorCode } from '../private-files.ts';
import { openDatabase } from './db.ts';
import { createEvents } from './events.ts';
import { createFileStore } from './files.ts';
import { type OpContext, createRepository } from './repository.ts';

export interface Storage {
  /** Runs one op in one transaction. Throws StorageError for not-found, conflict, too-large, unavailable. Publishes a StorageChange after the commit. */
  handle<O extends StorageOp>(op: O, args: StorageParsedArgs<O>): StorageResult<O>;
  /** The file of an attachment for GET /api/storage/files/<id>, or undefined */
  file(id: string): { path: string; mediaType: string; name: string; size: number } | undefined;
  onChange(listener: (change: StorageChange) => void): () => void;
  close(): void;
}

/**
 * A database error as a StorageError with a plain reason: no SQL, no path, no value (D2-13).
 * A constraint (a unique id, a Kiro session that another chat holds) is a conflict.
 */
function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (errorCode(error)?.startsWith('SQLITE_CONSTRAINT')) {
    return new StorageError('conflict', 'The change conflicts with a stored row');
  }
  return new StorageError('unavailable', 'The storage is not available');
}

export function createStorage(options: { home: string } | { memory: true }): Storage {
  const { db, filesDir, close } = openDatabase(options);
  const files = createFileStore(filesDir);
  const events = createEvents();
  const handlers = createRepository(db, files);

  // Files with no row: a delete that stopped after its commit, or a write that stopped before it
  const known = db.prepare('SELECT 1 FROM files WHERE conversation_id = ? AND id = ?');
  const swept = files.sweep((conversationId, id) => known.get(conversationId, id) !== undefined);
  if (swept > 0) console.warn(`[storage] Removed ${swept} files with no row`);

  return {
    handle(op, args) {
      const changes = new Map<string, StorageChange>();
      const after: (() => void)[] = [];
      const written: string[] = [];
      const ctx: OpContext = {
        changed(kind: StorageChangeKind, conversationId?: string) {
          changes.set(`${kind}:${conversationId ?? ''}`, {
            v: 1,
            kind,
            ...(conversationId !== undefined && { conversationId }),
          });
        },
        afterCommit: (run) => after.push(run),
        wrote: (path) => written.push(path),
      };
      const run = handlers[op] as (args: unknown, ctx: OpContext) => StorageResult<typeof op>;
      let result: StorageResult<typeof op>;
      try {
        result = db.transaction(() => run(args, ctx))();
      } catch (error) {
        files.remove(written);
        const failure = toStorageError(error);
        if (failure.code === 'unavailable') {
          console.error(`[storage] ${op} failed: ${errorCode(error) ?? 'error'}`);
        }
        throw failure;
      }
      for (const task of after) {
        try {
          task();
        } catch (error) {
          // The rows are gone; sweep() removes the files at the next start
          console.warn(`[storage] ${op}: could not remove files (${errorCode(error) ?? 'error'})`);
        }
      }
      for (const change of changes.values()) events.publish(change);
      return result;
    },
    file(id) {
      const row = db
        .prepare('SELECT conversation_id, media_type, name, size FROM files WHERE id = ?')
        .get(id) as
        { conversation_id: string; media_type: string; name: string; size: number } | undefined;
      if (!row) return undefined;
      const path = files.path(row.conversation_id, id);
      if (!existsSync(path)) return undefined;
      return { path, mediaType: row.media_type, name: row.name, size: row.size };
    },
    onChange: events.subscribe,
    close() {
      events.clear();
      close();
    },
  };
}
