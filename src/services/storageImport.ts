/**
 * The one-time import of the chats from IndexedDB into the local server (design 0002, §4, D2-9).
 *
 * - The browser reads the old Dexie database in pages and sends the rows to `import.batch`.
 * - A file that does not fit in the file budget of a batch goes alone to `import.file`.
 * - `import.finish` gives the server counts. The flag is set only when the server has every row.
 * - IndexedDB stays as it is (read only), so a failed import loses nothing.
 */
import { db } from '@/db';
import type { StoredAttachment } from '@/db';
import { call } from '@/services/storageClient';
import type { ImportCounts, ImportResult, ImportRows, ImportTable } from '@/utils/storageApi';
import { bytesToBase64 } from '@/utils/storageApi';

export const STORAGE_IMPORT_KEY = 'local-llm-ui-storage-import';
const OLD_DATABASE = 'ChatConversationsDB';
const LOCK = 'local-llm-ui-storage-import';

const MB = 1024 * 1024;
const PAGE = 50;
/** File bytes in one batch (design §4) */
const BATCH_FILE_BYTES = 4 * MB;
/** Row text in one batch: 6 MB plus 4 MB of files as base64 stays under the 12 MB body limit */
const BATCH_TEXT_BYTES = 6 * MB;

const TABLES: readonly ImportTable[] = ['conversations', 'messages', 'files', 'prompts'];
const zeroCounts = (): ImportCounts => ({ conversations: 0, messages: 0, files: 0, prompts: 0 });
const emptyRows = (): ImportRows => ({ conversations: [], messages: [], files: [], prompts: [] });

/** True when there is nothing to import: the flag is set, or the browser has no IndexedDB */
export const storageImportDone = (): boolean =>
  typeof indexedDB === 'undefined' || localStorage.getItem(STORAGE_IMPORT_KEY) !== null;

function setDone(counts: ImportCounts) {
  localStorage.setItem(STORAGE_IMPORT_KEY, JSON.stringify({ v: 1, doneAt: Date.now(), counts }));
}

/**
 * True when the old database has chats or prompts to import. When it has none, sets the flag, so
 * the check does not run again.
 */
export async function needsStorageImport(): Promise<boolean> {
  if (storageImportDone()) return false;
  // Without `databases()`, opening the database is the only way to know; it then counts 0
  const listed =
    typeof indexedDB.databases !== 'function' ||
    (await indexedDB.databases()).some((d) => d.name === OLD_DATABASE);
  if (listed && (await db.conversations.count()) + (await db.savedPrompts.count()) > 0) return true;
  setDone(zeroCounts());
  return false;
}

/**
 * Imports the old database. One tab at a time: another tab waits for the lock, then finds the
 * flag and returns. Throws when a request fails or the server does not have every row.
 */
export async function runStorageImport(
  onProgress: (done: number, total: number) => void
): Promise<void> {
  const run = async () => {
    if (!storageImportDone()) setDone(await importAll(onProgress));
  };
  await ('locks' in navigator ? navigator.locks.request(LOCK, run) : run());
}

async function importAll(onProgress: (done: number, total: number) => void) {
  const sent = zeroCounts();
  const skipped = zeroCounts();
  const encoder = new TextEncoder();
  let batch = emptyRows();
  let textBytes = 0;
  let fileBytes = 0;
  let alone: StoredAttachment[] = [];

  const record = (result: ImportResult) => {
    for (const skip of result.skipped) skipped[skip.table]++;
  };
  const flush = async () => {
    if (TABLES.some((t) => batch[t].length > 0)) record(await call('import.batch', batch));
    // After the batch, so the message of each file is already stored
    for (const file of alone) record(await call('import.file', { file }));
    batch = emptyRows();
    textBytes = 0;
    fileBytes = 0;
    alone = [];
  };
  const add = async <T extends ImportTable>(table: T, row: ImportRows[T][number]) => {
    sent[table]++;
    if (table === 'files') {
      const file = row as StoredAttachment;
      if (fileBytes + file.data.byteLength > BATCH_FILE_BYTES) return void alone.push(file);
      fileBytes += file.data.byteLength;
      return void batch.files.push(file);
    }
    const size = encoder.encode(JSON.stringify(row)).byteLength;
    if (textBytes > 0 && textBytes + size > BATCH_TEXT_BYTES) await flush();
    textBytes += size;
    (batch[table] as unknown[]).push(row);
  };

  const total = await db.conversations.count();
  let done = 0;
  onProgress(done, total);
  let last: string | undefined;
  for (;;) {
    const page = await (
      last === undefined ? db.conversations.orderBy('id') : db.conversations.where('id').above(last)
    )
      .limit(PAGE)
      .toArray();
    if (page.length === 0) break;
    last = page[page.length - 1].id;
    const ids = page.map((c) => c.id);
    // Conversations first, then messages, then files: each row comes after the row it refers to
    for (const row of page) await add('conversations', row);
    for (const row of await db.messages.where('conversationId').anyOf(ids).toArray()) {
      await add('messages', row);
    }
    for (const row of await db.attachments.where('conversationId').anyOf(ids).toArray()) {
      await add('files', row);
    }
    await flush();
    done += page.length;
    onProgress(done, total);
  }
  for (const row of await db.savedPrompts.toArray()) await add('prompts', row);
  await flush();

  // The totals can include rows of another origin's import, so the server may have more
  const { counts } = await call('import.finish', {});
  const short = TABLES.find((t) => counts[t] < sent[t] - skipped[t]);
  if (short) {
    throw new Error(
      `The server stored fewer ${short} than the browser has. Your chats are still in the browser.`
    );
  }
  return sent;
}

/**
 * The old database as one JSON text, for **Download a backup**: conversations, messages, saved
 * prompts, and attachments with their bytes in base64.
 */
// shortcut: builds one string in memory; stream it as Blob parts if backups near 500 MB fail
export async function buildBackupJson(): Promise<string> {
  const [conversations, messages, savedPrompts, attachments] = await Promise.all([
    db.conversations.toArray(),
    db.messages.toArray(),
    db.savedPrompts.toArray(),
    db.attachments.toArray(),
  ]);
  return JSON.stringify({
    v: 1,
    exportedAt: new Date().toISOString(),
    conversations,
    messages,
    savedPrompts,
    attachments: attachments.map((a) => ({ ...a, data: bytesToBase64(new Uint8Array(a.data)) })),
  });
}
