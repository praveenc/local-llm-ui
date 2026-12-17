/**
 * The browser side of the local storage (design 0002, D2-3 and D2-5). `call` runs one storage
 * operation on the local server. `onStorageChange` gives the committed writes of all tabs: one
 * `EventSource` for each tab, plus the writes of this tab at once.
 */
import {
  STORAGE_ERROR_STATUS,
  STORAGE_OPS,
  type StorageArgs,
  type StorageChange,
  type StorageChangeKind,
  StorageError,
  type StorageErrorCode,
  type StorageOp,
  type StorageResult,
  parseStorageChange,
  parseStorageErrorBody,
} from '@/utils/storageApi';

/** Wire args in, wire result out. Throws StorageError. */
export type StorageTransport = (op: StorageOp, body: unknown) => Promise<unknown>;
/** The bytes of a stored file. Throws StorageError. */
export type StorageFileReader = (id: string) => Promise<ArrayBuffer>;

export const storageFileUrl = (id: string) => `/api/storage/files/${encodeURIComponent(id)}`;

const UNAVAILABLE = 'The local server does not answer. Start the app again.';

async function errorOf(response: Response): Promise<StorageError> {
  const body = parseStorageErrorBody(await response.json().catch(() => null));
  if (body) return new StorageError(body.code, body.error);
  // The guard and the body limit (413) send no code: take it from the status
  const code = (Object.keys(STORAGE_ERROR_STATUS) as StorageErrorCode[]).find(
    (c) => STORAGE_ERROR_STATUS[c] === response.status
  );
  return new StorageError(
    code ?? 'unavailable',
    `The local server answered with status ${response.status}`
  );
}

async function send(url: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new StorageError('unavailable', UNAVAILABLE);
  }
  if (!response.ok) throw await errorOf(response);
  return response;
}

const fetchTransport: StorageTransport = async (op, body) => {
  const response = await send(`/api/storage/${op}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json();
};

const fetchFile: StorageFileReader = async (id) => (await send(storageFileUrl(id))).arrayBuffer();

let transport: StorageTransport | null = null;
let fileReader: StorageFileReader | null = null;

/** For tests: run the ops (and read the files) in process; null goes back to the server */
export function setStorageTransport(
  next: StorageTransport | null,
  readFile: StorageFileReader | null = null
): void {
  transport = next;
  fileReader = readFile;
}

/** The bytes of a stored file (`GET /api/storage/files/<id>`) */
export const readStorageFile = (id: string): Promise<ArrayBuffer> => (fileReader ?? fetchFile)(id);

// --- the change feed ---

const listeners = new Set<(change: StorageChange) => void>();
let source: EventSource | null = null;
let retries = 0;
const BACKOFF_MS = [1000, 2000, 5000, 10_000];

/** Opens the tab's one feed; after an error, opens it again with a backoff of 1, 2, 5, then 10 s */
function openFeed(): void {
  if (source || transport || typeof EventSource === 'undefined') return;
  const feed = new EventSource('/api/storage/events');
  source = feed;
  feed.onopen = () => {
    retries = 0;
  };
  feed.onmessage = (event: MessageEvent<string>) => {
    let change: StorageChange | null = null;
    try {
      change = parseStorageChange(JSON.parse(event.data));
    } catch {
      // Not JSON: ignore it
    }
    if (change) emitStorageChange(change);
  };
  feed.onerror = () => {
    feed.close();
    if (source !== feed) return;
    source = null;
    const delay = BACKOFF_MS[Math.min(retries++, BACKOFF_MS.length - 1)];
    setTimeout(() => {
      if (listeners.size > 0) openFeed();
    }, delay);
  };
}

export function onStorageChange(listener: (change: StorageChange) => void): () => void {
  listeners.add(listener);
  openFeed();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !source) return;
    // No reader left: close the feed
    source.close();
    source = null;
    retries = 0;
  };
}

export function emitStorageChange(change: StorageChange): void {
  for (const listener of [...listeners]) listener(change);
}

// --- the operations ---

const C = 'conversations';
const M = 'messages';
const P = 'prompts';

/** What each write changes, so the writing tab does not wait for the feed (D2-5) */
const WRITES: Partial<Record<StorageOp, readonly StorageChangeKind[]>> = {
  'conversations.create': [C],
  'conversations.rename': [C],
  'conversations.delete': [C, M],
  'conversations.setKiroSession': [C],
  'conversations.setKiroSessionOptions': [C],
  'conversations.setKiroPicks': [C],
  'conversations.setTitleFromKiro': [C],
  'conversations.fork': [C, M],
  'conversations.clearAll': [C, M],
  'kiro.importSession': [C, M],
  'kiro.appendTurns': [C, M],
  'kiro.backfillTurns': [C],
  'messages.add': [C, M],
  'messages.setFeedback': [M],
  'messages.deleteFromSequence': [C, M],
  'prompts.save': [P],
  'prompts.delete': [P],
  'prompts.addMany': [P],
  'import.batch': [C, M, P],
  'import.file': [M],
  'import.finish': [C, M, P],
};

/** The chat of a write, when its args name one. A message id is not a chat id. */
function chatOf(op: StorageOp, args: unknown): string | undefined {
  const a = args as {
    id?: unknown;
    conversationId?: unknown;
    input?: { conversationId?: unknown };
  };
  const id = op.startsWith('conversations.') ? a.id : (a.conversationId ?? a.input?.conversationId);
  return typeof id === 'string' ? id : undefined;
}

/** Runs one storage operation on the local server. Throws StorageError. */
export async function call<O extends StorageOp>(
  op: O,
  args: StorageArgs<O>
): Promise<StorageResult<O>> {
  const spec = STORAGE_OPS[op];
  const body = (spec.toWire as (value: StorageArgs<O>) => unknown)(args);
  const result = spec.result.fromWire(await (transport ?? fetchTransport)(op, body));
  const conversationId = chatOf(op, args);
  for (const kind of WRITES[op] ?? []) {
    emitStorageChange({ v: 1, kind, ...(conversationId && { conversationId }) });
  }
  return result as StorageResult<O>;
}
