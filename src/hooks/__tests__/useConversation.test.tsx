/**
 * Each stored message writes its conversation row, and a Kiro reply writes its session there.
 * The chat reads only the messages and files, so a write to the conversation row must not run a
 * query (and render the chat) again. The test counts the reads of the row, not the renders:
 * Dexie tells the live queries of all test workers about each write, so renders vary.
 */
import { renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { useConversation } from '../useConversation';

beforeEach(async () => {
  await conversationService.clearAll();
});

describe('useConversation', () => {
  it('does not read the conversation row again on a write to it', async () => {
    const { id } = await conversationService.create();
    const readRow = vi.spyOn(db.conversations, 'get');
    const { result } = renderHook(() => useConversation(id));
    await waitFor(() => expect(result.current.messages).toEqual([]));
    readRow.mockClear();

    await db.conversations.update(id, { title: 'Renamed', updatedAt: new Date() });
    // A message write is the sync point: its live query fires after the conversation write
    await db.messages.add({
      id: 'm1',
      conversationId: id,
      role: 'user',
      content: 'hi',
      createdAt: new Date(),
      sequence: 1,
      provider: 'ollama',
      modelId: 'llama3.2',
      modelName: 'llama3.2',
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    expect(readRow).not.toHaveBeenCalled();
  });
});
