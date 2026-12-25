/**
 * A reply that the user stops before any text, thinking, or tool call arrives (#238). The chat
 * saves no reply, so the question gets its own Retry. The test uses the real ChatContainer, the
 * real useChat hook, and a real database (SQLite in memory). Only the network is fake.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UnifiedModel } from '../../../hooks/useAllModels';
import { conversationService } from '../../../services/conversationService';
import { withInMemoryStorage } from '../../../test/storageHarness';
import { replyStore } from '../../../utils/replyStore';
import ChatContainer from '../ChatContainer';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const bedrock = {
  id: 'anthropic.claude',
  name: 'Claude',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;

const originalFetch = globalThis.fetch;

const encoder = new TextEncoder();

/**
 * The proxy accepts each request and sends its chunks. A call in `complete` then ends the stream;
 * the other calls wait for the abort.
 */
function mockProxy(chunksOfCall: string[][] = [], complete: number[] = []) {
  let call = 0;
  globalThis.fetch = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
    const index = call++;
    const pending = [...(chunksOfCall[index] ?? [])];
    const ends = complete.includes(index);
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: () => {
            if (pending.length) {
              return Promise.resolve({ done: false, value: encoder.encode(pending.shift()!) });
            }
            if (ends) return Promise.resolve({ done: true, value: undefined });
            return new Promise((_resolve, reject) => {
              const abort = () => reject(new DOMException('aborted', 'AbortError'));
              if (init.signal.aborted) abort();
              init.signal.addEventListener('abort', abort);
            });
          },
        }),
      },
    };
  }) as never;
}

const renderChat = (conversationId: string) =>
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
        conversationId={conversationId}
        onConversationChange={vi.fn()}
      />
    </QueryClientProvider>
  );

/** The chat transcript, apart from the screen reader announcer that also says "Response stopped" */
const transcript = () => within(screen.getByRole('log'));

async function sendAndStop(conversationId: string, question: string) {
  const box = await screen.findByRole('textbox', { name: 'Message' });
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: 'Enter' });
  // The reply is running, with no text yet
  fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
  await act(async () => {
    await replyStore.whenFinished(conversationId);
  });
}

const addStored = (conversationId: string, role: 'user' | 'assistant', content: string) =>
  conversationService.addMessage({
    conversationId,
    role,
    content,
    createdAt: new Date(),
    provider: 'bedrock',
    modelId: bedrock.id,
    modelName: bedrock.name,
  });

beforeEach(async () => {
  // No MCP check, so that the first request is the chat
  localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ builtInFetch: false }));
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mockProxy();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('Stop before the first text', () => {
  it('control: a reply stopped after some text has Regenerate and no Retry', async () => {
    mockProxy([['data: {"content":"partial"}\n']]);
    const { id } = await conversationService.create();
    renderChat(id);
    await sendAndStop(id, 'Write a long story.');
    expect(await screen.findByText('partial')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Regenerate' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows "Response stopped" and one Retry, which sends the question again', async () => {
    mockProxy([[], ['data: {"content":"the new answer"}\n']], [1]);
    const { id } = await conversationService.create();
    renderChat(id);
    await sendAndStop(id, 'Write a long story.');

    // The request ran, and nothing arrived: the database holds only the question
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect((await conversationService.getMessages(id)).map((m) => m.role)).toEqual(['user']);
    // The reason in words, one time, and one Retry
    expect(transcript().getAllByText('Response stopped')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    // The shown reply takes the id of its stored row after the save, so read it again
    await waitFor(() => expect(screen.getByText('the new answer')).toBeInTheDocument());
    await act(async () => {
      await replyStore.whenFinished(id);
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    // One question and one reply, on screen and in the database
    expect(screen.getAllByText('Write a long story.')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(transcript().queryByText('Response stopped')).toBeNull();
    await waitFor(async () =>
      expect((await conversationService.getMessages(id)).map((m) => m.role)).toEqual([
        'user',
        'assistant',
      ])
    );
  });

  it('gives the stopped turn its own Retry, and the older reply keeps Regenerate', async () => {
    const { id } = await conversationService.create();
    await addStored(id, 'user', 'first question');
    await addStored(id, 'assistant', 'first answer');
    renderChat(id);
    await screen.findByText('first answer');
    await sendAndStop(id, 'second question');

    expect(screen.queryAllByRole('button', { name: 'Regenerate' })).toHaveLength(1);
    expect(screen.queryAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('after a reload, a chat that ends with a question shows "No reply" and Retry', async () => {
    const { id } = await conversationService.create();
    await addStored(id, 'user', 'stored question');
    renderChat(id);
    await screen.findByText('stored question');

    expect(await screen.findByText('No reply')).toBeInTheDocument();
    expect(screen.queryByText('Response stopped')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });
});
