import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '@/db';
import type { Conversation, Message, StoredAttachment } from '@/db';
import { call, readStorageFile, setStorageTransport } from '@/services/storageClient';
import {
  STORAGE_IMPORT_KEY,
  buildBackupJson,
  needsStorageImport,
  runStorageImport,
} from '@/services/storageImport';
import { countRows, withInMemoryStorage } from '@/test/storageHarness';
import { StorageError, base64ToBytes } from '@/utils/storageApi';

const conversation = (id: string): Conversation => ({
  id,
  title: `Chat ${id}`,
  createdAt: new Date(1000),
  updatedAt: new Date(2000),
  status: 'active',
  messageCount: 1,
  providers: ['ollama'],
  models: ['m'],
});
const message = (id: string, conversationId: string, sequence = 0): Message => ({
  id,
  conversationId,
  role: 'user',
  content: 'Hi',
  sequence,
  createdAt: new Date(3000),
  provider: 'ollama',
  modelId: 'm',
  modelName: 'M',
});
const file = (id: string, bytes: number): StoredAttachment => ({
  id,
  messageId: 'm1',
  conversationId: 'c1',
  name: `${id}.png`,
  mediaType: 'image/png',
  size: bytes,
  data: new Uint8Array(bytes).fill(7).buffer,
});

const storageHarness = withInMemoryStorage();

/** The ops that reached the server, in order */
function serverOps() {
  const { storage } = storageHarness;
  const handle = storage.handle.bind(storage);
  const spy = vi.spyOn(storage, 'handle').mockImplementation(handle);
  return () => spy.mock.calls.map(([op]) => op);
}

const flag = () => JSON.parse(localStorage.getItem(STORAGE_IMPORT_KEY) ?? 'null');

beforeEach(async () => {
  localStorage.clear();
  await db.delete({ disableAutoOpen: false });
});

describe('needsStorageImport', () => {
  it('sets the flag with zero counts when there is no old database', async () => {
    const ops = serverOps();
    expect(await needsStorageImport()).toBe(false);
    expect(flag()).toMatchObject({
      v: 1,
      counts: { conversations: 0, messages: 0, files: 0, prompts: 0 },
    });
    expect(ops()).toEqual([]);
    // The check did not make the old database
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('ChatConversationsDB');
  });

  it('sets the flag when the old database has no rows', async () => {
    await db.open();
    expect(await needsStorageImport()).toBe(false);
    expect(flag()).not.toBeNull();
  });

  it('is true when the old database has a chat, and false after the import', async () => {
    await db.conversations.add(conversation('c1'));
    expect(await needsStorageImport()).toBe(true);
    await runStorageImport(() => {});
    expect(await needsStorageImport()).toBe(false);
  });
});

describe('runStorageImport', () => {
  it('sends the chats, messages, files, and prompts, then sets the flag', async () => {
    const ops = serverOps();
    await db.conversations.bulkAdd([conversation('c1'), conversation('c2')]);
    await db.messages.bulkAdd([message('m1', 'c1'), message('m2', 'c1', 1), message('m3', 'c2')]);
    await db.attachments.add(file('f1', 10));
    await db.savedPrompts.add({
      id: 'p1',
      name: 'Prompt',
      content: 'Text',
      category: 'General',
      createdAt: new Date(1),
      updatedAt: new Date(2),
    });
    const progress: [number, number][] = [];

    await runStorageImport((done, total) => progress.push([done, total]));

    expect(ops()).toEqual(['import.batch', 'import.batch', 'import.finish']);
    expect(await countRows()).toEqual({ conversations: 2, messages: 3, files: 1, prompts: 1 });
    expect((await call('conversations.listActive', {})).map((c) => c.id).sort()).toEqual([
      'c1',
      'c2',
    ]);
    expect((await call('messages.list', { conversationId: 'c1' })).map((m) => m.id)).toEqual([
      'm1',
      'm2',
    ]);
    expect([...new Uint8Array(await readStorageFile('f1'))]).toEqual(new Array(10).fill(7));
    expect((await call('prompts.list', {})).map((p) => p.id)).toEqual(['p1']);
    expect(progress).toEqual([
      [0, 2],
      [2, 2],
    ]);
    expect(flag()).toMatchObject({
      v: 1,
      counts: { conversations: 2, messages: 3, files: 1, prompts: 1 },
    });
    expect(typeof flag().doneAt).toBe('number');
    // The old database stays as it is
    expect(await db.conversations.count()).toBe(2);
  });

  it('sends a file that does not fit in the batch alone, after the batch', async () => {
    const ops = serverOps();
    await db.conversations.add(conversation('c1'));
    await db.messages.add(message('m1', 'c1'));
    const mb = 1024 * 1024;
    await db.attachments.bulkAdd([file('f1', 3 * mb), file('f2', 3 * mb)]);

    await runStorageImport(() => {});

    expect(ops()).toEqual(['import.batch', 'import.file', 'import.finish']);
    expect((await countRows()).files).toBe(2);
  });

  it('accepts the rows that the server skipped', async () => {
    await db.conversations.bulkAdd([conversation('c1'), conversation('not valid')]);

    await runStorageImport(() => {});

    expect((await countRows()).conversations).toBe(1);
    expect(flag()).not.toBeNull();
  });

  it('fails and sets no flag when the server has fewer rows than the browser', async () => {
    const { storage } = storageHarness;
    const handle = storage.handle.bind(storage);
    vi.spyOn(storage, 'handle').mockImplementation((op, args) =>
      op === 'import.finish'
        ? { counts: { conversations: 1, messages: 0, files: 0, prompts: 0 } }
        : handle(op, args)
    );
    await db.conversations.add(conversation('c1'));
    await db.messages.add(message('m1', 'c1'));

    await expect(runStorageImport(() => {})).rejects.toThrow(
      'The server stored fewer messages than the browser has.'
    );
    expect(flag()).toBeNull();
  });

  it('fails and sets no flag when a request fails', async () => {
    setStorageTransport(async () => {
      throw new StorageError('unavailable', 'The storage is not available.');
    });
    await db.conversations.add(conversation('c1'));

    await expect(runStorageImport(() => {})).rejects.toThrow('The storage is not available.');
    expect(flag()).toBeNull();
  });
});

describe('buildBackupJson', () => {
  it('holds every table, with the file bytes in base64', async () => {
    await db.conversations.add(conversation('c1'));
    await db.messages.add(message('m1', 'c1'));
    await db.attachments.add(file('f1', 3));

    const backup = JSON.parse(await buildBackupJson());

    expect(backup.v).toBe(1);
    expect(backup.conversations.map((c: Conversation) => c.id)).toEqual(['c1']);
    expect(backup.messages.map((m: Message) => m.id)).toEqual(['m1']);
    expect(backup.savedPrompts).toEqual([]);
    expect([...base64ToBytes(backup.attachments[0].data)!]).toEqual([7, 7, 7]);
  });
});
