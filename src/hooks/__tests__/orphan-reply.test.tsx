/**
 * The success path of a reply stores the assistant message with no check that the chat
 * still exists (the stopped/failed path has one). A chat deleted while its reply streams (from
 * another tab, or a delete that does not wait for a dismissed run) gets an orphan message row.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { notifyReply } from '../../services/replyNotices';
import { getTextContent } from '../../types/ai-messages';
import { replyStore } from '../../utils/replyStore';
import { useBedrockChat } from '../useBedrockChat';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** One reply: "answer", then the end only after `endStream()` */
function mockHeldReply() {
  let endStream!: () => void;
  const ended = new Promise<void>((resolve) => (endStream = resolve));
  let sent = false;
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          if (!sent) {
            sent = true;
            return { done: false, value: encoder.encode('data: {"content":"answer"}\n') };
          }
          await ended;
          return { done: true, value: undefined };
        },
      }),
    },
  })) as never;
  return endStream;
}

beforeEach(async () => {
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('a chat deleted while its reply streams', () => {
  it('stores no message rows for the deleted chat', async () => {
    const endStream = mockHeldReply();
    const { id } = await conversationService.create();
    const { result } = renderHook(() =>
      useBedrockChat({
        conversationId: id,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('question');
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => getTextContent(m))).toEqual(['question', 'answer'])
    );

    // Another tab deletes the chat (with its user message) while the reply streams
    await conversationService.delete(id);
    endStream();
    await act(async () => {
      await send;
    });

    expect(await db.conversations.get(id)).toBeUndefined();
    const orphans = await db.messages.where('conversationId').equals(id).toArray();
    expect(orphans.map((m) => `${m.role}: ${m.content}`)).toEqual([]);
    // The reply ends quietly: no error for a chat that is gone
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(notifyReply).not.toHaveBeenCalled();
  });
});
