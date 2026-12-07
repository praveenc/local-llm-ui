/**
 * The chat view calls Retry, Regenerate and Edit with `void`, and the composer ignores a failed
 * submit. A database failure before the send must show in the chat, not get lost.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { withInMemoryStorage } from '../../test/storageHarness';
import { replyStore } from '../../utils/replyStore';
import type { ChatModel } from '../useChat';
import { useChat } from '../useChat';

withInMemoryStorage();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const BEDROCK: ChatModel = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' };
const MODEL = { provider: 'bedrock', modelId: BEDROCK.id, modelName: BEDROCK.name } as const;

function renderChat(id: string | null) {
  return renderHook(() =>
    useChat({
      conversationId: id,
      selectedModel: BEDROCK,
      maxTokens: 1024,
      maxToolSteps: 10,
      thinkingEffort: 'default',
    })
  );
}

beforeEach(async () => {
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a database failure before a send', () => {
  it('retry shows the error when the delete fails', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage({
      conversationId: id,
      role: 'user',
      content: 'q1',
      createdAt: new Date(),
      ...MODEL,
    });
    await conversationService.addMessage({
      conversationId: id,
      role: 'assistant',
      content: 'a1',
      createdAt: new Date(),
      ...MODEL,
    });
    const { result } = renderChat(id);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    vi.spyOn(conversationService, 'deleteMessagesFromSequence').mockRejectedValue(
      new Error('Disk full')
    );

    await act(async () => {
      await expect(result.current.regenerate(1)).resolves.toBeUndefined();
    });

    expect(result.current.error).toBe('Disk full');
    expect(result.current.status).toBe('error');
  });

  it('a first send shows a toast when the chat cannot be created', async () => {
    vi.spyOn(conversationService, 'create').mockRejectedValue(new Error('Disk full'));
    const { result } = renderChat(null);

    await act(async () => {
      await expect(result.current.sendMessage('hi')).resolves.toBeUndefined();
    });

    expect(toast.error).toHaveBeenCalledWith('Could not create the chat. Try again.');
  });
});
