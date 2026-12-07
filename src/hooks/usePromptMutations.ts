/**
 * Hook to save a prompt
 */
import { useCallback } from 'react';

import { promptsService } from '../services';

interface UsePromptMutationsResult {
  /** Fails, with the reason, when the prompt cannot be saved (for example, the same text) */
  savePrompt: (name: string, content: string, category?: string) => Promise<string>;
}

export function usePromptMutations(): UsePromptMutationsResult {
  const savePrompt = useCallback(
    (name: string, content: string, category?: string) =>
      promptsService.savePrompt({ name, content, category: category || 'default' }),
    []
  );

  return { savePrompt };
}
