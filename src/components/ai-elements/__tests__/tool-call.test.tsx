import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ToolCallPart } from '../../../types/ai-messages';
import { ToolCall } from '../tool-call';
import { WorkRow } from '../work-row';

const part = (overrides: Partial<ToolCallPart>): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 't1',
  toolName: 'webSearch',
  args: {},
  status: 'complete',
  ...overrides,
});

const searchResult = {
  provider: 'exa',
  results: [
    { title: 'A', url: 'https://www.a.test/x', content: 'x' },
    { title: 'B', url: 'https://b.test/y', content: 'y' },
  ],
};

const renderStep = (toolCall: ToolCallPart) =>
  render(
    <ol>
      <ToolCall toolCall={toolCall} />
    </ol>
  );

describe('ToolCall', () => {
  it('shows the short name and the url of an MCP fetch, with the full name as a tooltip', () => {
    renderStep(part({ toolName: 'fetchv2__fetch', args: { url: 'https://a.test/page' } }));
    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('fetch');
    expect(button).toHaveTextContent('https://a.test/page');
    expect(button).toHaveAttribute('title', 'fetchv2__fetch');
  });

  it('shows the result count, the provider, and the result sites of a web search', () => {
    renderStep(part({ args: { query: 'q' }, result: searchResult }));
    expect(screen.getByRole('button')).toHaveTextContent('2 results · Exa');
    expect(screen.getByText('a.test · b.test')).toBeInTheDocument();
  });

  it('shows only the http and https results of a web search as links', async () => {
    const user = userEvent.setup();
    const results = [
      { title: 'Good', url: 'https://a.test/x' },
      { title: 'Script', url: 'javascript:alert(1)' },
      { title: 'Data', url: 'data:text/html,<b>x</b>' },
    ];
    renderStep(part({ args: { query: 'q' }, result: { results } }));
    await user.click(screen.getByRole('button'));
    expect(screen.getByRole('link', { name: /Good/ })).toHaveAttribute('href', 'https://a.test/x');
    expect(screen.queryByRole('link', { name: /Script|Data/ })).not.toBeInTheDocument();
  });

  it('says Running for an MCP tool and Searching for a search while they wait', () => {
    const { unmount } = renderStep(part({ toolName: 'fetch', status: 'pending' }));
    expect(screen.getByRole('button')).toHaveTextContent('Running…');
    unmount();
    renderStep(part({ status: 'pending' }));
    expect(screen.getByRole('button')).toHaveTextContent('Searching…');
  });

  it('shows a failed tool and its error when opened', async () => {
    const user = userEvent.setup();
    renderStep(part({ toolName: 'fetch', status: 'error', result: 'Connection refused' }));
    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('Failed');
    await user.click(button);
    expect(screen.getByText('Connection refused')).toBeInTheDocument();
  });

  it('gives a short reason for input that does not fit, with the raw error in the details', async () => {
    const user = userEvent.setup();
    const raw =
      'AI_InvalidToolInputError: Invalid input for tool ask_user: AI_TypeValidationError: ' +
      'Type validation failed: Value: {"questions":[{"header":"What is TypeSafe?"';
    const { unmount } = renderStep(
      part({ toolName: 'ask_user', status: 'error', result: raw, args: {} })
    );
    const line = screen.getByRole('button', { name: /^Questions/ });
    expect(line).toHaveTextContent('Failed');
    await user.click(line);
    expect(
      screen.getByText('The model sent the questions in a format that the app cannot use.')
    ).toBeInTheDocument();
    expect(screen.queryByText(raw)).not.toBeInTheDocument();
    const details = screen.getByRole('button', { name: 'Error details' });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    await user.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(raw)).toBeInTheDocument();
    unmount();

    // Every tool gets the same handling, with a general reason
    renderStep(
      part({
        toolName: 'fetch',
        status: 'error',
        result: 'AI_InvalidToolInputError: Invalid input for tool fetch: …',
      })
    );
    await user.click(screen.getByRole('button', { name: /^fetch/ }));
    expect(
      screen.getByText('The model sent input that does not fit this tool.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Error details' })).toBeInTheDocument();
  });

  it('shows the text of an MCP result, not its JSON', async () => {
    const user = userEvent.setup();
    renderStep(
      part({ toolName: 'fetch', result: { content: [{ type: 'text', text: 'Page text' }] } })
    );
    await user.click(screen.getByRole('button'));
    expect(screen.getByText('Page text')).toBeInTheDocument();
  });
});

