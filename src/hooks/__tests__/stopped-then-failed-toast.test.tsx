/**
 * a Kiro send fails before the request, after the user pressed Stop. The run has ended as
 * stopped, but the pre-request catch still shows the "Reply failed" toast. Here the read of the
 * chat after the Kiro check fails (a database error).
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { notifyReply } from '../../services/replyNotices';
import { replyStore } from '../../utils/replyStore';
import { type ChatModel, useBedrockChat } from '../useBedrockChat';

// The Kiro check (it never rejects) waits until the test ends it
const check = vi.hoisted(() => ({
  started: () => {},
  end: () => {},
}));
vi.mock('../../services/kiroSyncs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/kiroSyncs')>()),
  prepareKiroSend: () =>
    new Promise<void>((resolve) => {
      check.end = resolve;
      check.started();
    }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const kiro: ChatModel = { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', provider: 'kiro' };

beforeEach(async () => {
  replyStore.clear();
  vi.mocked(notifyReply).mockClear();
  await db.conversations.clear();
  await db.messages.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('failure after Stop, before the request', () => {
  it('shows no "Reply failed" toast for a reply that the user stopped', async () => {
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
    const checkStarted = new Promise<void>((resolve) => (check.started = resolve));
    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('hello');
    });
    await checkStarted;
    // The user presses Stop while Kiro is checked. Then the read of the chat fails.
    act(() => result.current.stopGeneration());
    expect(result.current.wasInterrupted).toBe(true);
    vi.spyOn(conversationService, 'get').mockRejectedValueOnce(new Error('Database error'));
    check.end();
    await act(async () => {
      await send;
    });

    expect(notifyReply).not.toHaveBeenCalledWith(id, 'failed');
  });
});
