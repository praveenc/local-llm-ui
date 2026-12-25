/**
 * Shared setup for the browser scenarios.
 *
 * - `pageGuard` (automatic): a scenario fails when the page throws or logs `console.error`.
 *   A runtime error that a unit test cannot see then fails the run.
 * - A fake Ollama and a fake Splash, each with one model, so that a run does not depend on a
 *   local model server.
 * - A fake MCP check: each server is connected and has one tool. No server starts.
 * - `fakeChat(events)`: the chat route answers with these SSE events, in the format of
 *   `server/chat-stream.ts`, then `[DONE]`. `fakeSplashChat(events)` does the same for Splash.
 */
import { test as base, expect } from '@playwright/test';

export const FAKE_MODEL = 'e2e-model:1b';
export const SPLASH_MODEL = 'splash-e2e-model';

type ChatEvent = Record<string, unknown>;

interface Fixtures {
  pageGuard: void;
  fakeChat: (events: ChatEvent[]) => Promise<void>;
  fakeSplashChat: (events: ChatEvent[]) => Promise<void>;
}

export const test = base.extend<Fixtures>({
  pageGuard: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(`Uncaught: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
      });
      await page.route('**/api/ollama/api/tags', (route) =>
        route.fulfill({ json: { models: [{ name: FAKE_MODEL, capabilities: ['completion'] }] } })
      );
      await page.route('**/api/splash/models', (route) =>
        route.fulfill({
          json: {
            models: [{ id: SPLASH_MODEL, vision: false, reasoningEfforts: ['low', 'high'] }],
          },
        })
      );
      // The built-in FetchV2 server is on by default. A scenario must not start or download it.
      await page.route('**/api/bedrock-aisdk/mcp-status', async (route) => {
        const { mcpServers } = route.request().postDataJSON() as {
          mcpServers: Array<{ id: string; name: string }>;
        };
        const servers = mcpServers.map(({ id, name }) => ({
          id,
          name,
          status: 'connected',
          tools: ['fetch'],
        }));
        await route.fulfill({ json: { servers } });
      });
      await use();
      expect(errors, 'The page threw or logged an error').toEqual([]);
    },
    { auto: true },
  ],

  fakeChat: async ({ page }, use) => {
    await use(async (events) => {
      const body = [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'];
      await page.route('**/api/ollama-aisdk/chat', (route) =>
        route.fulfill({ headers: { 'Content-Type': 'text/event-stream' }, body: body.join('') })
      );
    });
  },

  fakeSplashChat: async ({ page }, use) => {
    await use(async (events) => {
      const body = [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'];
      await page.route('**/api/splash-aisdk/chat', (route) =>
        route.fulfill({ headers: { 'Content-Type': 'text/event-stream' }, body: body.join('') })
      );
    });
  },
});

export { expect };

/** Sends a message in the open chat */
export async function sendMessage(page: import('@playwright/test').Page, text: string) {
  const input = page.getByRole('textbox', { name: 'Message' });
  await expect(input).toBeEnabled();
  await input.fill(text);
  await page.getByRole('button', { name: 'Submit' }).click();
}
