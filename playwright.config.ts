/**
 * Browser scenarios (`make e2e`). They run the real dev server and the real UI in Chromium.
 *
 * - The server gets a new temporary HOME, so the real `~/.local-llm-ui/` cannot change a
 *   result, and the first-run screen shows each time.
 * - Model providers are faked in the browser (`e2e/fixtures.ts`). The server's chat proxies
 *   have their own HTTP tests in `server/__tests__/`.
 * - `setup` goes through the first-run screen. The other scenarios start after it.
 */
import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 5199;
// The workers load this file again: they must use the server's HOME, not make a new one
process.env.E2E_HOME ??= mkdtempSync(join(tmpdir(), 'local-llm-ui-e2e-'));

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /first-run\.spec\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /first-run\.spec\.ts/,
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    env: { HOME: process.env.E2E_HOME },
    timeout: 60_000,
  },
});
