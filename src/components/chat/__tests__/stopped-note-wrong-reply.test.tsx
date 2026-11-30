/**
 * Stop before the first chunk. The new user message has no reply yet, so the "Response
 * stopped" note must not sit under the previous, complete answer.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ChatContainer from '../ChatContainer';

const chat = vi.hoisted(() => ({ messages: [] as unknown[], wasInterrupted: true }));
vi.mock('../../../hooks/useBedrockChat', () => ({
  useBedrockChat: () => ({
    messages: chat.messages,
    status: 'idle',
    error: null,
    wasInterrupted: chat.wasInterrupted,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    forkAndSend: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));

const bedrock = {
  id: 'anthropic.claude',
  name: 'Claude',
  provider: 'bedrock' as const,
  providerName: 'Amazon Bedrock',
};
const text = (id: string, role: string, value: string) => ({
  id,
  role,
  parts: [{ type: 'text', text: value }],
  ...(role === 'assistant' && { model: { provider: 'bedrock', id: bedrock.id } }),
});

const renderChat = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatContainer
        providers={[]}
        selectedModel={bedrock}
        onSelectModel={vi.fn()}
        conversationId="conv-1"
        maxTokens={4096}
        setMaxTokens={vi.fn()}
        maxToolSteps={10}
        setMaxToolSteps={vi.fn()}
        thinkingEffort="default"
        setThinkingEffort={vi.fn()}
      />
    </QueryClientProvider>
  );

describe('stopped note after Stop before the first chunk', () => {
  beforeEach(() => {
    chat.wasInterrupted = true;
  });

  it('shows "Response stopped" after the new question, not under the previous answer', () => {
    // The second question was sent and stopped at once: no reply row exists for it
    chat.messages = [
      text('u1', 'user', 'first question'),
      text('a1', 'assistant', 'complete first answer'),
      text('u2', 'user', 'second question'),
    ];
    renderChat();

    // The texts on screen, top to bottom
    const order = screen
      .getAllByText(/first question|complete first answer|second question|Response stopped/)
      .map((element) => element.textContent);
    expect(order).toEqual([
      'first question',
      'complete first answer',
      'second question',
      'Response stopped',
    ]);
  });

  it('shows "Response stopped" once under the last answer when the reply has text', () => {
    chat.messages = [
      text('u1', 'user', 'first question'),
      text('a1', 'assistant', 'complete first answer'),
      text('u2', 'user', 'second question'),
      text('a2', 'assistant', 'partial second answer'),
    ];
    renderChat();

    const order = screen
      .getAllByText(/second question|partial second answer|Response stopped/)
      .map((element) => element.textContent);
    expect(order).toEqual(['second question', 'partial second answer', 'Response stopped']);
  });

  it('shows no note when the last message is a question and the reply was not stopped', () => {
    chat.wasInterrupted = false;
    chat.messages = [
      text('u1', 'user', 'first question'),
      text('a1', 'assistant', 'complete first answer'),
      text('u2', 'user', 'second question'),
    ];
    renderChat();
    expect(screen.queryByText('Response stopped')).not.toBeInTheDocument();
  });

  it('shows only "Stopped" when the last answer is saved as stopped', () => {
    chat.messages = [
      text('u1', 'user', 'question'),
      { ...text('a1', 'assistant', 'partial answer'), endedAs: 'stopped' },
    ];
    renderChat();
    expect(screen.getByText('Stopped')).toBeInTheDocument();
    expect(screen.queryByText('Response stopped')).not.toBeInTheDocument();
  });
});
