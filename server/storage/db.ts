/**
 * Opens the app's database (design 0002, D2-1, D2-2, D2-8): `~/.local-llm-ui/data/app.db`, with
 * the attached files in `data/files/` and the copies before a migration in `data/backups/`.
 * Folders are 0700 and files 0600 (SEC-28). `{ memory: true }` is for tests: the database is in
 * memory and the files go to a new temporary folder that `close()` removes.
 */
import Database from 'better-sqlite3';
import { chmodSync, closeSync, mkdtempSync, openSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { ensurePrivateDirSync } from '../private-files.ts';
import { migrate } from './migrations.ts';

export interface OpenDatabase {
  db: Database.Database;
  /** `data/files/`: one folder for each conversation */
  filesDir: string;
  close(): void;
}

/** The copies that a migration keeps (D2-8) */
const BACKUPS_KEPT = 3;

/**
 * Sets the umask to 0077 while `run` creates files, so that no file is ever readable by others.
 * A worker thread (the test pool) cannot set the umask: there the explicit modes still apply.
 */
function withPrivateUmask<T>(run: () => T): T {
  let previous: number | undefined;
  try {
    previous = process.umask(0o077);
  } catch {
    // ERR_WORKER_UNSUPPORTED_OPERATION
  }
  try {
    return run();
  } finally {
    if (previous !== undefined) process.umask(previous);
  }
}

/** An empty file with mode 0600, or the mode 0600 on a file that is there */
function privateFile(path: string): void {
  closeSync(openSync(path, 'a', 0o600));
  chmodSync(path, 0o600);
}

/** A UTC stamp with milliseconds that is safe in a file name: 20261206T101500123Z */
const stamp = (date: Date) => date.toISOString().replace(/[-:.]/g, '');
const BACKUP_NAME = /^app-v(\d+)-\d{8}T\d{6}(\d{3})?Z\.db$/;
const backupVersion = (name: string) => Number(BACKUP_NAME.exec(name)?.[1]);

export function backup(db: Database.Database, dir: string, from: number): void {
  const path = join(dir, `app-v${from}-${stamp(new Date())}.db`);
  // VACUUM INTO is the synchronous copy (db.backup() returns a promise)
  db.prepare('VACUUM INTO ?').run(path);
  chmodSync(path, 0o600);
  // Newest first: the version as a number (v10 after v9), then the stamp
  const old = readdirSync(dir)
    .filter((name) => BACKUP_NAME.test(name))
    .sort((a, b) => backupVersion(b) - backupVersion(a) || b.localeCompare(a))
    .slice(BACKUPS_KEPT);
  for (const name of old) rmSync(join(dir, name), { force: true });
}

function configure(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
}

export function openDatabase(options: { home: string } | { memory: true }): OpenDatabase {
  if ('memory' in options) {
    const filesDir = mkdtempSync(join(tmpdir(), 'local-llm-ui-files-'));
    const db = new Database(':memory:');
    configure(db);
    migrate(db, () => undefined);
    return {
      db,
      filesDir,
      close() {
        db.close();
        rmSync(filesDir, { recursive: true, force: true });
      },
    };
  }

  const owner = process.getuid?.();
  const appDir = join(options.home, '.local-llm-ui');
  const dataDir = join(appDir, 'data');
  const filesDir = join(dataDir, 'files');
  const backupsDir = join(dataDir, 'backups');
  for (const dir of [appDir, dataDir, filesDir, backupsDir]) ensurePrivateDirSync(dir, owner);

  const path = join(dataDir, 'app.db');
  const db = withPrivateUmask(() => {
    // SQLite gives the -wal and -shm files the mode of the database file
    privateFile(path);
    const opened = new Database(path);
    try {
      configure(opened);
      migrate(opened, (from) => backup(opened, backupsDir, from));
    } catch (error) {
      opened.close();
      throw error;
    }
    return opened;
  });
  return { db, filesDir, close: () => db.close() };
}
