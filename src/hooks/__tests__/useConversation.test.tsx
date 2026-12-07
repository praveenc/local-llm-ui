/**
 * Each stored message writes its conversation row, and a Kiro reply writes its session there.
 * The chat reads only the messages and files, so a write to the conversation row alone must not
 * read the messages (and render the chat) again. The test counts the reads, not the renders.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { withInMemoryStorage } from '../../test/storageHarness';
import { useConversation } from '../useConversation';

const harness = withInMemoryStorage();

describe('useConversation', () => {
  it('does not read the messages again on a write to the conversation row', async () => {
    const { id } = await conversationService.create();
    const { result } = renderHook(() => useConversation(id));
    await waitFor(() => expect(result.current.messages).toEqual([]));
    const handle = vi.spyOn(harness.storage, 'handle');

    await conversationService.rename(id, 'Renamed');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(handle.mock.calls.map(([op]) => op)).toEqual(['conversations.rename']);

    // A message write reads the messages again
    await conversationService.addMessage({
      conversationId: id,
      role: 'user',
      content: 'hi',
      createdAt: new Date(),
      provider: 'ollama',
      modelId: 'llama3.2',
      modelName: 'llama3.2',
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(handle.mock.calls.map(([op]) => op)).not.toContain('conversations.get');
  });

  it('shows no messages of the chat that was open before', async () => {
    const a = await conversationService.create();
    const b = await conversationService.create();
    await conversationService.addMessage({
      conversationId: a.id,
      role: 'user',
      content: 'in a',
      createdAt: new Date(),
      provider: 'ollama',
      modelId: 'llama3.2',
      modelName: 'llama3.2',
    });
    const { result, rerender } = renderHook(({ id }) => useConversation(id), {
      initialProps: { id: a.id },
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    rerender({ id: b.id });
    expect(result.current.messages).toBeUndefined();
    await waitFor(() => expect(result.current.messages).toEqual([]));
  });

  it('gives the bytes of the stored files with the messages', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage(
      {
        conversationId: id,
        role: 'user',
        content: 'see',
        createdAt: new Date(),
        provider: 'ollama',
        modelId: 'llama3.2',
        modelName: 'llama3.2',
      },
      [
        {
          name: 'a.png',
          format: 'png',
          mediaType: 'image/png',
          size: 3,
          data: new Uint8Array([1, 2, 3]).buffer,
        },
      ]
    );
    const { result } = renderHook(() => useConversation(id));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current.attachments).toHaveLength(1);
    expect([...new Uint8Array(result.current.attachments![0].data)]).toEqual([1, 2, 3]);
  });
});
