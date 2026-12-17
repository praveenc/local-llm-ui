import { expect, sendMessage, test } from './fixtures';

const search = (output: Record<string, unknown>) => [
  { toolCall: { id: 'call-1', name: 'webSearch', args: { query: 'news' } } },
  { toolResult: { id: 'call-1', name: 'webSearch', result: { query: 'news', ...output } } },
  { content: 'Done.' },
];

test('a failed web search shows a toast with the reason of each provider', async ({
  page,
  fakeChat,
}) => {
  await fakeChat(
    search({
      results: [],
      failures: ['Brave Search: The monthly quota is used up. It resets on 1 Jan.'],
      issues: [
        {
          provider: 'brave',
          kind: 'quota',
          message: 'The monthly quota is used up. It resets on 1 Jan.',
        },
      ],
      error: 'Web search failed. Brave Search: The monthly quota is used up. It resets on 1 Jan.',
    })
  );
  await page.goto('/');
  await sendMessage(page, 'What is new in search quotas?');

  const toast = page
    .getByRole('region', { name: /Notifications/ })
    .getByRole('listitem')
    .filter({ hasText: 'Web search failed' });
  await expect(toast).toContainText('Brave Search: The monthly quota is used up.');
});

test('a fallback after a rate limit shows a warning toast', async ({ page, fakeChat }) => {
  await fakeChat(
    search({
      provider: 'tavily',
      results: [{ title: 'A result', url: 'https://example.com', content: 'Text' }],
      failures: ['Exa: Too many requests at a time. Try again in 12 s.'],
      issues: [
        {
          provider: 'exa',
          kind: 'rate-limited',
          message: 'Too many requests at a time. Try again in 12 s.',
        },
      ],
    })
  );
  await page.goto('/');
  await sendMessage(page, 'What is new after a rate limit?');

  const toast = page
    .getByRole('region', { name: /Notifications/ })
    .getByRole('listitem')
    .filter({ hasText: 'Web search used Tavily' });
  await expect(toast).toContainText('Exa: Too many requests at a time.');
});
