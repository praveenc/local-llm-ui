import { FAKE_MODEL, expect, test } from './fixtures';

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

test('an attached image leaves the chat input as soon as the message is sent', async ({ page }) => {
  // This spec only: the fake model reads images. A later route wins over the fixture's route.
  await page.route('**/api/ollama/api/tags', (route) =>
    route.fulfill({
      json: { models: [{ name: FAKE_MODEL, capabilities: ['completion', 'vision'] }] },
    })
  );
  // Hold the reply, so that the chat streams until the test releases it
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/ollama-aisdk/chat', async (route) => {
    await held;
    await route.fulfill({
      headers: { 'Content-Type': 'text/event-stream' },
      body: `data: ${JSON.stringify({ content: 'I see a pixel.' })}\n\ndata: [DONE]\n\n`,
    });
  });

  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Message' });
  await expect(input).toBeEnabled();
  await page.getByLabel('Upload files').setInputFiles({
    name: 'pixel-attach.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  const composer = page.locator('form').filter({ has: input });
  const chip = composer.getByRole('button', { name: 'Remove attachment' });
  await expect(chip).toHaveCount(1);

  await input.fill('What is in this image?');
  await page.getByRole('button', { name: 'Submit' }).click();

  // The reply still streams, and the chip is already gone from the chat input
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(chip).toHaveCount(0);

  release();
  await expect(page.getByRole('main').getByText('I see a pixel.')).toBeVisible();
  await expect(chip).toHaveCount(0);
});
