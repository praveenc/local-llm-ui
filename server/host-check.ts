/**
 * SEC-27: the Host allowlist of the standalone server, on every request (not only /api).
 *
 * A page on `evil.example` whose DNS name points to 127.0.0.1 (DNS rebinding) is same-origin to
 * itself, so the same-origin guard (SEC-13) lets it through. Only the Host header shows it. The
 * Vite servers check Host themselves (`server.allowedHosts`); the standalone server has no Vite.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export function createHostCheck(port: number) {
  const allowed = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (allowed.has((req.headers.host ?? '').toLowerCase())) {
      next();
      return;
    }
    res.writeHead(421, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Unknown host' }));
  };
}
