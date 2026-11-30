/**
 * #220: another tab deletes the open chat, and then this tab sends a message. The chat stores
 * nothing, so the request must not go to the provider, and the chat says why.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { notifyReply } from '../../services/replyNotices';
import { replyStore } from '../../utils/replyStore';
import { type ChatModel, useBedrockChat } from '../useBedrockChat';

// The Kiro check before a send passes at once
vi.mock('../../services/kiroSyncs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/kiroSyncs')>()),
  prepareKiroSend: async () => {},
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const kiro: ChatModel = { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', provider: 'kiro' };
const originalFetch = globalThis.fetch;

beforeEach(async () => {
  replyStore.clear();
  vi.mocked(notifyReply).mockClear();
  vi.mocked(toast.error).mockClear();
  await db.conversations.clear();
  await db.messages.clear();
  globalThis.fetch = vi.fn(async () => {
    throw new Error('The request must not go');
  }) as never;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('a send to a chat that another tab deleted', () => {
  it('sends no request, stores nothing, and shows why', async () => {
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
    await waitFor(() => expect(result.current.status).toBe('idle'));

    // Another tab deletes the chat
    await conversationService.delete(id);
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('This chat was deleted in another tab.');
    // No toast and no new chat
    expect(toast.error).not.toHaveBeenCalled();
    expect(notifyReply).not.toHaveBeenCalled();
    expect(await db.conversations.count()).toBe(0);
    expect(await db.messages.count()).toBe(0);
  });

  it('sends no request to Kiro either', async () => {
    const { id } = await conversationService.create();
    const { result } = renderHook(() =>
      useBedrockChat({
        conversationId: id,
        selectedModel: kiro,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      })
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));

    await conversationService.delete(id);
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(result.current.error).toBe('This chat was deleted in another tab.');
    expect(notifyReply).not.toHaveBeenCalled();
    expect(await db.messages.count()).toBe(0);
  });
});
