import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emitStorageChange, setStorageTransport } from '../../services/storageClient';
import { resetStorageQueries, useStorageQuery, useStoredConversation } from '../useStorageQuery';

afterEach(() => {
  resetStorageQueries();
  setStorageTransport(null);
});

describe('useStorageQuery', () => {
  it('is undefined until the first read returns, also for a new key', async () => {
    let release = () => {};
    const read = vi.fn(
      (id: string) =>
        new Promise<string>((resolve) => {
          release = () => resolve(`messages of ${id}`);
        })
    );
    const { result, rerender } = renderHook(
      ({ id }) => useStorageQuery(['storage', 'messages', id], () => read(id)),
      { initialProps: { id: 'a' } }
    );
    expect(result.current).toBeUndefined();
    release();
    await waitFor(() => expect(result.current).toBe('messages of a'));

    // The data of chat a never shows for chat b
    rerender({ id: 'b' });
    expect(result.current).toBeUndefined();
    release();
    await waitFor(() => expect(result.current).toBe('messages of b'));
  });

  it('reads again after a change of its kind for its chat or for all chats', async () => {
    const readA = vi.fn(async () => 'a');
    const readB = vi.fn(async () => 'b');
    const readList = vi.fn(async () => 'list');
    const readPrompts = vi.fn(async () => 'prompts');
    renderHook(() => {
      useStorageQuery(['storage', 'messages', 'a'], readA);
      useStorageQuery(['storage', 'messages', 'b'], readB);
      useStorageQuery(['storage', 'conversations'], readList);
      useStorageQuery(['storage', 'prompts'], readPrompts);
    });
    await waitFor(() => expect(readPrompts).toHaveBeenCalledTimes(1));

    emitStorageChange({ v: 1, kind: 'messages', conversationId: 'a' });
    await waitFor(() => expect(readA).toHaveBeenCalledTimes(2));
    expect(readB).toHaveBeenCalledTimes(1);

    emitStorageChange({ v: 1, kind: 'conversations', conversationId: 'a' });
    await waitFor(() => expect(readList).toHaveBeenCalledTimes(2));

    emitStorageChange({ v: 1, kind: 'messages' });
    await waitFor(() => expect(readB).toHaveBeenCalledTimes(2));
    expect(readA).toHaveBeenCalledTimes(3);
    expect(readPrompts).toHaveBeenCalledTimes(1);
  });
});

describe('useStoredConversation', () => {
  it('is null with no id, undefined while it loads, and null for no record', async () => {
    setStorageTransport(async () => null);
    expect(renderHook(() => useStoredConversation(null)).result.current).toBeNull();
    const { result } = renderHook(() => useStoredConversation('gone'));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeNull());
  });
});
