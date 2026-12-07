/**
 * Reads of the local storage that follow its writes (D2-5), in place of the Dexie live queries.
 * A key is `['storage', kind, conversationId?, …]`: place 2 holds a chat id or no string. A change
 * of a kind refetches the queries of that kind, for its chat or for all chats.
 *
 * The queries use the app's query client directly, so a component needs no QueryClientProvider.
 */
import { type Query, useQuery } from '@tanstack/react-query';

import type { Conversation } from '@/db/types';
import { queryClient } from '@/lib/query-client';
import { call, onStorageChange } from '@/services/storageClient';
import type { StorageChange, StorageChangeKind } from '@/utils/storageApi';

export type StorageQueryKey = readonly ['storage', StorageChangeKind | 'file', ...unknown[]];

const seesChange =
  ({ conversationId }: StorageChange) =>
  (query: Query) => {
    const scope = query.queryKey[2];
    return conversationId === undefined || typeof scope !== 'string' || scope === conversationId;
  };

let unsubscribe: (() => void) | undefined;

function followChanges(): void {
  unsubscribe ??= onStorageChange((change) => {
    void queryClient.invalidateQueries({
      queryKey: ['storage', change.kind],
      predicate: seesChange(change),
    });
  });
}

/** For tests: forget the cached reads and the feed, so the next test reads its own storage */
export function resetStorageQueries(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  queryClient.removeQueries({ queryKey: ['storage'] });
}

/**
 * The data of the query, or undefined until its first read has returned (D2-6). A new key has no
 * data until its own read returns, so the data of an earlier key never shows for it.
 */
export function useStorageQuery<T, R = T>(
  key: StorageQueryKey,
  fn: () => Promise<T>,
  options: { enabled?: boolean; select?: (data: T) => R } = {}
): R | undefined {
  followChanges();
  return useQuery(
    {
      queryKey: key,
      queryFn: fn,
      enabled: options.enabled,
      select: options.select,
      staleTime: Infinity,
      gcTime: 5 * 60_000,
      retry: false,
    },
    queryClient
  ).data;
}

/**
 * The stored record of a chat: undefined while it loads, null when there is none (or no id).
 * One query for each chat, which the header, the chat, and the session options share.
 */
export function useStoredConversation(id: string | null): Conversation | null | undefined {
  const data = useStorageQuery(
    ['storage', 'conversations', id],
    async () => (await call('conversations.get', { id: id! })) ?? null,
    { enabled: !!id }
  );
  return id ? data : null;
}
