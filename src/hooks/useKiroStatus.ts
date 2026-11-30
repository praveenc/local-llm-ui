/**
 * useKiroStatus Hook
 *
 * The state of kiro-cli on the computer that runs the app. The query runs at launch and when the
 * window gets focus again. `refresh` asks the server to check again, without its cache. While
 * Kiro is off (Preferences → Providers), the query does not run and the status is undefined, so
 * the sessions and the usage hooks stay off too.
 */
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';

import { useCallback, useState } from 'react';

import { kiroService } from '../services';
import type { KiroFolderSetting, KiroStatusResponse } from '../utils/kiroSettings';
import { useEnabledProviders } from './useProviderSelection';

export const KIRO_STATUS_QUERY_KEY = ['kiro-status'] as const;

/** The one definition of the status query. Other hooks that only read the status spread it. */
export const kiroStatusQueryOptions = queryOptions({
  queryKey: KIRO_STATUS_QUERY_KEY,
  queryFn: () => kiroService.getStatus(),
  staleTime: 30_000,
  retry: false,
  refetchOnWindowFocus: true,
});

interface UseKiroStatusResult {
  status: KiroStatusResponse | undefined;
  refresh: () => Promise<void>;
  isRefreshing: boolean;
  /** Puts the folder that the server stored into the status, so every view shows it at once */
  setFolder: (folder: KiroFolderSetting) => void;
}

export function useKiroStatus(): UseKiroStatusResult {
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const kiroOn = useEnabledProviders().includes('kiro');
  const { data } = useQuery({ ...kiroStatusQueryOptions, enabled: kiroOn });

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const status = await kiroService.getStatus(true);
      // An older refetch must not replace the new status
      void queryClient.cancelQueries({ queryKey: KIRO_STATUS_QUERY_KEY });
      queryClient.setQueryData(KIRO_STATUS_QUERY_KEY, status);
    } catch {
      // Keep the status that is shown
    } finally {
      setIsRefreshing(false);
    }
  }, [queryClient]);

  const setFolder = useCallback(
    (folder: KiroFolderSetting) => {
      // A refetch that started before the change must not replace the new folder. With no
      // status, the update does nothing, so the first load continues.
      const cancelled =
        queryClient.getQueryData(KIRO_STATUS_QUERY_KEY) !== undefined &&
        queryClient.isFetching({ queryKey: KIRO_STATUS_QUERY_KEY }) > 0;
      if (cancelled) void queryClient.cancelQueries({ queryKey: KIRO_STATUS_QUERY_KEY });
      queryClient.setQueryData<KiroStatusResponse>(KIRO_STATUS_QUERY_KEY, (old) =>
        old ? { ...old, folder } : old
      );
      // The cancelled refetch can have a newer state (for example, signed out). A new refetch
      // gets that state, and the server status has the new folder too.
      if (cancelled) void queryClient.invalidateQueries({ queryKey: KIRO_STATUS_QUERY_KEY });
    },
    [queryClient]
  );

  // A status cached while Kiro was on does not count while it is off
  return { status: kiroOn ? data : undefined, refresh, isRefreshing, setFolder };
}
