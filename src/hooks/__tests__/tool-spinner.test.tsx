/**
 * a tool that still runs at a stop is marked failed on screen only after the reply so far is
 * saved. When that save fails (a write error) or is skipped (the chat was deleted), the tool row
 * keeps status "pending", and the UI shows "Running…" until the user leaves the chat.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { withInMemoryStorage } from '../../test/storageHarness';
import type { ToolCallPart } from '../../types/ai-messages';
import { replyStore } from '../../utils/replyStore';
import { useChat } from '../useChat';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** The reply calls a tool and then waits for the abort */
function mockToolThenHold() {
  globalThis.fetch = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
    let sent = false;
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            if (!sent) {
              sent = true;
              const event = { toolCall: { id: 't1', name: 'web_search', args: { q: 'x' } } };
              return { done: false, value: encoder.encode(`data: ${JSON.stringify(event)}\n`) };
            }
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

function renderChat(id: string) {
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

type Chat = ReturnType<typeof renderChat>['result'];
const toolPart = (result: Chat) =>
  result.current.messages.at(-1)?.parts.find((p): p is ToolCallPart => p.type === 'tool-call');

/** Sends, waits for the tool row, runs `meanwhile`, and stops */
async function sendToolAndStop(result: Chat, meanwhile: () => Promise<void>) {
  let send!: Promise<void>;
  act(() => {
    send = result.current.sendMessage('search for x');
  });
  await waitFor(() => expect(toolPart(result)?.status).toBe('pending'));
  await meanwhile();
  act(() => result.current.stopGeneration());
  await act(async () => {
    await send;
  });
}

beforeEach(async () => {
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockToolThenHold();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('a stopped tool row when the reply so far is not saved', () => {
  it('shows the tool as failed when the save of the reply so far fails', async () => {
    const { id } = await conversationService.create();
    const { result } = renderChat(id);

    await sendToolAndStop(result, async () => {
      // The next write (the reply so far) fails
      vi.spyOn(conversationService, 'addMessage').mockRejectedValueOnce(
        new DOMException('quota', 'QuotaExceededError')
      );
    });

    expect(result.current.status).toBe('idle');
    expect(toolPart(result)?.status).toBe('error');
  });

  it('shows the tool as failed when the chat was deleted while the tool ran', async () => {
    const { id } = await conversationService.create();
    const { result } = renderChat(id);

    // Another tab deletes the chat
    await sendToolAndStop(result, () => conversationService.delete(id));

    expect(result.current.status).toBe('idle');
    expect(toolPart(result)?.status).toBe('error');
  });
});
