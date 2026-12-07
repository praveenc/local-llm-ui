/**
 * Hook for listing the active conversations, the newest first
 */
import type { Conversation } from '../db';
import { call } from '../services/storageClient';
import { useStorageQuery } from './useStorageQuery';

interface UseConversationsResult {
  conversations: Conversation[] | undefined;
  isLoading: boolean;
}

const listActive = () => call('conversations.listActive', {});

export function useConversations(): UseConversationsResult {
  const conversations = useStorageQuery(['storage', 'conversations'], listActive);

  return {
    conversations,
    isLoading: conversations === undefined,
  };
}
