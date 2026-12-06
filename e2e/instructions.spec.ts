import { expect, sendMessage, test } from './fixtures';

/**
 * A page script records the body of the chat request and sends a short reply. The server
 * routes have their own tests for the system message.
 */
test('the instructions from Preferences go first in the chat request', async ({ page }) => {
  await page.addInitScript(() => {
    const realFetch = globalThis.fetch.bind(globalThis);
    const record = globalThis as unknown as Record<string, unknown>;
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith('/api/ollama-aisdk/chat')) return realFetch(input, init);
      record.chatBody = JSON.parse(String(init?.body));
      const body = 'data: {"content":"Done."}\n\ndata: [DONE]\n\n';
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Preferences' }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  await preferences.getByRole('tab', { name: 'Chat' }).click();
  const box = preferences.getByRole('textbox', { name: 'Instructions' });
  // The default instructions are in the box, so Reset to default has nothing to do
  await expect(box).toHaveValue(/^Ask clarifying questions/);
  await expect(preferences.getByRole('button', { name: 'Reset to default' })).toBeDisabled();
  await box.fill('No preamble.');
  await preferences.getByRole('button', { name: 'Done' }).click();

  await sendMessage(page, 'Hello');
  await expect(page.getByRole('main').getByText('Done.')).toBeVisible();
  const chatBody = await page.evaluate(
    () => (globalThis as unknown as { chatBody: { messages: unknown[] } }).chatBody
  );
  expect(chatBody.messages[0]).toEqual({ role: 'system', content: 'No preamble.' });
  expect(chatBody.messages[1]).toMatchObject({ role: 'user', content: 'Hello' });
});
