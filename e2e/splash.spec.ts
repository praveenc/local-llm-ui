import { SPLASH_MODEL, expect, sendMessage, test } from './fixtures';

test('Splash: turn it on, pick its model, and the reply shows with its reasoning', async ({
  page,
  fakeSplashChat,
}) => {
  await fakeSplashChat([
    { reasoning: 'Splash thinks about the splash-unique question.' },
    { content: 'Splash answers: splash-unique reply.' },
  ]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Preferences' }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  await preferences.getByRole('switch', { name: 'Use Splash' }).click();
  await preferences.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'e2e-model:1b' }).click();
  await page.getByRole('option', { name: new RegExp(SPLASH_MODEL) }).click();
  await expect(page.getByRole('button', { name: SPLASH_MODEL })).toBeVisible();

  await sendMessage(page, 'splash-unique question');
  const chat = page.getByRole('main');
  await expect(chat.getByText('Splash answers: splash-unique reply.')).toBeVisible();
  await chat
    .getByRole('button', { name: /thought|thinking|reasoning/i })
    .first()
    .click();
  await expect(chat.getByText('Splash thinks about the splash-unique question.')).toBeVisible();
});
