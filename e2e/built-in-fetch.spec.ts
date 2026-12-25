import { FAKE_MODEL, expect, sendMessage, test } from './fixtures';

test('the built-in FetchV2 server goes with a chat until the user turns it off', async ({
  page,
}) => {
  await page.route('**/api/ollama/api/tags', (route) =>
    route.fulfill({
      json: { models: [{ name: FAKE_MODEL, capabilities: ['completion', 'tools'] }] },
    })
  );
  const sent: unknown[] = [];
  await page.route('**/api/ollama-aisdk/chat', async (route) => {
    const body = route.request().postDataJSON() as { mcpServers?: Array<{ args: string[] }> };
    sent.push(body.mcpServers?.map((server) => server.args[0]));
    await route.fulfill({
      headers: { 'Content-Type': 'text/event-stream' },
      body: `data: {"content":"Page answer ${sent.length}."}\n\ndata: [DONE]\n\n`,
    });
  });
  await page.goto('/');
  const chat = page.getByRole('main');
  await expect(chat.getByRole('button', { name: 'MCP tools: 1' })).toBeVisible();
  await sendMessage(page, 'Read the example page');
  await expect(chat.getByText('Page answer 1.')).toBeVisible();

  await page.getByRole('button', { name: 'Preferences' }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  await preferences.getByRole('tab', { name: 'MCP Servers' }).click();
  await preferences.getByRole('switch', { name: 'Let the model read web pages' }).click();
  await preferences.getByRole('button', { name: 'Done' }).click();
  await sendMessage(page, 'Read it again');
  await expect(chat.getByText('Page answer 2.')).toBeVisible();

  expect(sent).toEqual([[expect.stringMatching(/^fetchv2-mcp-server@/)], undefined]);
});
