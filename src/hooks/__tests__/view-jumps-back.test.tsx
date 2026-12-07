/**
 * Three actions open a chat after an `await`: the first message of a new chat (it creates
 * the chat), a fork, and Open on a Kiro session (it imports the session). If the user opens
 * another chat during the wait, the view keeps that chat.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useState } from 'react';

import { Sidebar } from '../../components/sidebar/Sidebar';
import { conversationService } from '../../services/conversationService';
import { kiroService } from '../../services/kiro';
import { call } from '../../services/storageClient';
import { countRows, withInMemoryStorage } from '../../test/storageHarness';
import type { KiroSessionOpenResponse } from '../../utils/kiroSessions';
import { loadPreferences, savePreferences } from '../../utils/preferences';
import { replyStore } from '../../utils/replyStore';
import { useChat } from '../useChat';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({
  notifyReply: vi.fn(async () => {}),
  setReplyOpener: vi.fn(() => () => {}),
}));
vi.mock('../useKiroStatus', () => ({
  KIRO_STATUS_QUERY_KEY: ['kiro-status'],
  useKiroStatus: () => ({ status: { state: 'signed-in' }, refresh: vi.fn(), isRefreshing: false }),
}));
vi.mock('../../components/prompts', () => ({ ViewPromptsModal: () => null }));
// The sidebar's conversation list, without the dates that the storage stores
vi.mock('../useConversations', () => ({
  useConversations: () => ({
    conversations: [
      { id: 'c1', title: 'Deploy the app', messageCount: 2, updatedAt: new Date() },
      { id: 'c2', title: 'Lunch ideas', messageCount: 2, updatedAt: new Date() },
    ],
    isLoading: false,
  }),
}));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const originalFetch = globalThis.fetch;

beforeEach(async () => {
  replyStore.clear();
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    body: { getReader: () => ({ read: async () => ({ done: true, value: undefined }) }) },
  })) as never;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('open another chat while a new chat is created', () => {
  it('does not move the view to the new chat after the user opened another chat', async () => {
    const other = await conversationService.create();
    // The creation of the new chat is slow
    let finishCreate!: () => void;
    const createGate = new Promise<void>((resolve) => (finishCreate = resolve));
    const realCreate = conversationService.create.bind(conversationService);
    vi.spyOn(conversationService, 'create').mockImplementation(async (...args) => {
      await createGate;
      return realCreate(...args);
    });
    const onConversationChange = vi.fn();

    const { result, rerender } = renderHook(
      ({ conversationId }: { conversationId: string | null }) =>
        useChat({
          conversationId,
          selectedModel: model,
          maxTokens: 1024,
          maxToolSteps: 10,
          thinkingEffort: 'default',
          onConversationChange,
        }),
      { initialProps: { conversationId: null as string | null } }
    );
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('first message of a new chat');
    });
    // While the new chat is created, the user clicks another chat in the sidebar
    rerender({ conversationId: other.id });
    finishCreate();
    await act(async () => {
      await send;
    });
    await waitFor(async () => expect((await countRows()).conversations).toBe(2));

    // The view stays on the chat that the user opened
    expect(onConversationChange).not.toHaveBeenCalled();
  });

  it('sends the first message in the new chat in the background', async () => {
    const other = await conversationService.create();
    let finishCreate!: () => void;
    const createGate = new Promise<void>((resolve) => (finishCreate = resolve));
    const realCreate = conversationService.create.bind(conversationService);
    vi.spyOn(conversationService, 'create').mockImplementation(async (...args) => {
      await createGate;
      return realCreate(...args);
    });
    const { result, rerender } = renderHook(
      ({ conversationId }: { conversationId: string | null }) =>
        useChat({
          conversationId,
          selectedModel: model,
          maxTokens: 1024,
          maxToolSteps: 10,
          thinkingEffort: 'default',
        }),
      { initialProps: { conversationId: null as string | null } }
    );
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('first message of a new chat');
    });
    rerender({ conversationId: other.id });
    finishCreate();
    await act(async () => {
      await send;
    });

    // The new chat has its message, and the open chat stays the chat that the user opened
    const created = (await call('conversations.listActive', {})).find((c) => c.id !== other.id)!;
    const stored = await conversationService.getMessages(created.id);
    expect(stored[0]).toMatchObject({ role: 'user', content: 'first message of a new chat' });
    expect(replyStore.onScreen()).toBe(other.id);
    expect(result.current.messages).toEqual([]);
  });

  it('does not move the view to the fork after the user opened another chat', async () => {
    const source = await conversationService.create();
    await conversationService.addMessage({
      conversationId: source.id,
      role: 'user',
      content: 'question',
      createdAt: new Date(),
      provider: 'bedrock',
      modelId: model.id,
      modelName: model.name,
    });
    const other = await conversationService.create();
    let finishFork!: () => void;
    const forkGate = new Promise<void>((resolve) => (finishFork = resolve));
    const realFork = conversationService.fork.bind(conversationService);
    vi.spyOn(conversationService, 'fork').mockImplementation(async (...args) => {
      await forkGate;
      return realFork(...args);
    });
    const onConversationChange = vi.fn();

    const { result, rerender } = renderHook(
      ({ conversationId }: { conversationId: string | null }) =>
        useChat({
          conversationId,
          selectedModel: model,
          maxTokens: 1024,
          maxToolSteps: 10,
          thinkingEffort: 'default',
          onConversationChange,
        }),
      { initialProps: { conversationId: source.id as string | null } }
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    let send!: Promise<void>;
    act(() => {
      send = result.current.forkAndSend(0, 'edited question');
    });
    // While the fork is made, the user clicks another chat
    rerender({ conversationId: other.id });
    finishFork();
    await act(async () => {
      await send;
    });

    expect(onConversationChange).not.toHaveBeenCalled();
  });

  it('does not move the view to an imported Kiro session after the user opened another chat', async () => {
    const user = userEvent.setup();
    savePreferences({ ...loadPreferences(), showKiroSessions: true });
    vi.spyOn(kiroService, 'listSessions').mockResolvedValue([
      {
        sessionId: 'sess_00000000-0000-4000-8000-0000000000a1',
        title: 'Deploy from the terminal',
        folder: 'cwd',
        updatedAt: new Date().toISOString(),
        status: 'idle',
      },
    ] as never);
    // Kiro is slow to open the session
    let finishOpen!: (session: KiroSessionOpenResponse) => void;
    vi.spyOn(kiroService, 'openSession').mockReturnValue(
      new Promise((resolve) => (finishOpen = resolve))
    );

    // As AppShell does: the parent owns the open chat
    function Shell() {
      const [open, setOpen] = useState<string | null>(null);
      return (
        <Sidebar
          onNewChat={() => setOpen(null)}
          activeConversationId={open}
          onSelectConversation={setOpen}
        />
      );
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Shell />
      </QueryClientProvider>
    );
    await user.click(await screen.findByRole('button', { name: /Deploy from the terminal/ }));
    // While Kiro opens the session, the user opens another chat
    const lunch = screen.getByRole('button', { name: 'Lunch ideas' });
    await user.click(lunch);
    expect(lunch.getAttribute('aria-current')).toBe('page');
    finishOpen({
      title: 'Deploy from the terminal',
      updatedAt: new Date().toISOString(),
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ],
      turns: 1,
      imagesLeftOut: 0,
      turnsLeftOut: 0,
    });
    await waitFor(() => expect(screen.queryByText('Importing…')).not.toBeInTheDocument());
    expect((await countRows()).conversations).toBe(1);

    // The chat that the user opened stays open
    expect(lunch.getAttribute('aria-current')).toBe('page');
  });

  it('opens an imported Kiro session when the user did not open another chat', async () => {
    const user = userEvent.setup();
    savePreferences({ ...loadPreferences(), showKiroSessions: true });
    vi.spyOn(kiroService, 'listSessions').mockResolvedValue([
      {
        sessionId: 'sess_00000000-0000-4000-8000-0000000000a2',
        title: 'Deploy from the terminal',
        folder: 'cwd',
        updatedAt: new Date().toISOString(),
        status: 'idle',
      },
    ] as never);
    vi.spyOn(kiroService, 'openSession').mockResolvedValue({
      title: 'Deploy from the terminal',
      updatedAt: new Date().toISOString(),
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ],
      turns: 1,
      imagesLeftOut: 0,
      turnsLeftOut: 0,
    });
    const onSelectConversation = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Sidebar
          onNewChat={() => {}}
          activeConversationId="c1"
          onSelectConversation={onSelectConversation}
        />
      </QueryClientProvider>
    );
    await user.click(await screen.findByRole('button', { name: /Deploy from the terminal/ }));

    await waitFor(() => expect(onSelectConversation).toHaveBeenCalledTimes(1));
    const [imported] = await call('conversations.listActive', {});
    expect(onSelectConversation).toHaveBeenCalledWith(imported?.id);
  });
});
