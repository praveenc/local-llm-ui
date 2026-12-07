import { expect, sendMessage, test } from './fixtures';

test.use({ viewport: { width: 390, height: 844 } });

test('on a phone, a chat picked in the navigation sheet opens and the sheet closes', async ({
  page,
  fakeChat,
}) => {
  await fakeChat([{ content: 'Hello from the fake model.' }]);
  await page.goto('/');
  await sendMessage(page, 'Say hello from a phone');
  const chat = page.getByRole('main');
  await expect(chat.getByText('Hello from the fake model.')).toBeVisible();
  // The header buttons stay clear of the toast, which takes the full width on a phone
  await expect(page.getByText('Reply ready')).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(chat.getByText('Hello from the fake model.')).toHaveCount(0);

  // One sidebar only: the desktop one is not mounted on a phone
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const sheet = page.getByRole('dialog', { name: 'Navigation' });
  await expect(
    page.getByRole('navigation', { name: 'Conversations', includeHidden: true })
  ).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Say hello from a phone', exact: true }).click();

  await expect(sheet).toHaveCount(0);
  await expect(chat.getByText('Hello from the fake model.')).toBeVisible();
});
