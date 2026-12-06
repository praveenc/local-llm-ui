import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ToolCallPart } from '../../../types/ai-messages';
import { WorkRow } from '../work-row';

const part = (overrides: Partial<ToolCallPart>): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 'c1',
  toolName: 'ask_user',
  args: {},
  status: 'complete',
  ...overrides,
});

const answered = {
  answered: true,
  answers: [
    { header: 'Format', question: 'Which format?', selected: ['Table'] },
    { header: 'Topics', question: 'Which topics?', selected: ['Cost'], other: 'Support' },
  ],
};

describe('ask_user in the work row', () => {
  it('stays closed while it waits: the questions are in the panel above the chat input', () => {
    render(
      <WorkRow
        reasoning="A long plan of the questions"
        toolCalls={[
          part({
            status: 'pending',
            askUser: {
              requestId: 'r',
              toolCallId: 'c1',
              questions: [
                { header: 'Format', question: 'Which?', options: [], multiSelect: false },
              ],
            },
          }),
        ]}
        isRunning
        hasText={false}
      />
    );
    const trigger = screen.getAllByRole('button')[0];
    expect(trigger).toHaveTextContent('Waiting for your answer');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('A long plan of the questions')).not.toBeInTheDocument();
  });

  it('shows the answers as one line, and the whole list when you open the line', async () => {
    const user = userEvent.setup();
    render(<WorkRow toolCalls={[part({ result: answered })]} isRunning={false} hasText />);
    await user.click(screen.getAllByRole('button')[0]);

    const line = screen.getByRole('button', { name: /Questions/ });
    expect(line).toHaveTextContent('Format: Table · Topics: Cost, Support');
    expect(screen.queryByLabelText('Your answers')).not.toBeInTheDocument();
    await user.click(line);
    expect(screen.getByLabelText('Your answers')).toHaveTextContent(
      'Format · Which format?TableTopics · Which topics?Cost, Support'
    );
  });

  it('says when the questions were not answered', async () => {
    const user = userEvent.setup();
    render(
      <WorkRow
        toolCalls={[part({ result: { answered: false, reason: 'No answer' } })]}
        isRunning={false}
        hasText
      />
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.getByRole('button', { name: /Questions/ })).toHaveTextContent('Not answered');
  });
});