describe('WorkRow', () => {
  it('summarises the work of a finished reply in one line, collapsed', () => {
    render(
      <WorkRow
        reasoning="plan"
        reasoningMs={4200}
        toolCalls={[part({ args: { query: 'q' }, result: searchResult })]}
        isRunning={false}
        hasText
      />
    );
    const trigger = screen.getByRole('button', { name: /Thought 4 s · 1 search · 2 sources/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('plan')).not.toBeInTheDocument();
  });

  it('shows the step that runs now while the reply streams', () => {
    render(
      <WorkRow
        toolCalls={[part({ args: { query: 'riemann zeros' }, status: 'pending' })]}
        isRunning
        hasText={false}
      />
    );
    expect(screen.getAllByRole('button')[0]).toHaveTextContent('Searching “riemann zeros”');
  });

  it('lists the thinking and each tool call when opened', async () => {
    const user = userEvent.setup();
    render(
      <WorkRow
        reasoning="First I search."
        toolCalls={[
          part({ toolCallId: 'a', args: { query: 'q' }, result: searchResult }),
          part({ toolCallId: 'b', toolName: 'fetch', status: 'error', result: 'boom' }),
        ]}
        isRunning={false}
        hasText
      />
    );
    const trigger = screen.getByRole('button', {
      name: /1 search · 2 sources · 1 fetch call · 1 failed/,
    });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(steps).toHaveTextContent('Thought');
    expect(steps).toHaveTextContent('First I search.');
    expect(steps).toHaveTextContent('Web search');
    expect(steps).toHaveTextContent('Failed');
  });
});

describe('ToolCall with Kiro approvals', () => {
  const kiroPart = (overrides: Partial<ToolCallPart>) =>
    part({ toolName: 'shell', args: { command: 'echo bye' }, ...overrides });

  it('says "Denied", not "Failed", for a tool that the user denied', () => {
    renderStep(
      kiroPart({
        status: 'error',
        result: 'The user rejected this tool call',
        approvals: [{ requestId: 'r1', state: 'answered', kind: 'reject_once' }],
      })
    );
    const line = screen.getByRole('button');
    expect(line).toHaveTextContent('Denied');
    expect(line).not.toHaveTextContent('Failed');
  });

  it('says "Failed" for a real error after an allowed question', () => {
    renderStep(
      kiroPart({
        status: 'error',
        result: 'Command exited with status 1',
        approvals: [{ requestId: 'r1', state: 'answered', kind: 'allow_once' }],
      })
    );
    expect(screen.getByRole('button')).toHaveTextContent('Allowed · Failed');
  });

  it('ends a pending tool whose question was not answered', () => {
    renderStep(
      kiroPart({ status: 'pending', approvals: [{ requestId: 'r1', state: 'not-answered' }] })
    );
    const line = screen.getByRole('button');
    expect(line).toHaveTextContent('Not answered');
    expect(line).not.toHaveTextContent('Running…');
    expect(line).toBeEnabled();
  });

  it('says "Waiting for your answer" while a question is open', () => {
    renderStep(
      kiroPart({
        status: 'pending',
        approvals: [
          {
            requestId: '00000000-0000-4000-8000-00000000000a',
            state: 'open',
            title: 'Review changes',
            review: true,
            options: [
              { optionId: 'a', name: 'Accept changes', kind: 'allow_once' },
              { optionId: 'r', name: 'Reject changes', kind: 'reject_once' },
            ],
          },
        ],
      })
    );
    expect(screen.getByRole('button', { name: /shell/ })).toHaveTextContent(
      'Waiting for your answer'
    );
    expect(screen.getByText('Kiro wants you to review the changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept changes' })).toBeEnabled();
  });
});

