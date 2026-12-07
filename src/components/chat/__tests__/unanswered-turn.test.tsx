/**
 * The Retry under a last question with no reply (#238) shows only when it is the one way back:
 * not in a Kiro chat (D12), not next to the error alert's Retry, and not while a reply runs.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Conversation } from '../../../db/types';
import type { UnifiedModel } from '../../../hooks/useAllModels';
import { conversationService } from '../../../services/conversationService';
import { patchConversation, seedRows, withInMemoryStorage } from '../../../test/storageHarness';
import ChatContainer from '../ChatContainer';

withInMemoryStorage();

const chat = vi.hoisted(() => ({
  messages: [] as unknown[],
  status: 'ready',
  error: null as string | null,
  wasInterrupted: false,
  retryLast: vi.fn(async () => {}),
}));
vi.mock('../../../hooks/useChat', () => ({
  useChat: () => ({
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    wasInterrupted: chat.wasInterrupted,
    streamStatus: null,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: chat.retryLast,
    forkAndSend: vi.fn(),
    editAndResend: vi.fn(),
    rateMessage: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));

const bedrock = {
  id: 'anthropic.claude',
  name: 'Claude',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;
const kiro = {
  id: 'claude-opus-5.5',
  name: 'Claude Opus 5.5',
  provider: 'kiro',
  providerName: 'Kiro',
} as UnifiedModel;

const text = (id: string, role: string, value: string, provider = 'bedrock') => ({
  id,
  role,
  parts: [{ type: 'text', text: value }],
  ...(role === 'assistant' && { model: { provider, id: 'm' } }),
});

/** The record of the chat `conv-1`: ChatContainer reads it to know if it is a Kiro chat */
const saveRecord = (extra: Partial<Conversation> = {}) =>
  seedRows({
    conversations: [
      {
        id: 'conv-1',
        title: 'Chat',
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'active',
        messageCount: 1,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        providers: ['bedrock'],
        models: [],
        ...extra,
      },
    ],
  });

/**
 * Lets the storage query of the chat record give its result. The query started first, so its read
 * ends before this read, and the timeout lets React take the result.
 */
const settle = () =>
  act(async () => {
    await conversationService.get('conv-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const renderChat = async (model: UnifiedModel | null = bedrock) => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatContainer
        providers={[]}
        selectedModel={model}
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
  await settle();
  return view;
};

describe('Retry under a question with no reply', () => {
  beforeEach(async () => {
    await saveRecord();
    chat.messages = [text('u1', 'user', 'a question')];
    chat.status = 'ready';
    chat.error = null;
    chat.wasInterrupted = false;
    chat.retryLast.mockClear();
  });

  it('calls retryLast on a click', async () => {
    await renderChat();
    expect(screen.getByText('No reply')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(chat.retryLast).toHaveBeenCalledTimes(1);
  });

  it('shows no Retry in a Kiro chat, but still says that the reply was stopped', async () => {
    chat.wasInterrupted = true;
    await renderChat(kiro);
    expect(within(screen.getByRole('log')).getAllByText('Response stopped')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows no Retry in a chat with a Kiro reply when another model is selected', async () => {
    chat.messages = [
      text('u1', 'user', 'first'),
      text('a1', 'assistant', 'kiro answer', 'kiro'),
      text('u2', 'user', 'second'),
    ];
    await renderChat();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('No reply')).toBeNull();
  });

  it('shows no Retry in a chat with a Kiro session and no Kiro reply when another model is selected', async () => {
    // The first Kiro question was stopped before any text: the record has the Kiro session
    await patchConversation('conv-1', {
      providers: ['kiro'],
      kiro: { sessionId: 'session-1', seenMessages: 1 },
    });
    await renderChat();
    expect(screen.getByRole('log')).toHaveTextContent('a question');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('No reply')).toBeNull();
  });

  it('shows no Retry while the question is open in the editor', async () => {
    await renderChat();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
    expect(screen.getByRole('textbox', { name: 'Edit message' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows "No reply" and one Retry after the user closes the error of a failed reply', async () => {
    chat.error = 'The model is not available';
    await renderChat();
    expect(screen.queryByText('No reply')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('The model is not available')).toBeNull();
    expect(screen.getByText('No reply')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('shows only the Retry of the error alert when the alert shows', async () => {
    chat.error = 'The model is not available';
    await renderChat();
    expect(screen.getByText('The model is not available')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.queryByText('No reply')).toBeNull();
  });

  it('shows no Retry while a reply runs', async () => {
    chat.status = 'streaming';
    await renderChat();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('No reply')).toBeNull();
  });

  it('shows no Retry when no model is selected', async () => {
    await renderChat(null);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows no Retry in an empty chat or after a reply', async () => {
    chat.messages = [];
    const { unmount } = await renderChat();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();
    chat.messages = [text('u1', 'user', 'q'), text('a1', 'assistant', 'answer')];
    await renderChat();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
  });
});
