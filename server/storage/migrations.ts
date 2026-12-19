/**
 * The schema versions of the database (design 0002, D2-8). `PRAGMA user_version` holds the
 * version. Each migration runs in one transaction. Before a migration of a database that already
 * has data (version > 0), the caller's `backup` makes a copy.
 *
 * `meta('min_compatible_schema')` holds the lowest app schema that can still read and write the
 * database. An app that knows fewer migrations opens a newer database when this marker allows it.
 */
import Database from 'better-sqlite3';

export interface Migration {
  up: (db: Database.Database) => void;
  /** The lowest app schema that can read and write the database after `up`. An additive change keeps the value of the step before; a breaking change raises it. */
  minCompatible: number;
}

const MARKER = 'min_compatible_schema';

/** Version 1: design 0002, section 3 */
const v1: Migration = {
  minCompatible: 1,
  up: (db) =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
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
    CREATE INDEX IF NOT EXISTS conversations_status_updated ON conversations(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS external_sessions (
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('kiro','pi')),
      session_id TEXT NOT NULL,
      state TEXT NOT NULL,
      UNIQUE (kind, session_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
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
    CREATE INDEX IF NOT EXISTS messages_created ON messages(created_at);
    CREATE INDEX IF NOT EXISTS messages_provider_created ON messages(provider, created_at);
    -- The foreign keys look up child rows on each delete: without these, a delete scans the table
    CREATE INDEX IF NOT EXISTS messages_parent ON messages(parent_id);

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      media_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS files_conversation ON files(conversation_id);
    CREATE INDEX IF NOT EXISTS files_message ON files(message_id);

    CREATE TABLE IF NOT EXISTS saved_prompts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS saved_prompts_created ON saved_prompts(created_at DESC);

    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `),
};

/** Index `i` takes the database from version `i` to version `i + 1` */
export const MIGRATIONS: readonly Migration[] = [v1];

const newerError = (from: number, reason = '') =>
  new Error(
    `The chat database is from a newer version of Local LLM UI (schema ${from})${reason}. Update the app.`
  );

/** The marker of the database, or undefined when it has none (or no meta table) */
function readMarker(db: Database.Database): number | undefined {
  const hasMeta = db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'meta'")
    .get();
  if (!hasMeta) return undefined;
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(MARKER) as
    { value: string } | undefined;
  const value = Number(row?.value);
  return row && Number.isInteger(value) && value > 0 ? value : undefined;
}

type SchemaObject = { type: 'table' | 'index'; name: string };
const schemaObjects = (db: Database.Database) =>
  db
    .prepare(
      "SELECT type, name FROM sqlite_schema WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%'"
    )
    .all() as SchemaObject[];
const columns = (db: Database.Database, table: string) =>
  db.prepare('SELECT name, "notnull", dflt_value FROM pragma_table_info(?)').all(table) as {
    name: string;
    notnull: number;
    dflt_value: string | null;
  }[];

/**
 * Why this app cannot use a newer database that has no marker, or null when it can. The database
 * must have each table, column, and index that the app's migrations make, and no table that the
 * app writes may have a new NOT NULL column without a default (the app's inserts would fail).
 * The text names only the schema: never a path or row data.
 */
function structureProblem(db: Database.Database, migrations: readonly Migration[]): string | null {
  const expected = new Database(':memory:');
  try {
    for (const migration of migrations) migration.up(expected);
    const objects = schemaObjects(expected);
    const found = new Set(schemaObjects(db).map((o) => `${o.type} ${o.name}`));
    const missing = objects.find((o) => !found.has(`${o.type} ${o.name}`));
    if (missing) return `the ${missing.type} ${missing.name} is missing`;
    for (const { name: table } of objects.filter((o) => o.type === 'table')) {
      const known = new Set(columns(expected, table).map((c) => c.name));
      const actual = columns(db, table);
      const gone = [...known].find((name) => !actual.some((c) => c.name === name));
      if (gone) return `the column ${table}.${gone} is missing`;
      const required = actual.find((c) => !known.has(c.name) && c.notnull && c.dflt_value === null);
      if (required) return `the table ${table} has a new required column ${required.name}`;
    }
    return null;
  } finally {
    expected.close();
  }
}

/**
 * Checks that this app may use a database from a newer app. It changes nothing: no migration, no
 * backup, the same `user_version` and marker. It throws when the database is not compatible.
 */
function checkNewer(db: Database.Database, from: number, migrations: readonly Migration[]): void {
  const marker = readMarker(db);
  if (marker === undefined) {
    // A database from before the marker: compare its structure with ours
    const problem = structureProblem(db, migrations);
    if (problem) throw newerError(from, `, and ${problem}`);
  } else if (marker > migrations.length) {
    // An older app must not write to the database of a newer one
    throw newerError(from);
  }
  console.warn(
    `[storage] The chat database has schema ${from}. This app knows schema ${migrations.length}. The database is compatible, so the app opens it.`
  );
}

/**
 * Runs the migrations that are due, each in one transaction with its new `user_version` and
 * marker. `backup(from)` runs once before the first of them when the database has a version
 * already. A database from a newer app opens only when it is compatible (`checkNewer`).
 */
export function migrate(
  db: Database.Database,
  backup: (from: number) => void,
  migrations: readonly Migration[] = MIGRATIONS
): void {
  const from = db.pragma('user_version', { simple: true }) as number;
  if (from > migrations.length) return checkNewer(db, from, migrations);
  // A version that went back (a restore, a dump) must not let this app take a newer database
  const marker = readMarker(db);
  if (marker !== undefined && marker > migrations.length) throw newerError(marker);
  if (from === migrations.length) return;
  if (from > 0) backup(from);
  for (let version = from; version < migrations.length; version++) {
    const migration = migrations[version];
    db.transaction(() => {
      migration.up(db);
      db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
      ).run(MARKER, String(migration.minCompatible));
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
