/**
 * Stop pressed while the final reply is being saved. The reply is complete and stored, but
 * the chat shows "Response stopped" (wasInterrupted) and no "Reply ready" toast comes.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { notifyReply } from '../../services/replyNotices';
import { replyStore } from '../../utils/replyStore';
import { useBedrockChat } from '../useBedrockChat';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

beforeEach(async () => {
  replyStore.clear();
  vi.mocked(notifyReply).mockClear();
  await db.conversations.clear();
  await db.messages.clear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('Stop during the final save', () => {
  it('does not mark a complete, stored reply as stopped, and says "done"', async () => {
    const { id } = await conversationService.create();
    // The reply streams to its end at once
    let read = 0;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            read++ === 0
              ? { done: false, value: encoder.encode('data: {"content":"full answer"}\n') }
              : { done: true, value: undefined },
        }),
      },
    })) as never;
    // The save of the assistant row waits until the test lets it go
    let saving!: () => void;
    const savingStarted = new Promise<void>((resolve) => (saving = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realAdd = conversationService.addMessage.bind(conversationService);
    vi.spyOn(conversationService, 'addMessage').mockImplementation(async (input, files) => {
      if (input.role === 'assistant') {
        saving();
        await gate;
      }
      return realAdd(input, files);
    });

    const { result } = renderHook(() =>
      useBedrockChat({
        conversationId: id,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('question');
    });
    await savingStarted;
    // The user presses Stop while the full reply is being written to the database
    act(() => result.current.stopGeneration());
    release();
    await act(async () => {
      await send;
    });

    // The reply is complete and stored
    const rows = await conversationService.getMessages(id);
    expect(rows.map((m) => [m.role, m.content, m.endedAs])).toEqual([
      ['user', 'question', undefined],
      ['assistant', 'full answer', undefined],
    ]);
    // So the chat must not say "Response stopped", and the reply ends as done
    expect(result.current.wasInterrupted).toBe(false);
    expect(notifyReply).toHaveBeenCalledWith(id, 'done');
  });

  it('says nothing is "done" when a delete stops the reply during the final save', async () => {
    const { id } = await conversationService.create();
    let read = 0;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            read++ === 0
              ? { done: false, value: encoder.encode('data: {"content":"full answer"}\n') }
              : { done: true, value: undefined },
        }),
      },
    })) as never;
    let saving!: () => void;
    const savingStarted = new Promise<void>((resolve) => (saving = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realAdd = conversationService.addMessage.bind(conversationService);
    vi.spyOn(conversationService, 'addMessage').mockImplementation(async (input, files) => {
      if (input.role === 'assistant') {
        saving();
        await gate;
      }
      return realAdd(input, files);
    });
    const { result } = renderHook(() =>
      useBedrockChat({
        conversationId: id,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('question');
    });
    await savingStarted;
    // The sidebar deletes the chat: it stops the reply as final and waits for the last write
    let stopped!: Promise<void>;
    act(() => {
      stopped = replyStore.stop(id, { final: true });
    });
    release();
    await act(async () => {
      await Promise.all([send, stopped]);
    });

    // No "Reply ready" toast with an Open action for a chat that goes away
    expect(notifyReply).not.toHaveBeenCalledWith(id, 'done');
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it('keeps the stored id on the reply when the user sends again during the save', async () => {
    const { id } = await conversationService.create();
    let call = 0;
    globalThis.fetch = vi.fn(async () => {
      const text = `answer ${++call}`;
      let read = 0;
      return {
        ok: true,
        body: {
          getReader: () => ({
            read: async () =>
              read++ === 0
                ? { done: false, value: encoder.encode(`data: {"content":"${text}"}\n`) }
                : { done: true, value: undefined },
          }),
        },
      };
    }) as never;
    let saving!: () => void;
    const savingStarted = new Promise<void>((resolve) => (saving = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realAdd = conversationService.addMessage.bind(conversationService);
    let held = false;
    vi.spyOn(conversationService, 'addMessage').mockImplementation(async (input, files) => {
      if (input.role === 'assistant' && !held) {
        held = true;
        saving();
        await gate;
      }
      return realAdd(input, files);
    });
    const { result } = renderHook(() =>
      useBedrockChat({
        conversationId: id,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.sendMessage('q1');
    });
    await savingStarted;
    act(() => result.current.stopGeneration());
    act(() => {
      second = result.current.sendMessage('q2');
    });
    release();
    await act(async () => {
      await Promise.all([first, second]);
    });

    const rows = await conversationService.getMessages(id);
    const firstAnswer = result.current.messages.find((m) => m.role === 'assistant')!;
    // The shown first reply has the id of its stored row, so a rating finds the row
    expect(firstAnswer.id).toBe(rows.find((m) => m.content === 'answer 1')!.id);
    await act(async () => {
      await result.current.rateMessage(firstAnswer.id, 'helpful');
    });
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});
