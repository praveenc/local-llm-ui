/**
 * The storage routes (design 0002, D2-3, D2-7, SEC-28), after the same-origin guard (SEC-13):
 * - `POST /api/storage/<op>`: the body is read with the op's limit and checked by its parser
 *   before any database work (SEC-07, SEC-22). Errors are `{ error, code }` (D2-13). The guard
 *   and the body limit send `{ error }` only; the client takes the code from the status.
 * - `GET /api/storage/files/<id>`: the bytes of a file, never run as a page of the app.
 * - `GET /api/storage/events`: the change feed (SSE), with `: ping` every 15 s.
 */
import { createReadStream } from 'fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  STORAGE_ERROR_STATUS,
  STORAGE_OPS,
  StorageError,
  isStorageId,
  isStorageOp,
} from '../../src/utils/storageApi.ts';
import { readBodyWithLimit, sendJson, startEventStream } from '../security.ts';
import type { Storage } from './index.ts';

const PREFIX = '/api/storage/';
const PING_MS = 15_000;

/** The only types that a browser may show in place (D2-7). SVG can hold a script: not here. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** A media type that is safe in a header; anything else is sent as bytes */
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

export type StorageRoutes = ((
  req: IncomingMessage,
  res: ServerResponse,
  next: (err?: unknown) => void
) => Promise<void>) & {
  /** Ends the open event streams */
  close(): void;
};

const sendError = (res: ServerResponse, error: StorageError) =>
  sendJson(res, STORAGE_ERROR_STATUS[error.code], { error: error.message, code: error.code });

const notAllowed = (res: ServerResponse, allow: string) =>
  sendJson(res, 405, { error: 'Method not allowed', code: 'invalid' }, { Allow: allow });

function serveFile(storage: Storage, res: ServerResponse, rawId: string): void {
  let id = '';
  try {
    id = decodeURIComponent(rawId);
  } catch {
    // Not a valid escape: no such file
  }
  const file = isStorageId(id) ? storage.file(id) : undefined;
  if (!file) {
    sendError(res, new StorageError('not-found', 'The file does not exist'));
    return;
  }
  const type = MEDIA_TYPE.test(file.mediaType) ? file.mediaType.toLowerCase() : '';
  const inline = INLINE_TYPES.has(type);
  res.statusCode = 200;
  res.setHeader('Content-Type', type || 'application/octet-stream');
  res.setHeader('Content-Length', file.size);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader(
    'Content-Disposition',
    inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`
  );
  const stream = createReadStream(file.path);
  stream.on('error', () => {
    if (!res.headersSent)
      sendError(res, new StorageError('unavailable', 'The file is not available'));
    else res.destroy();
  });
  // Not pipeline(): it destroys res on an open error, so the client would get no 503
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

export function createStorageRoutes(storage: Storage): StorageRoutes {
  /** Each open stream and the function that stops its listener and its ping */
  const streams = new Map<ServerResponse, () => void>();

  function openEvents(res: ServerResponse): void {
    // A client that is gone already gets no 'close' event again
    if (res.destroyed) return;
    startEventStream(res);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.statusCode = 200;
    res.write(': connected\n\n');
    const send = (text: string) => {
      if (!res.writableEnded && !res.destroyed) res.write(text);
    };
    const unsubscribe = storage.onChange((change) => send(`data: ${JSON.stringify(change)}\n\n`));
    const ping = setInterval(() => send(': ping\n\n'), PING_MS).unref();
    const stop = () => {
      unsubscribe();
      clearInterval(ping);
      streams.delete(res);
    };
    streams.set(res, stop);
    res.on('close', stop);
  }

  async function runOp(req: IncomingMessage, res: ServerResponse, name: string): Promise<void> {
    if (!isStorageOp(name)) {
      sendError(res, new StorageError('not-found', 'Unknown storage operation'));
      return;
    }
    if (req.method !== 'POST') {
      notAllowed(res, 'POST');
      return;
    }
    const spec = STORAGE_OPS[name];
    const text = await readBodyWithLimit(req, res, spec.limit);
    if (text === null) return;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      sendError(res, new StorageError('invalid', 'The body is not valid JSON'));
      return;
    }
    const parsed = spec.parse(body);
    if (!parsed.ok) {
      sendError(res, new StorageError(parsed.tooLarge ? 'too-large' : 'invalid', parsed.error));
      return;
    }
    try {
      const result = storage.handle(name, parsed.value as never);
      sendJson(res, 200, (spec.result.toWire as (value: unknown) => unknown)(result));
    } catch (error) {
      // handle() turns each failure into a StorageError, and logs the op and the code
      sendError(
        res,
        error instanceof StorageError
          ? error
          : new StorageError('unavailable', 'The storage is not available')
      );
    }
  }

  const routes = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void
  ): Promise<void> => {
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith(PREFIX)) {
      next();
      return;
    }
    const rest = path.slice(PREFIX.length);
    if (rest === 'events' || rest.startsWith('files/')) {
      if (req.method !== 'GET') {
        notAllowed(res, 'GET');
        return;
      }
      if (rest === 'events') openEvents(res);
      else serveFile(storage, res, rest.slice('files/'.length));
      return;
    }
    await runOp(req, res, rest);
  };

  return Object.assign(routes, {
    close() {
      for (const [res, stop] of streams) {
        stop();
        res.end();
      }
    },
  });
}