describe('ToolCall with Kiro loads', () => {
  it('says what a tool load does, and puts the server in the tooltip', () => {
    renderStep(
      part({
        toolName: 'other',
        args: { id: 'tool::builder-mcp::InternalSearch' },
      })
    );
    const button = screen.getByRole('button');
    expect(screen.getByText('Load tool')).toBeInTheDocument();
    expect(screen.getByText('InternalSearch')).toBeInTheDocument();
    expect(button).not.toHaveTextContent('other');
    expect(button).not.toHaveTextContent('tool::');
    expect(button).toHaveAttribute('title', 'MCP server: builder-mcp');
  });

  it('says what a skill load does', () => {
    renderStep(part({ toolName: 'other', args: { id: 'skill::periscope' } }));
    const button = screen.getByRole('button');
    expect(screen.getByText('Use skill')).toBeInTheDocument();
    expect(screen.getByText('periscope')).toBeInTheDocument();
    expect(button).not.toHaveTextContent('other');
    expect(button).not.toHaveTextContent('skill::');
    // The tooltip says the label, not the raw kind
    expect(button).toHaveAttribute('title', 'Use skill');
  });

  it('says "Tool" and keeps the summary for any other call of the kind other', () => {
    renderStep(part({ toolName: 'other', args: { query: 'something' } }));
    expect(screen.getByText('Tool')).toBeInTheDocument();
    expect(screen.getByText('something')).toBeInTheDocument();
    expect(screen.getByRole('button')).not.toHaveTextContent('other');
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Tool');
  });

  it('does not change the label of a call that is not of the kind other', () => {
    renderStep(part({ toolName: 'fetch', args: { id: 'skill::periscope' } }));
    expect(screen.getByText('fetch')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveTextContent('skill::periscope');
  });
});

describe('ToolCall with a file path', () => {
  const path =
    '/home/user/.kiro/sessions/0123456789abcdef/sess_00000000-0000-4000-8000-000000000000/tool-outputs/result.txt';

  it('shows the base name of a read, in the row and in its tooltip', () => {
    renderStep(part({ toolName: 'read', args: { path, offset: null, limit: 1 } }));
    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('read');
    expect(screen.getByText('result.txt')).toHaveAttribute('title', 'result.txt');
    expect(button.textContent).not.toContain('sess_');
    expect(button.textContent).not.toContain('/home/user');
    expect(document.body.innerHTML).not.toContain('sess_');
  });

  it('shows the base name of a file_path argument', () => {
    renderStep(part({ toolName: 'read', args: { file_path: path } }));
    expect(screen.getByRole('button')).toHaveTextContent('result.txt');
    expect(screen.getByRole('button').textContent).not.toContain('sess_');
  });

  it('keeps a url in full', () => {
    renderStep(part({ toolName: 'fetch', args: { url: 'https://a.test/dir/page' } }));
    expect(screen.getByRole('button')).toHaveTextContent('https://a.test/dir/page');
  });
});

describe('ToolCall with an "always" answer', () => {
  const note = 'Kiro keeps this rule. It may not cover other commands or tools.';
  const shell = (kind: string, extra: Partial<ToolCallPart> = {}) =>
    part({
      toolName: 'run_command',
      args: { command: 'echo hi' },
      approvals: [{ requestId: 'r1', state: 'answered', kind }],
      ...extra,
    });

  it('says that the user chose Always allow, with the scope as a tooltip', () => {
    renderStep(shell('allow_always'));
    const label = screen.getByText(/You chose Always allow/);
    expect(label).toHaveAttribute('title', note);
    expect(screen.queryByText(/Always allowed/)).not.toBeInTheDocument();
  });

  it('says that the user chose Always deny, with the scope as a tooltip', () => {
    renderStep(
      shell('reject_always', { status: 'error', result: 'The user rejected this tool call' })
    );
    expect(screen.getByText('You chose Always deny')).toHaveAttribute('title', note);
  });

  it('shows the scope in words when the row is opened', async () => {
    const user = userEvent.setup();
    renderStep(shell('allow_always'));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    expect(screen.getByText(note)).toBeVisible();
  });

  it('adds no scope to a one-time answer', async () => {
    const user = userEvent.setup();
    renderStep(shell('allow_once', { result: 'ok' }));
    const label = screen.getByText('Allowed');
    expect(label).not.toHaveAttribute('title');
    await user.click(screen.getByRole('button'));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it('keeps the label and the failed state on the row, with room to shrink the summary', () => {
    renderStep(
      shell('allow_always', {
        status: 'error',
        result: 'Command exited with status 1',
        args: { command: 'echo ' + 'very-long-argument-'.repeat(10) },
        toolName: 'search_documentation_with_a_long_name',
      })
    );
    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('You chose Always allow · Failed');
    // The classes keep the row on one line at 390 px: the label does not shrink and the
    // summary and the name cut their text
    const label = screen.getByText(/You chose Always allow/);
    expect(label).toHaveClass('shrink-0');
    expect(screen.getByText(/very-long-argument/)).toHaveClass('min-w-0', 'truncate');
    const name = screen.getByText('search_documentation_with_a_long_name');
    expect(name).toHaveClass('min-w-0', 'truncate');
    expect(name).not.toHaveClass('shrink-0');
    expect(button).toHaveClass('min-w-0', 'w-full');
  });
});
