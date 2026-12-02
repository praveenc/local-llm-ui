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
