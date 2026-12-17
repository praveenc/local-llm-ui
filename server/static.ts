/**
 * The static files of the standalone server (design 0001, D1-11): the built app in `dist/`.
 *
 * - `securityHeaders` on every reply, the same as the Vite servers send.
 * - GET and HEAD only. The path is decoded one time and must stay in the root after
 *   `path.resolve`, so `..` and an encoded `%2e%2e` give 404. No directory listing.
 * - A GET with no file extension outside /api gets `index.html` (the routes of the app).
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';

import { sendJson } from './security.ts';

// No script-src or style-src: the dev server and the pre-paint script in index.html need inline code
// img-src: public/ icons, models.dev provider logos, attachments as blob: and data: URLs
export const securityHeaders = {
  'Content-Security-Policy':
    "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob: https://models.dev",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

/** The size of a regular file, or undefined */
const fileSize = (file: string) =>
  stat(file).then(
    (stats) => (stats.isFile() ? stats.size : undefined),
    () => undefined
  );

export function createStaticHandler(root: string) {
  const base = path.resolve(root);
  const notFound = (res: ServerResponse) => sendJson(res, 404, { error: 'Not found' });

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
      return;
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent((req.url ?? '/').split('?')[0]);
    } catch {
      notFound(res);
      return;
    }
    let file = path.resolve(base, `.${pathname}`);
    if (file !== base && !file.startsWith(base + path.sep)) {
      notFound(res);
      return;
    }
    let size = await fileSize(file);
    if (size === undefined && !path.extname(pathname) && !/^\/api(\/|$)/i.test(pathname)) {
      file = path.join(base, 'index.html');
      size = await fileSize(file);
    }
    if (size === undefined) {
      notFound(res);
      return;
    }

    const assets = file.startsWith(path.join(base, 'assets') + path.sep);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': assets ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    // pipeline() closes the file when the client goes away, and ends res on a read error
    pipeline(createReadStream(file), res, () => undefined);
  };
}
