/**
 * Hook for loading the messages and stored files of a conversation. It does not read the
 * conversation row: a write there (a rename) must not render the chat again.
 */
import { useQueries } from '@tanstack/react-query';

import { useMemo } from 'react';

import { queryClient } from '@/lib/query-client';

import type { Message, StoredAttachment } from '../db';
import { call, readStorageFile } from '../services/storageClient';
import { useStorageQuery } from './useStorageQuery';

interface UseConversationResult {
  messages: Message[] | undefined;
  /**
   * The stored bytes of the chat's attached files (D-C). Set when `messages` is set, so a file
   * never shows as not kept while its bytes load.
   */
  attachments: StoredAttachment[] | undefined;
}

export function useConversation(conversationId: string | null): UseConversationResult {
  // Each read has the chat id in its key, so the previous chat's messages never show for the
  // new id (D2-6)
  const enabled = !!conversationId;
  const result = useStorageQuery(
    ['storage', 'messages', conversationId],
    () => call('messages.list', { conversationId: conversationId! }),
    { enabled }
  );
  const files = useStorageQuery(
    ['storage', 'messages', conversationId, 'files'],
    () => call('files.list', { conversationId: conversationId! }),
    { enabled }
  );

  // The bytes of each file, read once: a stored file never changes (D2-7)
  const bytes = useQueries(
    {
      queries: (files ?? []).map((file) => ({
        queryKey: ['storage', 'file', file.id],
        queryFn: () => readStorageFile(file.id),
        staleTime: Infinity,
        gcTime: 5 * 60_000,
        retry: false,
      })),
      combine: (results) =>
        results.every((r) => r.isSuccess || r.isError) ? results.map((r) => r.data) : undefined,
    },
    queryClient
  );

  // A file whose bytes cannot be read shows as not kept, and does not hold back the messages
  const attachments = useMemo(
    () =>
      files && bytes
        ? files.flatMap((file, i) => {
            const data = bytes[i];
            return data ? [{ ...file, data }] : [];
          })
        : undefined,
    // `combine` keeps its last array while the bytes are the same
    [files, bytes]
  );
  const messages = enabled && attachments ? result : undefined;

  return { messages, attachments: messages ? attachments : undefined };
}
