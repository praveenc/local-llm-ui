/**
 * After Stop, Regenerate and Send to Fork wait for the stopped run to save its reply. The chat
 * shows no busy state during this wait. A second click must not resend again, and a switch to
 * another chat must not change the other chat (#221).
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { call } from '../../services/storageClient';
import { withInMemoryStorage } from '../../test/storageHarness';
import { getTextContent } from '../../types/ai-messages';
import { replyStore } from '../../utils/replyStore';
import { useChat } from '../useChat';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** Each request answers "ok" */
function mockFetch() {
  globalThis.fetch = vi.fn(async () => {
    const chunks = ['data: {"content":"ok"}\n'];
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

const stored = async (id: string) =>
  (await conversationService.getMessages(id)).map((m) => `${m.role}: ${m.content}`);

async function chatWith(...turns: [string, string][]) {
  const { id } = await conversationService.create();
  for (const [question, answer] of turns) {
    for (const [role, content] of [
      ['user', question],
      ['assistant', answer],
    ] as const) {
      await conversationService.addMessage({
        conversationId: id,
        role,
        content,
        createdAt: new Date(),
        provider: 'bedrock',
        modelId: model.id,
        modelName: model.name,
      });
    }
  }
  return id;
}

/**
 * The stopped run is slow to save. Until the first release, the first `count` waits for it hold,
 * each until its own release. Waits after the first release (the send of a resend) do not hold.
 */
function holdStoppedRun(count = 1) {
  let holding = true;
  const releases: (() => void)[] = [];
  const gates = Array.from(
    { length: count },
    () =>
      new Promise<void>((resolve) =>
        releases.push(() => {
          holding = false;
          resolve();
        })
      )
  );
  const realWhenFinished = replyStore.whenFinished.bind(replyStore);
  vi.spyOn(replyStore, 'whenFinished').mockImplementation((cid, ms) => {
    // Take the runs at the call, as the real wait does: a later run must not wait for itself
    const finished = realWhenFinished(cid, ms);
    const gate = holding ? gates.shift() : undefined;
    return gate ? gate.then(() => finished) : finished;
  });
  return releases;
}

function renderChat(conversationId: string, onConversationChange = vi.fn()) {
  return renderHook(
    ({ cid }: { cid: string }) =>
      useChat({
        conversationId: cid,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
        onConversationChange,
      }),
    { initialProps: { cid: conversationId } }
  );
}

beforeEach(async () => {
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mockFetch();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('a click during the wait for the stopped run', () => {
  it('Regenerate two times during the wait sends the message one time', async () => {
    const id = await chatWith(['q1', 'a1']);
    const { result } = renderChat(id);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [release, releaseLater] = holdStoppedRun(2);

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.regenerate(1);
    });
    act(() => {
      second = result.current.regenerate(1);
    });
    // The first click goes on and saves its turn; a second click would only go on now
    release();
    await act(async () => {
      await first;
    });
    releaseLater();
    await act(async () => {
      await second;
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(await stored(id)).toEqual(['user: q1', 'assistant: ok']);
  });

  it('Send to Fork two times during the wait makes one fork', async () => {
    const id = await chatWith(['q1', 'a1']);
    const { result } = renderChat(id);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [release] = holdStoppedRun();

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.forkAndSend(1, 'fq');
    });
    act(() => {
      second = result.current.forkAndSend(1, 'fq');
    });
    release();
    await act(async () => {
      await first;
      await second;
    });

    expect(await call('conversations.listActive', {})).toHaveLength(2);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('a resend can start again after the wait ends', async () => {
    const id = await chatWith(['q1', 'a1']);
    const { result } = renderChat(id);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await act(async () => {
      await result.current.regenerate(1);
    });
    await act(async () => {
      await result.current.regenerate(1);
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(await stored(id)).toEqual(['user: q1', 'assistant: ok']);
  });

  it('a wait in one chat does not block Regenerate in another chat', async () => {
    const first = await chatWith(['q1', 'a1']);
    const other = await chatWith(['lunch?', 'pasta']);
    const { result, rerender } = renderChat(first);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [release] = holdStoppedRun();

    let regen!: Promise<void>;
    act(() => {
      regen = result.current.regenerate(1);
    });
    rerender({ cid: other });
    await waitFor(() =>
      expect(result.current.messages.map(getTextContent)).toEqual(['lunch?', 'pasta'])
    );
    await act(async () => {
      await result.current.regenerate(1);
    });
    expect(await stored(other)).toEqual(['user: lunch?', 'assistant: ok']);
    release();
    await act(async () => {
      await regen;
    });
    expect(await stored(first)).toEqual(['user: q1', 'assistant: ok']);
  });

  it('a switch to another chat during the wait keeps the other chat as it is', async () => {
    const first = await chatWith(['q1', 'a1']);
    const other = await chatWith(['lunch?', 'pasta']);
    const { result, rerender } = renderChat(first);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [release] = holdStoppedRun();

    let regen!: Promise<void>;
    act(() => {
      regen = result.current.regenerate(1);
    });
    // The user opens another chat while the resend waits
    rerender({ cid: other });
    await waitFor(() =>
      expect(result.current.messages.map(getTextContent)).toEqual(['lunch?', 'pasta'])
    );
    release();
    await act(async () => {
      await regen;
    });

    // The view still shows the other chat, and the resend ran in its own chat
    expect(result.current.messages.map(getTextContent)).toEqual(['lunch?', 'pasta']);
    expect(replyStore.onScreen()).toBe(other);
    expect(await stored(first)).toEqual(['user: q1', 'assistant: ok']);
    expect(await stored(other)).toEqual(['user: lunch?', 'assistant: pasta']);
  });

  it('Stop in the other chat does not stop the resend that runs in the background', async () => {
    const first = await chatWith(['q1', 'a1']);
    const other = await chatWith(['lunch?', 'pasta']);
    const { result, rerender } = renderChat(first);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    // The reply streams "o", then waits for a release before it sends "k"
    let releaseStream!: () => void;
    const streamHeld = new Promise<void>((resolve) => (releaseStream = resolve));
    let streaming!: () => void;
    const streamStarted = new Promise<void>((resolve) => (streaming = resolve));
    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const chunks = ['data: {"content":"o"}\n', 'data: {"content":"k"}\n'];
      return {
        ok: true,
        body: {
          getReader: () => ({
            read: async () => {
              if (chunks.length === 1) {
                streaming();
                await Promise.race([
                  streamHeld,
                  new Promise((_, reject) =>
                    init?.signal?.addEventListener('abort', () =>
                      reject(new DOMException('Aborted', 'AbortError'))
                    )
                  ),
                ]);
              }
              return chunks.length
                ? { done: false, value: encoder.encode(chunks.shift()!) }
                : { done: true, value: undefined };
            },
          }),
        },
      };
    }) as never;
    const [release] = holdStoppedRun();

    let regen!: Promise<void>;
    act(() => {
      regen = result.current.regenerate(1);
    });
    rerender({ cid: other });
    await waitFor(() =>
      expect(result.current.messages.map(getTextContent)).toEqual(['lunch?', 'pasta'])
    );
    release();
    await act(async () => {
      await streamStarted;
    });
    // The user pushes Stop in the open chat, which has no reply
    act(() => {
      result.current.stopGeneration();
    });
    releaseStream();
    await act(async () => {
      await regen;
    });

    // A reply that ends as done in the background leaves no entry; a stopped one stays
    expect(replyStore.get(first)?.wasInterrupted ?? false).toBe(false);
    expect(await stored(first)).toEqual(['user: q1', 'assistant: ok']);
  });

  it('a switch to another chat during the wait of a fork keeps the other chat open', async () => {
    const first = await chatWith(['q1', 'a1']);
    const other = await chatWith(['lunch?', 'pasta']);
    const onConversationChange = vi.fn();
    const { result, rerender } = renderChat(first, onConversationChange);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [release] = holdStoppedRun();

    let fork!: Promise<void>;
    act(() => {
      fork = result.current.forkAndSend(1, 'fq');
    });
    rerender({ cid: other });
    release();
    await act(async () => {
      await fork;
    });

    expect(onConversationChange).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(result.current.messages.map(getTextContent)).toEqual(['lunch?', 'pasta'])
    );
    expect(replyStore.onScreen()).toBe(other);
    // The fork replies in the background
    const forkId = (await call('conversations.listActive', {})).find(
      (c) => c.id !== first && c.id !== other
    )!.id;
    expect(await stored(forkId)).toEqual([
      'user: q1',
      'assistant: a1',
      'user: fq',
      'assistant: ok',
    ]);
  });
});
