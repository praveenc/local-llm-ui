import { FAKE_MODEL, expect, sendMessage, test } from './fixtures';

/**
 * The chat stream stays open while the model waits for the answer, and `route.fulfill` can only
 * send a whole body. So a page script answers the chat request with a stream that sends the
 * question, waits for the POST of the answer, and then sends the tool result with the answers.
 * The server side (the tool, the wait, the answer route) has its own tests in
 * server/__tests__/ask-user.test.ts.
 */
test('the model asks a question, the user answers, and the reply goes on', async ({ page }) => {
  // A model that can use tools: the toggle does nothing for one that cannot
  await page.route('**/api/ollama/api/tags', (route) =>
    route.fulfill({
      json: { models: [{ name: FAKE_MODEL, capabilities: ['completion', 'tools'] }] },
    })
  );
  await page.addInitScript(() => {
    const realFetch = globalThis.fetch.bind(globalThis);
    let release: ((body: string) => void) | undefined;
    const record = globalThis as unknown as Record<string, unknown>;
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/ask-user/answer')) {
        record.answerBody = JSON.parse(String(init?.body));
        release?.(String(init?.body));
        return Response.json({ answered: true });
      }
      if (!url.endsWith('/api/ollama-aisdk/chat')) return realFetch(input, init);
      record.chatBody = JSON.parse(String(init?.body));
      const encoder = new TextEncoder();
      const sse = (event: unknown) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
      const questions = [
        {
          header: 'Format',
          question: 'Which format do you want?',
          options: [{ label: 'Table', description: 'Rows and columns' }, { label: 'List' }],
          multiSelect: false,
        },
        {
          header: 'Topics',
          question: 'Which topics?',
          options: [{ label: 'Cost' }, { label: 'Speed' }],
          multiSelect: true,
        },
      ];
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(sse({ toolCall: { id: 'call-1', name: 'ask_user', args: {} } }));
          controller.enqueue(
            sse({
              askUser: {
                requestId: '11111111-2222-4333-8444-555555555555',
                toolCallId: 'call-1',
                questions,
                expiresAt: Date.now() + 600_000,
              },
            })
          );
          const { answers } = JSON.parse(await new Promise<string>((r) => (release = r))) as {
            answers: { selected: string[]; other?: string }[];
          };
          const result = {
            answered: true,
            answers: questions.map((q, i) => ({
              header: q.header,
              question: q.question,
              ...answers[i],
            })),
          };
          controller.enqueue(sse({ toolResult: { id: 'call-1', name: 'ask_user', result } }));
          controller.enqueue(sse({ content: 'Here is the list.' }));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });

  await page.goto('/');
  // The setting is in Preferences → Chat, on by default
  await page.getByRole('button', { name: 'Preferences' }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  await preferences.getByRole('tab', { name: 'Chat' }).click();
  await expect(
    preferences.getByRole('switch', { name: /Let the model ask questions/ })
  ).toBeChecked();
  await preferences.getByRole('button', { name: 'Done' }).click();
  await sendMessage(page, 'Compare the plans');

  // The panel above the chat input asks one question at a time
  const panel = page.getByRole('region', { name: 'Questions from the model' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Which format do you want?');
  await expect(panel).toContainText('10 minutes left to answer');
  const chatBody = await page.evaluate(
    () => (globalThis as unknown as { chatBody: unknown }).chatBody
  );
  expect(chatBody).toMatchObject({ enableAskUser: true, askUserTimeoutMinutes: 10 });

  // The keyboard alone. The focus starts on the first choice. Radix moves the focus after a
  // timeout and checks the radio only while the key is down, as in a real key press: `press`
  // would release the key before the focus moves.
  await expect(panel.getByRole('radio', { name: /Table/ })).toBeFocused();
  await page.keyboard.down('ArrowDown');
  await expect(panel.getByRole('radio', { name: /List/ })).toBeChecked();
  await page.keyboard.up('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(panel).toContainText('Which topics?');
  await expect(panel.getByRole('checkbox', { name: /Cost/ })).toBeFocused();
  await page.keyboard.press('Space');
  await panel.getByRole('textbox', { name: 'Other answer: Topics' }).fill('Support');
  await page.keyboard.press('Enter');

  const chat = page.getByRole('main');
  await expect(chat.getByText('Here is the list.')).toBeVisible();
  await expect(panel).toBeHidden();
  const answerBody = await page.evaluate(
    () => (globalThis as unknown as { answerBody: unknown }).answerBody
  );
  expect(answerBody).toEqual({
    requestId: '11111111-2222-4333-8444-555555555555',
    answers: [{ selected: ['List'] }, { selected: ['Cost'], other: 'Support' }],
  });

  // The reply shows the answers in one line of its work row, also after a reload
  const questionsLine = () => chat.getByRole('button', { name: /^Questions/ });
  await chat.getByRole('button', { name: /1 question set/ }).click();
  await expect(questionsLine()).toContainText('Format: List · Topics: Cost, Support');
  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations.getByRole('button', { name: 'Compare the plans', exact: true }).click();
  await chat.getByRole('button', { name: /1 question set/ }).click();
  await expect(questionsLine()).toContainText('Format: List · Topics: Cost, Support');
});

test('questions that do not fit give a short reason, and the raw error is in the details', async ({
  page,
  fakeChat,
}) => {
  // Lfm2.5 1.2B put `options` next to `questions`, not in each question (issue #316)
  const args = {
    questions: [{ header: 'What is TypeSafe?', question: 'Which part do you want?' }],
    options: [{ label: 'Installation' }, { label: 'Usage' }],
  };
  const raw = `AI_InvalidToolInputError: Invalid input for tool ask_user: AI_TypeValidationError: Type validation failed: Value: ${JSON.stringify(args)}`;
  await fakeChat([
    { toolCall: { id: 'call-bad', name: 'ask_user', args } },
    { toolResult: { id: 'call-bad', name: 'ask_user', error: raw } },
    { content: 'TypeSafe Jev answers typed questions.' },
  ]);
  await page.goto('/');
  await sendMessage(page, 'Tell me how to use TypeSafe Jev');

  const chat = page.getByRole('main');
  await expect(chat.getByText('TypeSafe Jev answers typed questions.')).toBeVisible();
  const reason = chat.getByText(
    'The model sent the questions in a format that the app cannot use.'
  );
  const openQuestionsLine = async () => {
    await chat.getByRole('button', { name: /1 question set/ }).click();
    const line = chat.getByRole('button', { name: /^Questions/ });
    await expect(line).toContainText('Failed');
    await line.click();
    await expect(reason).toBeVisible();
  };
  await openQuestionsLine();
  await expect(chat.getByText(raw)).toBeHidden();
  await chat.getByRole('button', { name: 'Error details' }).click();
  await expect(chat.getByText(raw)).toBeVisible();

  // The stored reply shows the same after a reload
  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations
    .getByRole('button', { name: 'Tell me how to use TypeSafe Jev', exact: true })
    .click();
  await openQuestionsLine();
  await expect(chat.getByText(raw)).toBeHidden();
});
