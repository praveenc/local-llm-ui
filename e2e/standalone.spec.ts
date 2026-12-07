/**
 * The built standalone server (`dist-server/main.js`), with no Vite: the `standalone` project of
 * playwright.config.ts. The `pageGuard` fixture fails a scenario on a page error or console.error.
 */
import { expect, test } from './fixtures';

test('the built server shows the first-run screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Choose your providers' })).toBeVisible();
});

test('the built server answers /api/providers', async ({ request }) => {
  const reply = await request.get('/api/providers');
  expect(reply.status()).toBe(200);
  expect(await reply.json()).toMatchObject({ configured: false });
});

test('the built server refuses a forged Host with 421 (SEC-27)', async ({ request }) => {
  const reply = await request.fetch('/api/providers', {
    headers: { host: 'evil.example:5198' },
  });
  expect(reply.status()).toBe(421);
  expect(await reply.json()).toEqual({ error: 'Unknown host' });
});

test('the built server sends the security headers on the page and on an asset', async ({
  page,
  request,
}) => {
  const html = await request.get('/');
  const script = (await html.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(script).toBeDefined();
  for (const reply of [html, await request.get(script!)]) {
    const headers = reply.headers();
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  }
  // The page loads with no console.error (pageGuard)
  await page.goto('/');
});
