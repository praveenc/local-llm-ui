import { FAKE_MODEL, expect, test } from './fixtures';

test('first run: choose the providers, then the chat opens and stays set up', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Choose your providers' })).toBeVisible();
  // Ollama only: the fake model server answers for Ollama
  await page.getByRole('switch', { name: /LM Studio/ }).click();
  await page.getByRole('switch', { name: /Splash/ }).click();
  await expect(page.getByRole('status')).toHaveText('1 of 10 on');
  await page.getByRole('button', { name: 'Continue' }).click();

  const input = page.getByRole('textbox', { name: 'Message' });
  await expect(input).toBeEnabled();
  // The first run picks the first local model
  await expect(page.getByRole('button', { name: FAKE_MODEL })).toBeVisible();

  // The server stored the choice: a reload opens the chat, not the setup screen
  await page.reload();
  await expect(input).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Choose your providers' })).toHaveCount(0);
});
