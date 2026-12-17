/**
 * useKiroSessions Hook (K7, D10, D11)
 *
 * Kiro's sessions for the sidebar section, from Kiro's own list. On only when Kiro is signed in
 * and the "Show Kiro sessions in the sidebar" switch is on. The list loads when the section
 * shows, when the window gets focus, and every 60 s while the page is visible, at most once a
 * minute: each list call keeps Kiro CLI running, so a hidden page lets it stop.
 *
 * `importSession` makes a conversation from a session and opens it (a session that a
 * conversation already holds opens that conversation). `syncIfNewer` adds the turns that Kiro
 * made later (in the terminal) to an imported conversation: it asks Kiro with the chat's stored
 * time, so it does not depend on the list (K11, `kiroSyncs.ts`). A chat with no turn count gets
 * one (D24). It runs only while the section is on, so an open never starts Kiro CLI otherwise.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { KiroSignedOutError, kiroService } from '../services/kiro';
import {
  KIRO_AUTO_MODEL,
  findConversationByKiroSession,
  importKiroSession,
} from '../services/kiroImport';
import { syncKiroChatOnOpen } from '../services/kiroSyncs';
import { call } from '../services/storageClient';
import {
  DEFAULT_KIRO_SESSION_WINDOW,
  KIRO_SESSIONS_TTL_MS,
  KIRO_SESSION_WINDOWS,
  type KiroSessionOpenResponse,
  type KiroSessionSummary,
  type KiroSessionWindow,
} from '../utils/kiroSessions';
import { PREFERENCES_CHANGED_EVENT, loadPreferences } from '../utils/preferences';
import { KIRO_STATUS_QUERY_KEY, useKiroStatus } from './useKiroStatus';
import { useStorageQuery } from './useStorageQuery';

const listImported = () => call('kiro.sessionIds', {});
const toSet = (ids: string[]) => new Set(ids);
const NO_SESSIONS = new Set<string>();

/** The section's window (Last 7 days, Last 30 days, All): UI state kept in the browser */
export const KIRO_SESSIONS_WINDOW_STORAGE_KEY = 'local-llm-ui-kiro-sessions-window';

const KIRO_SESSIONS_QUERY_KEY = ['kiro-sessions'] as const;

function loadKiroSessionWindow(): KiroSessionWindow {
  try {
    const stored = localStorage.getItem(KIRO_SESSIONS_WINDOW_STORAGE_KEY);
    if (stored === null) return DEFAULT_KIRO_SESSION_WINDOW;
    const value: unknown = JSON.parse(stored);
    return KIRO_SESSION_WINDOWS.includes(value as KiroSessionWindow)
      ? (value as KiroSessionWindow)
      : DEFAULT_KIRO_SESSION_WINDOW;
  } catch {
    return DEFAULT_KIRO_SESSION_WINDOW;
  }
}

function saveKiroSessionWindow(value: KiroSessionWindow): void {
  try {
    localStorage.setItem(KIRO_SESSIONS_WINDOW_STORAGE_KEY, JSON.stringify(value));
  } catch (error) {
    console.error('Failed to save the Kiro sessions window:', error);
  }
}

