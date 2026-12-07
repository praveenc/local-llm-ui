/**
 * Hook for listing saved prompts, which follows their writes in all tabs
 */
import { useMemo } from 'react';

import type { SavedPrompt } from '../db';
import { call } from '../services/storageClient';
import { useStorageQuery } from './useStorageQuery';

interface UseSavedPromptsResult {
  prompts: SavedPrompt[];
  categories: string[];
  /** True until the first read of the database has returned */
  isLoading: boolean;
}

// One stable empty list, so a consumer's memo does not re-run on each render while loading
const NO_PROMPTS: SavedPrompt[] = [];

const listPrompts = () => call('prompts.list', {});

export function useSavedPrompts(): UseSavedPromptsResult {
  // `undefined` means that the first read has not returned yet
  const result = useStorageQuery(['storage', 'prompts'], listPrompts);

  const categories = useMemo(
    () => Array.from(new Set((result ?? NO_PROMPTS).map((p) => p.category))).sort(),
    [result]
  );

  return {
    prompts: result ?? NO_PROMPTS,
    categories,
    isLoading: result === undefined,
  };
}
