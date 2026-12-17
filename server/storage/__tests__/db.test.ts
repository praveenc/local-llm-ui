// @vitest-environment node
import Database from 'better-sqlite3';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { backup, openDatabase } from '../db.ts';
import { MIGRATIONS, migrate } from '../migrations.ts';

const mode = (path: string) => statSync(path).mode & 0o777;

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'storage-db-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const dataDir = () => join(home, '.local-llm-ui', 'data');

describe('openDatabase', () => {
  it('makes private folders and files, with WAL and the pragmas', () => {
    const { db, close } = openDatabase({ home });
    db.prepare("INSERT INTO meta (key, value) VALUES ('k', 'v')").run();
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
    expect(db.pragma('synchronous', { simple: true })).toBe(1); // NORMAL
    for (const dir of ['', 'files', 'backups']) expect(mode(join(dataDir(), dir))).toBe(0o700);
    for (const file of ['app.db', 'app.db-wal', 'app.db-shm']) {
      expect(mode(join(dataDir(), file))).toBe(0o600);
    }
    close();
  });

  it('gives a fresh database user_version 1, and a second open changes nothing', () => {
    const first = openDatabase({ home });
    expect(first.db.pragma('user_version', { simple: true })).toBe(1);
    first.db.prepare("INSERT INTO meta (key, value) VALUES ('k', 'v')").run();
    first.close();
    const second = openDatabase({ home });
    expect(second.db.pragma('user_version', { simple: true })).toBe(1);
    expect(second.db.prepare("SELECT value FROM meta WHERE key = 'k'").get()).toEqual({
      value: 'v',
    });
    second.close();
    expect(readdirSync(join(dataDir(), 'backups'))).toEqual([]);
  });

  it('sets 0600 again on a database file with a loose mode', () => {
    openDatabase({ home }).close();
    const path = join(dataDir(), 'app.db');
    chmodSync(path, 0o644);
    openDatabase({ home }).close();
    expect(mode(path)).toBe(0o600);
  });

  it('keeps an in-memory database, and close removes its files folder', () => {
    const { db, filesDir, close } = openDatabase({ memory: true });
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    expect(statSync(filesDir).isDirectory()).toBe(true);
    close();
    expect(() => statSync(filesDir)).toThrow();
  });
});

const marker = (db: Database.Database) =>
  (
    db.prepare("SELECT value FROM meta WHERE key = 'min_compatible_schema'").get() as
      { value: string } | undefined
  )?.value;

describe('migrate', () => {
  it('backs up only a database that has a version, then runs each due migration', () => {
    const db = new Database(':memory:');
    const save = vi.fn();
    migrate(db, save);
    expect(save).not.toHaveBeenCalled();
    expect(marker(db)).toBe('1');
    const v2 = { up: vi.fn(), minCompatible: 2 };
    migrate(db, save, [...MIGRATIONS, v2]);
    expect(save).toHaveBeenCalledWith(1);
    expect(v2.up).toHaveBeenCalledOnce();
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    expect(marker(db)).toBe('2');
  });

  it('refuses a database from a newer version of the app', () => {
    const db = new Database(':memory:');
    db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db, () => undefined)).toThrow('newer version of Local LLM UI');
  });

  it('keeps the version and the marker when a migration fails', () => {
    const db = new Database(':memory:');
    migrate(db, () => undefined);
    const broken = {
      up: () => {
        throw new Error('boom');
      },
      minCompatible: 2,
    };
    expect(() => migrate(db, () => undefined, [...MIGRATIONS, broken])).toThrow('boom');
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    expect(marker(db)).toBe('1');
  });

  it('migrates again a database whose tables are there but whose version went back', () => {
    const db = new Database(':memory:');
    migrate(db, () => undefined);
    db.pragma('user_version = 0');
    expect(() => migrate(db, () => undefined)).not.toThrow();
    expect(db.pragma('user_version', { simple: true })).toBe(1);
  });

  it('refuses a database whose version went back when its marker asks for a newer app', () => {
    const db = new Database(':memory:');
    migrate(db, () => undefined);
    db.prepare("UPDATE meta SET value = '3' WHERE key = 'min_compatible_schema'").run();
    db.pragma('user_version = 0');
    expect(() => migrate(db, () => undefined)).toThrow('newer version of Local LLM UI');
    expect(db.pragma('user_version', { simple: true })).toBe(0);
    expect(marker(db)).toBe('3');
  });

  it('has markers that never go down and never ask for a schema after their own', () => {
    MIGRATIONS.forEach((migration, index) => {
      expect(migration.minCompatible).toBeLessThanOrEqual(index + 1);
      expect(migration.minCompatible).toBeGreaterThanOrEqual(
        MIGRATIONS[index - 1]?.minCompatible ?? 1
      );
    });
  });
});

/** The SQL of every table and index of a new database */
function schemaSql(): string[] {
  const { db, close } = openDatabase({ memory: true });
  const rows = db
    .prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid')
    .all() as { sql: string }[];
  close();
  return rows.map((row) => row.sql);
}

/**
 * Writes `app.db` as a newer app could leave it: the schema of this app, changed by `patch`,
 * at `version`, with a marker when `marker` is a number, and one chat.
 */
