/**
 * A single line break in Markdown text shows as a line break (#237).
 * Without it, "1\n2\n3" shows as "1 2 3" in a reply, in your own message, and in the thinking text.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { UnifiedModel } from '../../../hooks/useAllModels';
import ChatContainer from '../../chat/ChatContainer';
import { MessageResponse } from '../message';
import { WorkRow } from '../work-row';

// A chat that keeps what you send: sendMessage adds your message, as the real hook does
vi.mock('../../../hooks/useBedrockChat', async () => {
  const { useState: useChatState } = await import('react');
  return {
    useBedrockChat: () => {
      const [messages, setMessages] = useChatState<unknown[]>([]);
      return {
        messages,
        status: 'idle',
        error: null,
        wasInterrupted: false,
        streamStatus: null,
        sendMessage: async (body: string) => {
          setMessages((previous) => [
            ...previous,
            { id: `u${previous.length}`, role: 'user', parts: [{ type: 'text', text: body }] },
          ]);
        },
        regenerate: vi.fn(),
        retryLast: vi.fn(),
        forkAndSend: vi.fn(),
        editAndResend: vi.fn(),
        rateMessage: vi.fn(),
        stopGeneration: vi.fn(),
        clearMessages: vi.fn(),
      };
    },
  };
});

const bedrock = {
  id: 'bedrock-model',
  name: 'bedrock model',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;

// remark-breaks puts a newline character after each <br>. It has no effect on the layout, so
// the tests compare the text and the HTML without newline characters.
const flat = (value: string | null | undefined) => (value ?? '').replace(/\n/g, '');

const renderReply = (markdown: string) =>
  render(<MessageResponse className="reply-text">{markdown}</MessageResponse>);

describe('Line breaks in Markdown text', () => {
  it('shows each single line break of a reply as a line break', () => {
    const { container } = renderReply('1\n2\n3');
    expect(container.querySelectorAll('br')).toHaveLength(2);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(flat(container.querySelector('p')?.innerHTML)).toBe('1<br>2<br>3');
  });

  it('keeps the line break of a message that you type with Shift+Enter', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatContainer
          providers={[]}
          selectedModel={bedrock}
          onSelectModel={vi.fn()}
          maxTokens={4096}
          setMaxTokens={vi.fn()}
          maxToolSteps={10}
          setMaxToolSteps={vi.fn()}
          thinkingEffort="default"
          setThinkingEffort={vi.fn()}
        />
      </QueryClientProvider>
    );
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(box).toHaveValue('line one\nline two');
    // Enter alone sends the message
    await user.keyboard('{Enter}');

    await waitFor(() => expect(container.querySelector('.reply-text')).not.toBeNull());
    const bubble = container.querySelector('.reply-text') as HTMLElement;
    expect(bubble.querySelectorAll('br')).toHaveLength(1);
    expect(flat(bubble.querySelector('p')?.innerHTML)).toBe('line one<br>line two');
  });

  it('still gives one line break for two trailing spaces', () => {
    const { container } = renderReply('one  \ntwo');
    expect(container.querySelectorAll('br')).toHaveLength(1);
  });

  it('still shows a GFM table as a table', () => {
    renderReply('| Name | Count |\n| --- | --- |\n| apples | 3 |');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'apples' })).toBeInTheDocument();
  });

  it('keeps the lines of a fenced code block, with no line break in it', async () => {
    const { container } = renderReply('```\nfirst line\nsecond line\n```');
    await waitFor(() => expect(container.textContent).toContain('second line'));
    expect(container.textContent).toMatch(/first line\s*second line/);
    expect(container.querySelectorAll('br')).toHaveLength(0);
  });

  it('keeps the line break inside a tight list item', () => {
    const { container } = renderReply('- first\n  second\n- third');
    const items = container.querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0].querySelectorAll('br')).toHaveLength(1);
    expect(flat(items[0].innerHTML)).toBe('first<br>second');
    expect(items[1].querySelectorAll('br')).toHaveLength(0);
  });

  it('keeps the line break inside a two-line quote', () => {
    const { container } = renderReply('> quoted one\n> quoted two');
    const quote = container.querySelector('blockquote');
    expect(quote).not.toBeNull();
    expect(quote?.querySelectorAll('br')).toHaveLength(1);
    expect(flat(quote?.querySelector('p')?.innerHTML)).toBe('quoted one<br>quoted two');
  });

  it('shows no line break and no empty paragraph for a streamed chunk that ends at a line break', () => {
    const { container, rerender } = renderReply('one');
    rerender(<MessageResponse className="reply-text">{'one\n'}</MessageResponse>);
    expect(container.querySelectorAll('br')).toHaveLength(0);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(container.querySelector('p')?.textContent).toBe('one');

    rerender(<MessageResponse className="reply-text">{'one\ntwo\n'}</MessageResponse>);
    expect(container.querySelectorAll('br')).toHaveLength(1);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(flat(container.querySelector('p')?.innerHTML)).toBe('one<br>two');
  });

  it('shows the line break of the thinking text in the work row', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <WorkRow
        reasoning={'Look at the file.\nThen change it.'}
        toolCalls={[]}
        isRunning={false}
        hasText
        provider="bedrock"
      />
    );
    await user.click(screen.getByRole('button'));
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(steps.querySelectorAll('br')).toHaveLength(1);
    expect(flat(steps.querySelector('.reply-text p')?.innerHTML)).toBe(
      'Look at the file.<br>Then change it.'
    );
    expect(container.querySelectorAll('br')).toHaveLength(1);
  });
});
