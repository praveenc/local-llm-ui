import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { type PreviewServer, type ViteDevServer, defineConfig } from 'vite';

import { createLocalApi } from './server/app.ts';
import { PLAIN_PROXY_BODY_LIMIT, limitStreamedBody } from './server/security.ts';

// No script-src or style-src: the dev server and the pre-paint script in index.html need inline code
// img-src: public/ icons, models.dev provider logos, attachments as blob: and data: URLs
export const securityHeaders = {
  'Content-Security-Policy':
    "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob: https://models.dev",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

/**
 * Mounts the /api routes. A restart loads new modules with empty caches, so stop the MCP servers
 * and the Kiro agent of this instance when its server closes.
 */
function mountLocalApi(server: PreviewServer | ViteDevServer) {
  const api = createLocalApi();
  server.middlewares.use(api.handle);
  server.httpServer?.once('close', () => void api.close());
}

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, './src'),
    },
  },
  plugins: [
    // Every /api route (server/app.ts). The only `enforce: 'pre'` plugin, so its middleware runs
    // before every other one. Its first step is the same-origin guard (SEC-13)
    {
      name: 'local-api',
      enforce: 'pre',
      configureServer: mountLocalApi,
      configurePreviewServer: mountLocalApi,
    },
    tailwindcss(),
    react(),
  ],
  // Vite sends these on what it serves itself (HTML, modules, public/); not on the /api proxies
  server: {
    headers: securityHeaders,
    // The app calls only its own origin. Vite's CORS middleware would answer preflights from other
    // localhost ports before the /api guard runs (SEC-13), so it stays off
    cors: false,
    // A key with ^ is a RegExp: a plain prefix also matches /api/ollama-aisdk/* and the other routes
    // that start with the same text, and would send them upstream with a broken path
    proxy: {
      '^/api/lmstudio(/|$)': {
        target: 'http://localhost:1234',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/lmstudio/, ''),
        configure: (proxy) => {
          // SEC-07: the app sends only GETs here; refuse a body over 16 KB before it is forwarded
          proxy.on('start', (req, res) => limitStreamedBody(req, res, PLAIN_PROXY_BODY_LIMIT));
          proxy.on('error', () => {
            // Silently ignore connection errors when LMStudio is not running
          });
        },
      },
      '^/api/ollama(/|$)': {
        target: 'http://localhost:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ollama/, ''),
        configure: (proxy) => {
          // SEC-07: the app sends only GETs here; refuse a body over 16 KB before it is forwarded
          proxy.on('start', (req, res) => limitStreamedBody(req, res, PLAIN_PROXY_BODY_LIMIT));
          proxy.on('error', () => {
            // Silently ignore connection errors when Ollama is not running
          });
        },
      },
    },
  },
  preview: {
    headers: securityHeaders,
    cors: false,
  },
});
