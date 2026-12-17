// @vitest-environment node
import Database from 'better-sqlite3';
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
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
    expect(second.db.prepare('SELECT value FROM meta').get()).toEqual({ value: 'v' });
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

describe('migrate', () => {
  it('backs up only a database that has a version, then runs each due migration', () => {
    const db = new Database(':memory:');
    const save = vi.fn();
    migrate(db, save);
    expect(save).not.toHaveBeenCalled();
    const v2 = vi.fn();
    migrate(db, save, [...MIGRATIONS, v2]);
    expect(save).toHaveBeenCalledWith(1);
    expect(v2).toHaveBeenCalledOnce();
    expect(db.pragma('user_version', { simple: true })).toBe(2);
  });

  it('refuses a database from a newer version of the app', () => {
    const db = new Database(':memory:');
    db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db, () => undefined)).toThrow('newer version of Local LLM UI');
  });

  it('keeps the version when a migration fails', () => {
    const db = new Database(':memory:');
    migrate(db, () => undefined);
    const broken = () => {
      throw new Error('boom');
    };
    expect(() => migrate(db, () => undefined, [...MIGRATIONS, broken])).toThrow('boom');
    expect(db.pragma('user_version', { simple: true })).toBe(1);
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
    expect(read.prepare('SELECT value FROM meta').get()).toEqual({ value: 'v' });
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
