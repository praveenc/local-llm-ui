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

  // The server stores the chat in SQLite: it shows in the sidebar after a reload
  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations.getByRole('button', { name: 'Say hello', exact: true }).click();
  await expect(chat.getByText('Hello from the fake model.')).toBeVisible();
});

test('the text of each reply step starts a new paragraph, live and after a reload', async ({
  page,
  fakeChat,
}) => {
  const result = { results: [{ title: 'A result', url: 'https://example.com', content: 'Text' }] };
  await fakeChat([
    { content: 'Checking the step ' },
    { content: 'separator first.' },
    { toolCall: { id: 'call-1', name: 'webSearch', args: { query: 'steps' } } },
    { toolResult: { id: 'call-1', name: 'webSearch', result } },
    { content: 'The separator check is done.' },
  ]);
  await page.goto('/');
  await sendMessage(page, 'Check the step separator');
  const chat = page.getByRole('main');
  const first = chat.getByText('Checking the step separator first.', { exact: true });
  const second = chat.getByText('The separator check is done.', { exact: true });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();

  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations
    .getByRole('button', { name: 'Check the step separator', exact: true })
    .click();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
});

test('a step that the user opens stays open when the reply is saved', async ({
  page,
  fakeChat,
}) => {
  const result = { results: [{ title: 'A result', url: 'https://example.com', content: 'Text' }] };
  await fakeChat([
    { toolCall: { id: 'call-1', name: 'webSearch', args: { query: 'open steps' } } },
    { toolResult: { id: 'call-1', name: 'webSearch', result } },
    { content: 'The open step check is done.' },
  ]);
  // Hold the save of the reply until the step is open
  let save = () => {};
  const opened = new Promise<void>((resolve) => (save = resolve));
  await page.route('**/api/storage/messages.add', async (route) => {
    if (route.request().postData()?.includes('The open step check is done.')) await opened;
    await route.continue();
  });
  await page.goto('/');
  await sendMessage(page, 'Check the open step');

  const chat = page.getByRole('main');
  await chat.getByRole('button', { name: /1 search/ }).click();
  const step = chat.getByRole('button', { name: /Web search/ });
  await expect(step).toBeVisible();
  save();
  // The buttons under the reply show after the save
  await expect(chat.getByRole('button', { name: 'Helpful', exact: true })).toBeVisible();
  await expect(step).toBeVisible();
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

test('a reply keeps its tool step in place after a reload, and the next request sends it', async ({
  page,
  fakeChat,
}) => {
  const result = { results: [{ title: 'A result', url: 'https://example.com', content: 'Text' }] };
  await fakeChat([
    { content: 'Let me look.' },
    { toolCall: { id: 'call-1', name: 'webSearch', args: { query: 'news' } } },
    { toolResult: { id: 'call-1', name: 'webSearch', result } },
    { content: 'Found it.' },
  ]);
  await page.goto('/');
  await sendMessage(page, 'Look it up');
  const chat = page.getByRole('main');
  await expect(chat.getByText('Found it.')).toBeVisible();

  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations.getByRole('button', { name: 'Look it up', exact: true }).click();

  // The tool row is between the text before it and the text after it, as in the stream
  const before = chat.getByText('Let me look.', { exact: true });
  const toolRow = chat.getByRole('button', { name: /1 search/ });
  const after = chat.getByText('Found it.', { exact: true });
  const top = async (locator: typeof before) => (await locator.boundingBox())!.y;
  await expect(after).toBeVisible();
  expect(await top(before)).toBeLessThan(await top(toolRow));
  expect(await top(toolRow)).toBeLessThan(await top(after));

  // The next request holds the reply's tool call and its result
  const sent = page.waitForRequest('**/api/ollama-aisdk/chat');
  await sendMessage(page, 'And?');
  const body = (await sent).postDataJSON() as {
    messages: Array<{ role: string; parts?: Array<{ type: string }> }>;
  };
  const reply = body.messages.find((m) => m.role === 'assistant');
  expect(reply?.parts?.map((p) => p.type)).toEqual(['text', 'tool-call', 'tool-result', 'text']);
});
