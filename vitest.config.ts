import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // Playwright runs e2e/ (make e2e)
    exclude: [...configDefaults.exclude, 'e2e/**'],
    css: true,
    // One jsdom per worker instead of one per file (keeps per-file isolation)
    pool: 'vmThreads',
  },
});
