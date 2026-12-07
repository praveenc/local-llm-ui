/**
 * The plain proxies to the local model servers (design 0001, D1-3): `/api/ollama/*` and
 * `/api/lmstudio/*` go to a fixed upstream with the prefix removed. They replace Vite's
 * `server.proxy`, which the standalone server does not have.
 */
import { type IncomingHttpHeaders, request } from 'node:http';
import type { Connect } from 'vite';

import { PLAIN_PROXY_BODY_LIMIT, limitStreamedBody, sendJson } from './security.ts';

// Headers of one connection, which a proxy must not forward (RFC 9110 7.6.1)
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const withoutHopByHop = (headers: IncomingHttpHeaders) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name)));

/**
 * @param prefix The route, such as `/api/ollama`. It matches as `^prefix(/|$)`, so
 *   `/api/ollama-aisdk/*` is not proxied.
 * @param target The upstream origin, such as `http://localhost:11434`. Never from a request.
 * @param name The provider name in the 502 error.
 */
export function createPlainProxy(
  prefix: string,
  target: string,
  name: string
): Connect.NextHandleFunction {
  const match = new RegExp(`^${prefix}(/|$)`);
  const upstream = new URL(target);

  return (req, res, next) => {
    if (!req.url || !match.test(req.url)) {
      next();
      return;
    }
    // SEC-07: the app sends only GETs here; refuse a body over 16 KB before it is forwarded
    if (!limitStreamedBody(req, res, PLAIN_PROXY_BODY_LIMIT)) return;

    const forward = request(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        method: req.method,
        path: req.url.slice(prefix.length) || '/',
        // As changeOrigin: the upstream sees its own host
        headers: { ...withoutHopByHop(req.headers), host: upstream.host },
      },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, withoutHopByHop(reply.headers));
        reply.pipe(res);
        reply.on('error', () => res.destroy());
      }
    );
    // The model server is not running: no log line, as with Vite's proxy before
    forward.on('error', () => {
      if (!res.headersSent) sendJson(res, 502, { error: `${name} is not running` });
      else res.destroy();
    });
    // A refused body (413) or a browser that goes away stops the upstream request
    req.on('error', () => forward.destroy());
    res.on('close', () => {
      if (!res.writableFinished) forward.destroy();
    });
    req.pipe(forward);
  };
}
