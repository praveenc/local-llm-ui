import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UnifiedModel } from '../../../hooks/useAllModels';
import type { UIMessage } from '../../../types/ai-messages';
import ChatContainer from '../ChatContainer';

const chat = vi.hoisted(() => ({
  messages: [] as unknown[],
  status: 'idle',
  editAndResend: vi.fn(),
}));

vi.mock('../../../hooks/useBedrockChat', () => ({
  useBedrockChat: () => ({
    messages: chat.messages,
    status: chat.status,
    error: null,
    wasInterrupted: false,
    streamStatus: null,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    forkAndSend: vi.fn(),
    editAndResend: chat.editAndResend,
    rateMessage: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));

const bedrock = {
  id: 'bedrock-model',
  name: 'bedrock model',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;

const text = (id: string, role: 'user' | 'assistant', body: string, provider = 'bedrock') =>
  ({
    id,
    role,
    parts: [{ type: 'text', text: body }],
    ...(role === 'assistant' && { model: { provider, id: 'm', name: 'm' } }),
  }) as UIMessage;

const TWO_TURNS = [
  text('u1', 'user', 'first question'),
  text('a1', 'assistant', 'first answer'),
  text('u2', 'user', 'second question'),
  text('a2', 'assistant', 'second answer'),
];

const renderChat = () =>
  render(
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

const editButtons = () => screen.queryAllByRole('button', { name: 'Edit message' });
const editor = () => screen.getByRole('textbox', { name: 'Edit message' });

beforeEach(() => {
  chat.messages = TWO_TURNS;
  chat.status = 'idle';
});
afterEach(() => {
  chat.editAndResend.mockReset();
  vi.restoreAllMocks();
});

describe('Edit a message', () => {
  it('offers Copy and Edit under each of your messages, not on replies', () => {
    renderChat();
    expect(editButtons()).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2);
    // Below the text of the message: after it in the page
    const question = screen.getByText('first question');
    expect(
      question.compareDocumentPosition(editButtons()[0]) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      editButtons()[0].compareDocumentPosition(screen.getByText('first answer')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('opens the text in place, says what Send deletes, and sends the new text', () => {
    renderChat();
    fireEvent.click(editButtons()[0]);
    expect(editor()).toHaveValue('first question');
    expect(editor()).toHaveFocus();
    expect(editor()).toHaveAccessibleDescription(
      'Send deletes the 3 messages below, and the selected model answers again. You cannot undo this.'
    );
    // The same text is no edit
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();

    fireEvent.change(editor(), { target: { value: 'first question, better' } });
    fireEvent.click(send);
    expect(chat.editAndResend).toHaveBeenCalledWith(0, 'first question, better');
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).not.toBeInTheDocument();
  });

  it('names one message for the last prompt, and sends on Enter but not on Shift+Enter', () => {
    renderChat();
    fireEvent.click(editButtons()[1]);
    expect(editor()).toHaveAccessibleDescription(/^Send deletes the message below,/);
    fireEvent.change(editor(), { target: { value: 'second, edited' } });
    fireEvent.keyDown(editor(), { key: 'Enter', shiftKey: true });
    expect(chat.editAndResend).not.toHaveBeenCalled();
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(chat.editAndResend).toHaveBeenCalledWith(2, 'second, edited');
  });

  it('cancels with Escape, keeps the message, and puts the focus back on Edit', async () => {
    renderChat();
    fireEvent.click(editButtons()[0]);
    fireEvent.change(editor(), { target: { value: 'not this' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).not.toBeInTheDocument();
    expect(screen.getByText('first question')).toBeInTheDocument();
    await waitFor(() => expect(editButtons()[0]).toHaveFocus());
    expect(chat.editAndResend).not.toHaveBeenCalled();
  });

  it('says nothing about a deletion when no message is below', () => {
    chat.messages = [text('u1', 'user', 'only question')];
    renderChat();
    fireEvent.click(editButtons()[0]);
    expect(editor()).not.toHaveAccessibleDescription();
  });

  it('has no Edit in a Kiro chat, or while a reply runs, but keeps Copy', () => {
    chat.messages = [text('u1', 'user', 'hello'), text('a1', 'assistant', 'hi', 'kiro')];
    const { unmount } = renderChat();
    expect(editButtons()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument();
    unmount();

    chat.messages = TWO_TURNS;
    chat.status = 'streaming';
    renderChat();
    expect(editButtons()).toHaveLength(0);
  });
});