/** The D11 switch, kept up to date when Preferences changes it */
function useShowKiroSessions(): boolean {
  const [show, setShow] = useState(() => loadPreferences().showKiroSessions === true);
  useEffect(() => {
    const update = () => setShow(loadPreferences().showKiroSessions === true);
    window.addEventListener(PREFERENCES_CHANGED_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(PREFERENCES_CHANGED_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return show;
}

/** A row's state while it imports, or its error in words */
export type KiroSessionRowState = { importing: true } | { error: string };

/** "Imported. 2 images and 12 older turns were left out." when the import left something out */
export function importNotice(session: KiroSessionOpenResponse): string | null {
  const parts: string[] = [];
  const { imagesLeftOut: images, turnsLeftOut: turns } = session;
  if (images > 0) parts.push(`${images} ${images === 1 ? 'image' : 'images'}`);
  if (turns > 0) parts.push(`${turns} older ${turns === 1 ? 'turn' : 'turns'}`);
  if (parts.length === 0) return null;
  return `Imported. ${parts.join(' and ')} ${images + turns === 1 ? 'was' : 'were'} left out.`;
}

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export interface UseKiroSessionsResult {
  /** Kiro is signed in and the switch is on: the section shows */
  enabled: boolean;
  /** The sessions that no conversation holds, newest first. Undefined until the first load. */
  sessions: KiroSessionSummary[] | undefined;
  /** The list could not load */
  listError: boolean;
  /** The menu's window: 7, 30, or null for All */
  days: KiroSessionWindow;
  setDays: (value: KiroSessionWindow) => void;
  refresh: () => void;
  rows: Record<string, KiroSessionRowState>;
  /** What the last import left out, in words */
  notice: string | null;
  importSession: (sessionId: string) => Promise<void>;
  syncIfNewer: (conversationId: string) => void;
}

/** `onOpen` gets the session too, so that the caller can find what was open when it started */
export function useKiroSessions(
  onOpen: (conversationId: string, sessionId: string) => void
): UseKiroSessionsResult {
  const queryClient = useQueryClient();
  const { status } = useKiroStatus();
  const show = useShowKiroSessions();
  const enabled = show && status?.state === 'signed-in';
  const [days, setDaysState] = useState<KiroSessionWindow>(loadKiroSessionWindow);
  const [rows, setRows] = useState<Record<string, KiroSessionRowState>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const fetchList = useCallback(
    async (range: KiroSessionWindow) => {
      try {
        return await kiroService.listSessions(range);
      } catch (error) {
        // Signed out since the last check: the status hides the section
        if (error instanceof KiroSignedOutError) {
          void queryClient.invalidateQueries({ queryKey: KIRO_STATUS_QUERY_KEY });
        }
        throw error;
      }
    },
    [queryClient]
  );

  const query = useQuery({
    queryKey: [...KIRO_SESSIONS_QUERY_KEY, days],
    queryFn: () => fetchList(days),
    enabled,
    staleTime: KIRO_SESSIONS_TTL_MS,
    // Only while the page is visible: a hidden page lets Kiro CLI stop
    refetchInterval: KIRO_SESSIONS_TTL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // The Kiro sessions that a conversation already holds do not show in the section
  const imported =
    useStorageQuery(['storage', 'conversations', null, 'kiro.sessionIds'], listImported, {
      enabled,
      select: toSet,
    }) ?? NO_SESSIONS;

  const sessions = useMemo(
    () => query.data?.filter((s) => !imported.has(s.sessionId)),
    [query.data, imported]
  );

  const setDays = useCallback((value: KiroSessionWindow) => {
    setDaysState(value);
    saveKiroSessionWindow(value);
  }, []);

  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const busy = useRef(new Set<string>());

  const importSession = useCallback(
    async (sessionId: string) => {
      if (busy.current.has(sessionId)) return;
      busy.current.add(sessionId);
      setRows((prev) => ({ ...prev, [sessionId]: { importing: true } }));
      setNotice(null);
      try {
        const existing = await findConversationByKiroSession(sessionId);
        let conversationId = existing?.id;
        if (!conversationId) {
          const session = await kiroService.openSession(sessionId, 0);
          conversationId = await importKiroSession(sessionId, session, KIRO_AUTO_MODEL);
          setNotice(importNotice(session));
        }
        setRows((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        onOpen(conversationId, sessionId);
      } catch (error) {
        console.error('Failed to import the Kiro session:', errorText(error, 'unknown error'));
        setRows((prev) => ({
          ...prev,
          [sessionId]: { error: errorText(error, 'Could not open this Kiro session.') },
        }));
      } finally {
        busy.current.delete(sessionId);
      }
    },
    [onOpen]
  );

  const syncIfNewer = useCallback(
    (conversationId: string) => {
      if (!enabled) return;
      // A send into this chat waits for the sync (see kiroSyncs)
      void syncKiroChatOnOpen(conversationId);
    },
    [enabled]
  );

  return {
    enabled,
    sessions,
    listError: query.isError,
    days,
    setDays,
    refresh,
    rows,
    notice,
    importSession,
    syncIfNewer,
  };
}
