/**
 * The schema versions of the database (design 0002, D2-8). `PRAGMA user_version` holds the
 * version. Each migration runs in one transaction. Before a migration of a database that already
 * has data (version > 0), the caller's `backup` makes a copy.
 */
import type { Database } from 'better-sqlite3';

export type Migration = (db: Database) => void;

/** Version 1: design 0002, section 3 */
const v1: Migration = (db) => {
  db.exec(`
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active','archived')),
      message_count INTEGER NOT NULL DEFAULT 0,
      providers TEXT NOT NULL DEFAULT '[]',
      models TEXT NOT NULL DEFAULT '[]',
      title_edited INTEGER NOT NULL DEFAULT 0,
      title_from_kiro INTEGER NOT NULL DEFAULT 0,
      kiro_picks TEXT,
      legacy TEXT,
      active_leaf_id TEXT
    );
    CREATE INDEX conversations_status_updated ON conversations(status, updated_at DESC);

    CREATE TABLE external_sessions (
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('kiro','pi')),
      session_id TEXT NOT NULL,
      state TEXT NOT NULL,
      UNIQUE (kind, session_id)
    );

    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
      created_at INTEGER NOT NULL,
      provider TEXT NOT NULL,
      model_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls TEXT,
      parts TEXT,
      parts_version INTEGER,
      parameters TEXT,
      usage TEXT,
      reasoning_ms INTEGER,
      attachments TEXT,
      files_not_resent INTEGER,
      ended_as TEXT CHECK (ended_as IN ('stopped','failed')),
      feedback TEXT CHECK (feedback IN ('helpful','not-helpful')),
      UNIQUE (conversation_id, sequence)
    );
    CREATE INDEX messages_created ON messages(created_at);
    CREATE INDEX messages_provider_created ON messages(provider, created_at);
    -- The foreign keys look up child rows on each delete: without these, a delete scans the table
    CREATE INDEX messages_parent ON messages(parent_id);

    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      media_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL
    );
    CREATE INDEX files_conversation ON files(conversation_id);
    CREATE INDEX files_message ON files(message_id);

    CREATE TABLE saved_prompts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX saved_prompts_created ON saved_prompts(created_at DESC);

    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
};

/** Index `i` takes the database from version `i` to version `i + 1` */
export const MIGRATIONS: readonly Migration[] = [v1];

/**
 * Runs the migrations that are due, each in one transaction with its new `user_version`.
 * `backup(from)` runs once before the first of them when the database has a version already.
 */
export function migrate(
  db: Database,
  backup: (from: number) => void,
  migrations: readonly Migration[] = MIGRATIONS
): void {
  const from = db.pragma('user_version', { simple: true }) as number;
  if (from > migrations.length) {
    // An older app must not write to the database of a newer one
    throw new Error(
      `The chat database is from a newer version of Local LLM UI (schema ${from}). Update the app.`
    );
  }
  if (from === migrations.length) return;
  if (from > 0) backup(from);
  for (let version = from; version < migrations.length; version++) {
    db.transaction(() => {
      migrations[version](db);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
