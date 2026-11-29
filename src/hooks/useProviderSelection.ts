/**
 * The providers that the user turned on (SEC-25). The server stores the choice in
 * `~/.local-llm-ui/providers.json`; this module reads it once per page load and keeps it in the
 * query cache.
 *
 * `useProviderSelection` fetches; only AppShell calls it, and it renders the app only after the
 * choice is known. Every other view reads the cached choice with `useEnabledProviders`, which
 * never fetches: with no cached choice (a view rendered on its own, as in tests) every provider
 * is on.
 */
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';

import { useCallback } from 'react';

import type { Provider } from '../db/types';
import { getProviderSelection, saveProviderSelection } from '../services/providers';
import { hasStoredPreferences } from '../utils/preferences';
import { ALL_PROVIDERS } from '../utils/providerSelection';
import type { ProviderSelection } from '../utils/providerSelection';

export const PROVIDER_SELECTION_QUERY_KEY = ['provider-selection'] as const;

const ALL_ON: ProviderSelection = { configured: true, enabled: [...ALL_PROVIDERS] };

/**
 * The choice for this page load.
 *
 * - The server has a file: its list.
 * - No file, and this browser has preferences (a user of an older version): every provider on,
 *   stored at once, with no first-run screen. Nothing in the preferences changes.
 * - No file and no preferences: `configured: false`, so the app shows the first-run screen.
 * - The server cannot answer (`npm run preview`, an older server): every provider on, as before.
 */
export async function loadProviderSelection(): Promise<ProviderSelection> {
  let selection: ProviderSelection;
  try {
    selection = await getProviderSelection();
  } catch {
    console.warn('Could not read the provider choice; every provider is on');
    return ALL_ON;
  }
  if (selection.configured || !hasStoredPreferences()) return selection;
  try {
    return await saveProviderSelection([...ALL_PROVIDERS]);
  } catch {
    // The next page load tries again
    console.warn('Could not store the provider choice; every provider is on');
    return ALL_ON;
  }
}

export const providerSelectionQueryOptions = queryOptions({
  queryKey: PROVIDER_SELECTION_QUERY_KEY,
  queryFn: loadProviderSelection,
  staleTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
});

/** Fetches the choice. For AppShell only. */
export function useProviderSelection() {
  return useQuery(providerSelectionQueryOptions);
}

/** The providers that are on, from the cache; never fetches */
export function useEnabledProviders(): readonly Provider[] {
  const { data } = useQuery({ ...providerSelectionQueryOptions, enabled: false });
  return data?.enabled ?? ALL_PROVIDERS;
}

/** Stores a new choice and puts it in the cache, so every view follows at once */
export function useSaveProviderSelection(): (enabled: Provider[]) => Promise<ProviderSelection> {
  const queryClient = useQueryClient();
  return useCallback(
    async (enabled: Provider[]) => {
      const selection = await saveProviderSelection(enabled);
      queryClient.setQueryData(PROVIDER_SELECTION_QUERY_KEY, selection);
      return selection;
    },
    [queryClient]
  );
}
