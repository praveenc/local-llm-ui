import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AskUserRequest } from '../../../utils/askUser';
import { AskUserPanel } from '../AskUserPanel';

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

/** The body of the one POST to the answer route */
function mockAnswerRoute(status = 200, body: unknown = { answered: true }) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    sent: () => {
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('/api/ask-user/answer');
      return JSON.parse(init.body as string) as unknown;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('AskUserPanel', () => {
  it('asks one question at a time, with a tab for each, and sends the answers', async () => {
    const { sent } = mockAnswerRoute();
    const user = userEvent.setup();
    render(<AskUserPanel request={REQUEST} />);

    const panel = screen.getByRole('region', { name: 'Questions from the model' });
    expect(panel).toHaveTextContent('Which format do you want?');
    expect(panel).not.toHaveTextContent('Which topics?');
    expect(screen.getByRole('button', { name: 'Format' })).toHaveAttribute('aria-current', 'step');
    // The focus is on the first choice, so the keyboard works at once
    expect(screen.getByRole('radio', { name: /Table/ })).toHaveFocus();

    await user.click(screen.getByRole('radio', { name: /List/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('button', { name: 'Format, answered' })).toBeVisible();
    expect(panel).toHaveTextContent('Which topics? (pick one or more)');

    await user.click(screen.getByRole('checkbox', { name: /Speed/ }));
    await user.type(screen.getByRole('textbox', { name: 'Other answer: Topics' }), 'Support');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: ['List'] }, { selected: ['Speed'], other: 'Support' }],
    });
    expect(await screen.findByText('Answer sent. Waiting for the model…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('works with the keyboard: numbers pick, Enter goes on, arrows change the question', async () => {
    const { sent } = mockAnswerRoute();
    const user = userEvent.setup();
    render(<AskUserPanel request={REQUEST} />);

    await user.keyboard('2');
    expect(screen.getByRole('radio', { name: /List/ })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('checkbox', { name: /Cost/ })).toHaveFocus();
    await user.keyboard('1');
    await user.keyboard('2');
    expect(screen.getByRole('checkbox', { name: /Cost/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Speed/ })).toBeChecked();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByText('Which format do you want?')).toBeVisible();
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Enter}');

    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: ['List'] }, { selected: ['Cost', 'Speed'] }],
    });
  });

  it('typing in Other replaces the one choice', async () => {
    const { sent } = mockAnswerRoute();
    const user = userEvent.setup();
    render(<AskUserPanel request={{ ...REQUEST, questions: [REQUEST.questions[0]] }} />);
    await user.click(screen.getByRole('radio', { name: /Table/ }));
    await user.type(screen.getByRole('textbox', { name: 'Other answer: Format' }), 'Prose');
    expect(screen.getByRole('radio', { name: /Other/ })).toBeChecked();
    // Enter in the text field sends: this is the last question
    await user.keyboard('{Enter}');
    expect(sent()).toEqual({
      requestId: REQUEST.requestId,
      answers: [{ selected: [], other: 'Prose' }],
    });
  });

  it('asks for an answer before it goes on', async () => {
    const { fetchMock } = mockAnswerRoute();
    const user = userEvent.setup();
    render(<AskUserPanel request={REQUEST} />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick an answer, or type your own.');
    expect(screen.getByText('Which format do you want?')).toBeVisible();
    // Submit from the last tab goes back to the question with no answer
    await user.click(screen.getByRole('button', { name: 'Topics' }));
    await user.click(screen.getByRole('checkbox', { name: /Cost/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByText('Which format do you want?')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Answer this question first.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says why an answer was not sent, and lets you try again', async () => {
    mockAnswerRoute(404, { error: 'This question has ended' });
    const user = userEvent.setup();
    render(<AskUserPanel request={{ ...REQUEST, questions: [REQUEST.questions[0]] }} />);
    await user.click(screen.getByRole('radio', { name: /List/ }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your answer was not sent: This question has ended'
    );
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('counts down the time left, with minutes for screen readers', () => {
    vi.useFakeTimers({ now: 0 });
    try {
      render(<AskUserPanel request={{ ...REQUEST, expiresAt: 125_000 }} />);
      const panel = screen.getByRole('region', { name: 'Questions from the model' });
      expect(panel).toHaveTextContent('2:05');
      expect(screen.getByText('3 minutes left to answer')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(70_000));
      expect(panel).toHaveTextContent('0:55');
      expect(screen.getByText('Less than 1 minute left to answer')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(60_000));
      expect(panel).toHaveTextContent('0:00');
      expect(screen.getByText('No time left to answer')).toBeInTheDocument();
      // The clock stops at 0:00
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says 1 minute at 60 seconds', () => {
    vi.useFakeTimers({ now: 0 });
    try {
      render(<AskUserPanel request={{ ...REQUEST, expiresAt: 60_000 }} />);
      expect(screen.getByText('1 minute left to answer')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves between the checkboxes with the up and down arrows', async () => {
    const user = userEvent.setup();
    render(<AskUserPanel request={{ ...REQUEST, questions: [REQUEST.questions[1]] }} />);
    expect(screen.getByRole('checkbox', { name: /Cost/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('checkbox', { name: /Speed/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('checkbox', { name: /Other/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('checkbox', { name: /Other/ })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('checkbox', { name: /Speed/ })).toHaveFocus();
  });

  it('moves the focus to the Other field only when Other is checked', async () => {
    const user = userEvent.setup();
    render(<AskUserPanel request={{ ...REQUEST, questions: [REQUEST.questions[1]] }} />);
    const other = screen.getByRole('checkbox', { name: /Other/ });
    const field = screen.getByRole('textbox', { name: 'Other answer: Topics' });
    await user.click(other);
    expect(field).toHaveFocus();
    await user.click(other);
    expect(other).not.toBeChecked();
    expect(field).not.toHaveFocus();
  });

  it('shows no clock without a deadline', () => {
    render(<AskUserPanel request={REQUEST} />);
    expect(screen.queryByText(/left to answer/)).not.toBeInTheDocument();
  });
});
