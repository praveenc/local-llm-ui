/**
 * The live region must not say "Response complete" when the user pressed Stop, or opened
 * another (idle) chat while a reply was running in the first chat. It must say "Generating
 * response" for the first reply of a new chat, when the chat gets its first id.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ChatContainer from '../ChatContainer';

const chat = vi.hoisted(() => ({ status: 'ready', wasInterrupted: false }));
vi.mock('../../../hooks/useBedrockChat', () => ({
  useBedrockChat: () => ({
    messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'question' }] }],
    status: chat.status,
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

const ui = (conversationId?: string) => (
  <QueryClientProvider client={new QueryClient()}>
    <ChatContainer
      providers={[]}
      selectedModel={null}
      onSelectModel={vi.fn()}
      conversationId={conversationId ?? null}
      maxTokens={4096}
      setMaxTokens={vi.fn()}
      maxToolSteps={10}
      setMaxToolSteps={vi.fn()}
      thinkingEffort="default"
      setThinkingEffort={vi.fn()}
    />
  </QueryClientProvider>
);

describe('screen reader status', () => {
  it('does not say "Response complete" after the user pressed Stop', () => {
    chat.status = 'idle';
    chat.wasInterrupted = false;
    const { rerender } = render(ui('chat-a'));
    chat.status = 'streaming';
    rerender(ui('chat-a'));
    expect(screen.getByRole('status')).toHaveTextContent('Generating response');

    chat.status = 'idle';
    chat.wasInterrupted = true;
    rerender(ui('chat-a'));
    expect(screen.getByRole('status')).toHaveTextContent('Response stopped');
  });

  it('does not say "Response complete" when the user opens another chat during a reply', () => {
    chat.status = 'idle';
    chat.wasInterrupted = false;
    const { rerender } = render(ui('chat-a'));
    chat.status = 'streaming';
    rerender(ui('chat-a'));
    expect(screen.getByRole('status')).toHaveTextContent('Generating response');

    // Chat B is idle. The reply of chat A is still running in the background.
    chat.status = 'idle';
    rerender(ui('chat-b'));
    expect(screen.getByRole('status')).not.toHaveTextContent('Response complete');
  });

  it('says "Generating response" for the first reply of a new chat', () => {
    chat.status = 'idle';
    chat.wasInterrupted = false;
    const { rerender } = render(ui());
    // The first message gives the chat its id and starts the reply in the same update
    chat.status = 'submitted';
    rerender(ui('chat-a'));
    expect(screen.getByRole('status')).toHaveTextContent('Generating response');
  });
});
