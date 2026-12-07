/**
 * Stop sets the chat idle at once, so Regenerate can delete the turn while the stopped run
 * still saves its reply so far. That save lands after the delete, before the new turn.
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

/** The first request streams "partial" and then waits for the abort; later ones answer "ok" */
function mockFetch() {
  let call = 0;
  globalThis.fetch = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
    const first = call++ === 0;
    const chunks = [`data: {"content":"${first ? 'partial' : 'ok'}"}\n`];
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            if (chunks.length) return { done: false, value: encoder.encode(chunks.shift()!) };
            if (!first) return { done: true, value: undefined };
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

const stored = async (id: string) =>
  (await conversationService.getMessages(id)).map(
    (m) => `${m.role}: ${m.content}${m.endedAs ? ` (${m.endedAs})` : ''}`
  );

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

describe('Regenerate right after Stop', () => {
  it('does not store the stopped reply before the regenerated turn', async () => {
    const { id } = await conversationService.create();
    const { result } = renderHook(() =>
      useChat({
        conversationId: id,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('q1');
    });
    await waitFor(() =>
      expect(getTextContent(result.current.messages[1] ?? ({ parts: [] } as never))).toBe('partial')
    );

    // The stopped run's save of the reply so far is slow: hold its chat check
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realGet = conversationService.get.bind(conversationService);
    vi.spyOn(conversationService, 'get').mockImplementationOnce(async (cid) => {
      await gate;
      return realGet(cid);
    });

    act(() => result.current.stopGeneration());
    expect(result.current.status).toBe('idle');

    // The held save goes on once the resend first waits for the chat's runs to finish
    const realWhenFinished = replyStore.whenFinished.bind(replyStore);
    vi.spyOn(replyStore, 'whenFinished').mockImplementation((cid, ms) => {
      release();
      return realWhenFinished(cid, ms);
    });

    // The user clicks Regenerate while the stopped run still saves
    let regen!: Promise<void>;
    act(() => {
      regen = result.current.regenerate(1);
    });
    await act(async () => {
      await send;
      await regen;
    });

    expect(await stored(id)).toEqual(['user: q1', 'assistant: ok']);
  });

  it('a fork right after Stop copies the stopped reply, and Regenerate in the fork keeps it', async () => {
    const { id } = await conversationService.create();
    const r = renderHook(
      ({ cid }: { cid: string }) =>
        useChat({
          conversationId: cid,
          selectedModel: model,
          maxTokens: 1024,
          maxToolSteps: 10,
          thinkingEffort: 'default',
          onConversationChange: (next) => next && r.rerender({ cid: next }),
        }),
      { initialProps: { cid: id } }
    );
    const { result } = r;
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('q1');
    });
    await waitFor(() =>
      expect(getTextContent(result.current.messages[1] ?? ({ parts: [] } as never))).toBe('partial')
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const realGet = conversationService.get.bind(conversationService);
    vi.spyOn(conversationService, 'get').mockImplementationOnce(async (cid) => {
      await gate;
      return realGet(cid);
    });
    act(() => result.current.stopGeneration());
    const realWhenFinished = replyStore.whenFinished.bind(replyStore);
    vi.spyOn(replyStore, 'whenFinished').mockImplementation((cid, ms) => {
      release();
      return realWhenFinished(cid, ms);
    });
    let fork!: Promise<void>;
    act(() => {
      fork = result.current.forkAndSend(1, 'fq');
    });
    await act(async () => {
      await send;
      await fork;
    });
    const forkId = (await call('conversations.listActive', {})).find((c) => c.id !== id)!.id;
    expect(await stored(forkId)).toEqual([
      'user: q1',
      'assistant: partial (stopped)',
      'user: fq',
      'assistant: ok',
    ]);
    await waitFor(() => expect(result.current.messages).toHaveLength(4));
    await act(async () => {
      await result.current.regenerate(3);
    });
    expect(await stored(forkId)).toEqual([
      'user: q1',
      'assistant: partial (stopped)',
      'user: fq',
      'assistant: ok',
    ]);
  });
});
