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
  const toggle = page.getByRole('button', { name: 'Let the model ask questions' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await sendMessage(page, 'Compare the plans');

  const form = page.getByRole('form', { name: 'Questions from the model' });
  await expect(form).toBeVisible();
  const chatBody = await page.evaluate(
    () => (globalThis as unknown as { chatBody: unknown }).chatBody
  );
  expect(chatBody).toMatchObject({ enableAskUser: true, askUserTimeoutMinutes: 10 });

  // The keyboard: the arrow key picks the next option, Space checks a check box
  await form.getByRole('radio', { name: /Table/ }).focus();
  // Radix moves the focus after a timeout and checks the radio only while the key is down, as
  // in a real key press. `press` would release the key before the focus moves.
  await page.keyboard.down('ArrowDown');
  await expect(form.getByRole('radio', { name: 'List' })).toBeChecked();
  await page.keyboard.up('ArrowDown');
  await form.getByRole('checkbox', { name: 'Cost' }).focus();
  await page.keyboard.press('Space');
  await form.getByRole('textbox', { name: 'Other answer: Topics' }).fill('Support');
  await form.getByRole('button', { name: 'Submit' }).click();

  const chat = page.getByRole('main');
  await expect(chat.getByText('Here is the list.')).toBeVisible();
  await expect(form).toBeHidden();
  const answers = chat.getByLabel('Your answers');
  await expect(answers).toContainText('List');
  await expect(answers).toContainText('Cost, Support');
  const answerBody = await page.evaluate(
    () => (globalThis as unknown as { answerBody: unknown }).answerBody
  );
  expect(answerBody).toEqual({
    requestId: '11111111-2222-4333-8444-555555555555',
    answers: [{ selected: ['List'] }, { selected: ['Cost'], other: 'Support' }],
  });

  // The answers are stored with the reply: they show again after a reload
  await page.reload();
  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await conversations.getByRole('button', { name: 'Compare the plans', exact: true }).click();
  await expect(chat.getByLabel('Your answers')).toContainText('Cost, Support');
});
