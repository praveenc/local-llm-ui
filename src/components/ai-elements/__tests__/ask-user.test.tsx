import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ToolCallPart } from '../../../types/ai-messages';
import type { AskUserRequest } from '../../../utils/askUser';
import { WorkRow } from '../work-row';

const REQUEST: AskUserRequest = {
  requestId: '11111111-2222-4333-8444-555555555555',
  toolCallId: 'c1',
  questions: [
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
  ],
};

const part = (overrides: Partial<ToolCallPart>): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 'c1',
  toolName: 'ask_user',
  args: {},
  status: 'pending',
  ...overrides,
});

const renderRow = (toolCall: ToolCallPart, isRunning = true) =>
  render(<WorkRow toolCalls={[toolCall]} isRunning={isRunning} hasText={false} />);

/** The body of the one POST to the answer route */
function mockAnswerRoute(status = 200, body: unknown = { answered: true }) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return () => {
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/ask-user/answer');
    return JSON.parse(init.body as string) as unknown;
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('ask_user questions', () => {
  it('opens the row, and sends one choice, several choices, and Other', async () => {
    const sent = mockAnswerRoute();
    const user = userEvent.setup();
    renderRow(part({ askUser: REQUEST }));

    expect(screen.getAllByText('Waiting for your answer')[0]).toBeVisible();
    const form = screen.getByRole('form', { name: 'Questions from the model' });
    expect(form).toBeVisible();
    expect(screen.getByRole('group', { name: /Format/ })).toBeVisible();

    await user.click(screen.getByRole('radio', { name: /Table/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Speed' }));
    await user.type(screen.getByRole('textbox', { name: 'Other answer: Topics' }), 'Support');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: ['Table'] }, { selected: ['Speed'], other: 'Support' }],
    });
    expect(await screen.findByText('Answer sent. Waiting for the model…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('works with the keyboard alone', async () => {
    const sent = mockAnswerRoute();
    const user = userEvent.setup();
    renderRow(part({ askUser: REQUEST }));

    // The arrow key moves to the next option and Space picks it. (In a real browser the arrow
    // also picks it: the browser scenario checks that.)
    screen.getByRole('radio', { name: /Table/ }).focus();
    await user.keyboard('{ArrowDown} ');
    expect(screen.getByRole('radio', { name: 'List' })).toBeChecked();
    await user.tab(); // the Other text field of the first question
    await user.tab(); // Cost
    await user.keyboard(' ');
    expect(screen.getByRole('checkbox', { name: 'Cost' })).toBeChecked();
    await user.tab(); // Speed
    await user.tab(); // Other
    await user.tab(); // the Other text field of the second question
    await user.keyboard('{Enter}');

    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: ['List'] }, { selected: ['Cost'] }],
    });
  });

  it('typing in Other replaces the one choice', async () => {
    const sent = mockAnswerRoute();
    const user = userEvent.setup();
    renderRow(part({ askUser: REQUEST }));
    await user.click(screen.getByRole('radio', { name: /Table/ }));
    await user.type(screen.getByRole('textbox', { name: 'Other answer: Format' }), 'Prose');
    expect(screen.getByRole('radio', { name: 'Other' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Cost' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: [], other: 'Prose' }, { selected: ['Cost'] }],
    });
  });

  it('asks for an answer to each question before it sends', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderRow(part({ askUser: REQUEST }));
    await user.click(screen.getByRole('radio', { name: /Table/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Answer each question.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says why an answer was not sent, and lets you try again', async () => {
    mockAnswerRoute(404, { error: 'This question has ended' });
    const user = userEvent.setup();
    renderRow(part({ askUser: REQUEST }));
    await user.click(screen.getByRole('radio', { name: 'List' }));
    await user.click(screen.getByRole('checkbox', { name: 'Cost' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your answer was not sent: This question has ended'
    );
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('shows the answers read-only, also in a stored chat', () => {
    renderRow(
      part({
        status: 'complete',
        result: {
          answered: true,
          answers: [
            { header: 'Format', question: 'Which format?', selected: ['Table'] },
            { header: 'Topics', question: 'Which topics?', selected: ['Cost'], other: 'Support' },
          ],
        },
      }),
      false
    );
    expect(screen.getByLabelText('Your answers')).toHaveTextContent(
      'Format · Which format?TableTopics · Which topics?Cost, Support'
    );
    expect(screen.getByText('Cost, Support')).toBeVisible();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('says when the questions were not answered in time', () => {
    renderRow(
      part({ status: 'complete', result: { answered: false, reason: 'No answer' } }),
      false
    );
    expect(screen.getByText('Questions from the model: not answered')).toBeVisible();
  });
});
