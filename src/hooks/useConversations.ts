/**
 * Hook for listing the active conversations, the newest first
 */
import { useLiveQuery } from 'dexie-react-hooks';

import { db } from '../db';
import type { Conversation } from '../db';

interface UseConversationsResult {
  conversations: Conversation[] | undefined;
  isLoading: boolean;
}

export function useConversations(): UseConversationsResult {
  const conversations = useLiveQuery(() =>
    db.conversations.where('status').equals('active').reverse().sortBy('updatedAt')
  );

  return {
    conversations,
    isLoading: conversations === undefined,
  };
}
