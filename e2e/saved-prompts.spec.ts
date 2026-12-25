import { expect, test } from './fixtures';

test('a prompt written in the Saved Prompts dialog can be used with /', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Saved prompts', exact: true }).click();
  await page.getByRole('button', { name: 'Manage prompts' }).click();
  const list = page.getByRole('dialog', { name: 'Saved Prompts' });
  await list.getByRole('button', { name: 'New prompt' }).click();

  const editor = page.getByRole('dialog', { name: 'New Prompt' });
  await editor.getByLabel('Prompt Name').fill('E2E written prompt');
  await editor.getByLabel('Prompt Text').fill('First line.\nSecond line.');
  // A click outside does not discard the typed text
  await page.mouse.click(5, 5);
  await expect(editor.getByLabel('Prompt Text')).toHaveValue('First line.\nSecond line.');
  await editor.getByRole('button', { name: 'Save' }).click();

  await expect(editor).toBeHidden();
  await expect(list.getByRole('row', { name: /E2E written prompt/ })).toBeVisible();
  await list.getByRole('button', { name: 'Done' }).click();

  const input = page.getByRole('textbox', { name: 'Message' });
  await input.pressSequentially('/written');
  await input.press('Enter');
  await expect(input).toHaveValue('First line.\nSecond line.');
});