function newerDatabase(options: {
  version: number;
  marker?: number;
  patch?: (sql: string[]) => string[];
}): void {
  mkdirSync(dataDir(), { recursive: true });
  const db = new Database(join(dataDir(), 'app.db'));
  for (const sql of (options.patch ?? ((s) => s))(schemaSql())) db.exec(sql);
  db.prepare(
    "INSERT INTO conversations (id, title, created_at, updated_at, status) VALUES ('c1', 'Mac chat', 1, 1, 'active')"
  ).run();
  if (options.marker !== undefined) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('min_compatible_schema', ?)").run(
      String(options.marker)
    );
  }
  db.pragma(`user_version = ${options.version}`);
  db.close();
}

/** The table that an unreleased branch added at schema 2 */
const SKILLS = `CREATE TABLE skills (
  source TEXT NOT NULL, name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  sha256 TEXT, origin TEXT, installed_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (source, name)
)`;

describe('a database from a newer app', () => {
  it('opens a newer database with no marker when its structure is compatible', () => {
    newerDatabase({ version: 2, patch: (sql) => [...sql, SKILLS] });
    const { db, close } = openDatabase({ home });
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    expect(db.prepare('SELECT title FROM conversations').all()).toEqual([{ title: 'Mac chat' }]);
    close();
    expect(readdirSync(join(dataDir(), 'backups'))).toEqual([]);
  });

  it('opens a newer database whose marker allows this app, and changes nothing', () => {
    newerDatabase({ version: 2, marker: 1, patch: (sql) => [...sql, SKILLS] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { db, close } = openDatabase({ home });
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    expect(marker(db)).toBe('1');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toMatch(/schema 2\. This app knows schema 1\./);
    close();
    expect(readdirSync(join(dataDir(), 'backups'))).toEqual([]);
  });

  it('refuses a newer database whose marker asks for a newer app', () => {
    newerDatabase({ version: 3, marker: 3, patch: (sql) => [...sql, SKILLS] });
    expect(() => openDatabase({ home })).toThrow(
      'The chat database is from a newer version of Local LLM UI (schema 3). Update the app.'
    );
  });

  it('refuses a newer database with no marker that lacks a column of this app', () => {
    newerDatabase({
      version: 2,
      patch: (sql) => sql.map((s) => s.replace(/\n\s*legacy TEXT,/, '')),
    });
    expect(() => openDatabase({ home })).toThrow(
      'newer version of Local LLM UI (schema 2), and the column conversations.legacy is missing'
    );
  });

  it('runs the structure check when the marker is not a schema number', () => {
    newerDatabase({
      version: 2,
      marker: 0,
      patch: (sql) => sql.map((s) => s.replace(/\n\s*legacy TEXT,/, '')),
    });
    expect(() => openDatabase({ home })).toThrow('the column conversations.legacy is missing');
  });

  it('refuses a newer database with no marker that has a new required column', () => {
    newerDatabase({
      version: 2,
      patch: (sql) =>
        sql.map((s) =>
          s.startsWith('CREATE TABLE messages')
            ? s.replace('id TEXT PRIMARY KEY,', 'id TEXT PRIMARY KEY, origin TEXT NOT NULL,')
            : s
        ),
    });
    const error = (() => {
      try {
        openDatabase({ home });
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(error).toContain('the table messages has a new required column origin');
    expect(error).not.toContain(home);
  });
});

describe('backup', () => {
  it('copies the database with mode 0600 and keeps the 3 newest copies', () => {
    const { db, close } = openDatabase({ home });
    db.prepare("INSERT INTO meta (key, value) VALUES ('k', 'v')").run();
    const dir = join(dataDir(), 'backups');
    const old = ['20200101T000000Z', '20210101T000000Z', '20220101T000000Z'];
    for (const stamp of old) writeFileSync(join(dir, `app-v1-${stamp}.db`), '');
    backup(db, dir, 1);
    close();
    const kept = readdirSync(dir).sort();
    expect(kept).toHaveLength(3);
    expect(kept).not.toContain('app-v1-20200101T000000Z.db');
    const copy = join(dir, kept[2]);
    expect(mode(copy)).toBe(0o600);
    const read = new Database(copy, { readonly: true });
    expect(read.prepare("SELECT value FROM meta WHERE key = 'k'").get()).toEqual({ value: 'v' });
    read.close();
  });

  it('sorts v10 after v9, and gives two copies in one second their own names', () => {
    const { db, close } = openDatabase({ home });
    const dir = join(dataDir(), 'backups');
    writeFileSync(join(dir, 'app-v9-20300101T000000Z.db'), '');
    writeFileSync(join(dir, 'app-v10-20200101T000000Z.db'), '');
    vi.useFakeTimers({ now: new Date('2026-12-06T10:15:00.100Z'), toFake: ['Date'] });
    backup(db, dir, 10);
    vi.setSystemTime(new Date('2026-12-06T10:15:00.200Z'));
    backup(db, dir, 10);
    vi.useRealTimers();
    close();
    expect(readdirSync(dir).sort()).toEqual([
      'app-v10-20200101T000000Z.db',
      'app-v10-20261206T101500100Z.db',
      'app-v10-20261206T101500200Z.db',
    ]);
  });
});
