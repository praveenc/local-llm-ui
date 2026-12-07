/**
 * Retry, Regenerate and Edit delete from sequence `userIndex + 1`, and Quote and Ask forks
 * the first `history.length` stored rows. That is wrong when the chat starts at sequence 0 (a
 * Kiro import), or when the chat shows a user message that was not stored (a send stopped
 * while it waited for the stopped run before it).
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { importKiroSession } from '../../services/kiroImport';
import { call } from '../../services/storageClient';
import { withInMemoryStorage } from '../../test/storageHarness';
import { getTextContent } from '../../types/ai-messages';
import { replyStore } from '../../utils/replyStore';
import type { ChatModel } from '../useChat';
import { useChat } from '../useChat';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));
// No terminal turns to add before a Kiro send
vi.mock('../../services/kiroSyncs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/kiroSyncs')>()),
  prepareKiroSend: vi.fn(async () => {}),
}));

const BEDROCK: ChatModel = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' };
const KIRO: ChatModel = { id: 'auto', name: 'Auto', provider: 'kiro' };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** Every request gets the reply "ok" */
function mockReplies() {
  globalThis.fetch = vi.fn(async () => {
    const chunks = ['data: {"content":"ok"}\n', 'data: [DONE]\n'];
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            chunks.length
              ? { done: false, value: encoder.encode(chunks.shift()!) }
              : { done: true, value: undefined },
        }),
      },
    };
  }) as never;
}

function renderChat(id: string, model: ChatModel) {
  return renderHook(() =>
    useChat({
      conversationId: id,
      selectedModel: model,
      maxTokens: 1024,
      maxToolSteps: 10,
      thinkingEffort: 'default',
    })
  );
}

const stored = async (id: string) =>
  (await conversationService.getMessages(id)).map((m) => `${m.role}: ${m.content}`);

beforeEach(async () => {
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockReplies();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('resend deletes from the wrong sequence', () => {
  it('retry of a failed Kiro reply in an imported chat (sequences start at 0) stores the question once', async () => {
    const id = await importedKiroChat();
    const { result } = renderChat(id, KIRO);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    // Kiro fails with no output: nothing is saved, and the error alert shows Retry
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response('{"error":"Kiro failed"}', { status: 500 })
    );
    await act(async () => {
      await result.current.sendMessage('q2');
    });
    expect(result.current.error).toBeTruthy();

    await act(async () => {
      await result.current.retryLast();
    });

    expect(await stored(id)).toEqual([
      'user: question',
      'assistant: old answer',
      'user: q2',
      'assistant: ok',
    ]);
  });

  it('regenerate of a Bedrock reply in an imported Kiro chat stores the question once', async () => {
    const id = await importedKiroChat();
    // The user switched the model to Bedrock: its reply shows Regenerate
    const { result } = renderChat(id, BEDROCK);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await act(async () => {
      await result.current.sendMessage('q2');
    });

    await act(async () => {
      await result.current.regenerate(3);
    });

    expect(await stored(id)).toEqual([
      'user: question',
      'assistant: old answer',
      'user: q2',
      'assistant: ok',
    ]);
  });

  it('regenerate after a shown user message that was not stored keeps the turn once', async () => {
    const { id, result } = await chatWithUnstoredQuestion();
    await act(async () => {
      await result.current.sendMessage('q4');
    });
    const shown = result.current.messages.length;
    expect(await stored(id)).toEqual([
      'user: q1',
      'assistant: ok',
      'user: q2',
      'user: q4',
      'assistant: ok',
    ]);

    // Regenerate the reply to q4 (the last shown message)
    await act(async () => {
      await result.current.regenerate(shown - 1);
    });

    expect(await stored(id)).toEqual([
      'user: q1',
      'assistant: ok',
      'user: q2',
      'user: q4',
      'assistant: ok',
    ]);
  });

  it('fork after a shown user message that was not stored copies only the shown turns', async () => {
    const { id, result } = await chatWithUnstoredQuestion();
    await act(async () => {
      await result.current.sendMessage('q4');
    });
    const q4Reply = result.current.messages.length - 1;
    await act(async () => {
      await result.current.sendMessage('q5');
    });

    // Quote and Ask on the reply to q4: the fork must not get q5
    await act(async () => {
      await result.current.forkAndSend(q4Reply, 'fork question');
    });
    const forks = (await call('conversations.listActive', {})).filter((c) => c.id !== id);
    expect(forks).toHaveLength(1);
    expect(await stored(forks[0].id)).toEqual([
      'user: q1',
      'assistant: ok',
      'user: q2',
      'user: q4',
      'assistant: ok',
      'user: fork question',
      'assistant: ok',
    ]);
  });

  it('regenerate of the first reply in a fork keeps the copied turns', async () => {
    const { id } = await conversationService.create();
    const { result, rerender } = renderHook(
      ({ cid }: { cid: string }) =>
        useChat({
          conversationId: cid,
          selectedModel: BEDROCK,
          maxTokens: 1024,
          maxToolSteps: 10,
          thinkingEffort: 'default',
          onConversationChange: (next) => next && rerender({ cid: next }),
        }),
      { initialProps: { cid: id } }
    );
    await act(async () => {
      await result.current.sendMessage('q1');
    });
    await act(async () => {
      await result.current.forkAndSend(1, 'fork question');
    });
    const forks = (await call('conversations.listActive', {})).filter((c) => c.id !== id);
    const turns = ['user: q1', 'assistant: ok', 'user: fork question', 'assistant: ok'];
    expect(await stored(forks[0].id)).toEqual(turns);
    await waitFor(() => expect(result.current.messages).toHaveLength(4));

    // The fork shows the copies: Regenerate finds their rows in the fork
    await act(async () => {
      await result.current.regenerate(3);
    });

    expect(await stored(forks[0].id)).toEqual(turns);
  });
});

/** A Kiro chat imported from the terminal: its sequences start at 0 */
function importedKiroChat() {
  return importKiroSession(
    'sess_00000000-0000-4000-8000-0000000000f1',
    {
      title: 'Imported',
      updatedAt: '2026-11-25T10:00:00.000Z',
      model: { id: 'auto', name: 'Auto' },
      messages: [
        { role: 'user', content: 'question' },
        { role: 'assistant', content: 'old answer' },
      ],
      turns: 1,
      imagesLeftOut: 0,
      turnsLeftOut: 0,
    },
    { id: 'auto', name: 'Auto' }
  );
}

/**
 * The user stops q2, sends q3 at once, and stops q3 while it waits for the stopped q2 run to
 * finish. The chat shows q3, but q3 is never stored.
 */
async function chatWithUnstoredQuestion() {
  const { id } = await conversationService.create();
  const { result } = renderChat(id, BEDROCK);
  await act(async () => {
    await result.current.sendMessage('q1');
  });

  // q2 gets no reply until the user stops it
  vi.mocked(globalThis.fetch).mockImplementationOnce(
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        )
      )
  );
  let q2!: Promise<void>;
  act(() => {
    q2 = result.current.sendMessage('q2');
  });
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  act(() => result.current.stopGeneration());
  let q3!: Promise<void>;
  act(() => {
    q3 = result.current.sendMessage('q3');
  });
  act(() => result.current.stopGeneration());
  await act(async () => {
    await Promise.all([q2, q3]);
  });
  expect(getTextContent(result.current.messages.at(-1)!)).toBe('q3');
  expect(await stored(id)).toEqual(['user: q1', 'assistant: ok', 'user: q2']);
  return { id, result };
}
