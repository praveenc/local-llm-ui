import { expect, sendMessage, test } from './fixtures';

test('a reply streams in and the chat is still there after a reload', async ({
  page,
  fakeChat,
}) => {
  await fakeChat([{ content: 'Hello from ' }, { content: 'the fake model.' }]);
  await page.goto('/');
  await sendMessage(page, 'Say hello');

  const chat = page.getByRole('main');
  await expect(chat.getByText('Say hello')).toBeVisible();
  await expect(chat.getByText('Hello from the fake model.')).toBeVisible();

  // The chat is stored in IndexedDB: it shows in the sidebar after a reload
  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations.getByRole('button', { name: 'Say hello', exact: true }).click();
  await expect(chat.getByText('Hello from the fake model.')).toBeVisible();
});

test('the inference sliders have names and move with the keyboard', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Inference settings' }).click();
  const maxTokens = page.getByRole('slider', { name: 'Max Tokens' });
  const start = Number(await maxTokens.getAttribute('aria-valuenow'));
  await maxTokens.focus();
  await page.keyboard.press('ArrowRight');
  await expect(maxTokens).toHaveAttribute('aria-valuenow', String(start + 256));
  await expect(page.getByRole('slider', { name: 'Max Tool Steps' })).toBeVisible();
});
