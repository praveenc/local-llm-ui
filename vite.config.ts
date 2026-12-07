import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { type PreviewServer, type ViteDevServer, defineConfig } from 'vite';

import { createLocalApi } from './server/app.ts';
import { securityHeaders } from './server/static.ts';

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
  // Vite sends these on what it serves itself (HTML, modules, public/); not on the /api routes
  server: {
    headers: securityHeaders,
    // The app calls only its own origin. Vite's CORS middleware would answer preflights from other
    // localhost ports before the /api guard runs (SEC-13), so it stays off
    cors: false,
  },
  preview: {
    headers: securityHeaders,
    cors: false,
  },
  // The server build (`vite build --ssr server/main.ts`) needs no copy of public/
  environments: { ssr: { build: { copyPublicDir: false } } },
});
