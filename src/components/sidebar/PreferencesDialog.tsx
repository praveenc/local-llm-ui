import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

import { useKiroSignIn } from '../../hooks/useKiroSignIn';
import { useKiroStatus } from '../../hooks/useKiroStatus';
import { useEnabledProviders, useSaveProviderSelection } from '../../hooks/useProviderSelection';
import { useResolvedVisualMode } from '../../hooks/useResolvedVisualMode';
import { getProviderSelection } from '../../services/providers';
import { ASK_USER_TIMEOUT_MINUTES } from '../../utils/askUser';
import { kiroDefaultProviderError } from '../../utils/kiroStatus';
import type { KiroStatus } from '../../utils/kiroStatus';
import { MCP_SERVERS_CHECK_EVENT } from '../../utils/mcpServers';
import {
  DEFAULT_INSTRUCTIONS,
  PROVIDER_API_KEY_FIELDS,
  isProviderConfigured,
  loadPreferences,
  savePreferences,
  validateInitials,
} from '../../utils/preferences';
import type {
  ContentDensity,
  Provider,
  UserPreferences,
  VisualMode,
} from '../../utils/preferences';
import { PROVIDER_SELECTION_MESSAGES, normalizeProviders } from '../../utils/providerSelection';
import { WEB_SEARCH_KEY_FIELDS } from '../../utils/webSearch';
import { BuiltInFetch } from './BuiltInFetch';
import { ColorThemePicker } from './ColorThemePicker';
import { MCPServerSettings } from './MCPServerSettings';
import { ProviderSettings } from './ProviderSettings';
import { WebSearchSettings } from './WebSearchSettings';
import { providerLabel } from './providerOptions';

interface PreferencesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after each save, with the preferences that were stored */
  onChange: (preferences: UserPreferences) => void;
  /** Tab to show each time the dialog opens; unset keeps the last tab */
  initialTab?: PreferencesTab;
}

export type PreferencesTab = 'providers' | 'chat' | 'web-search' | 'mcp' | 'display';

/**
 * Settings that change while you type (API keys, avatar initials, MCP server fields). They
 * save when you stop typing for SAVE_DELAY_MS, when focus leaves the field, on Enter, and when
 * the dialog closes. Every other setting saves at once.
 */
const TYPED_KEYS = new Set<keyof UserPreferences>([
  ...Object.values(PROVIDER_API_KEY_FIELDS),
  ...Object.values(WEB_SEARCH_KEY_FIELDS),
  'avatarInitials',
  'instructions',
  'mcpServers',
]);
const INSTRUCTIONS_MAX_CHARS = 4000;
const SAVE_DELAY_MS = 700;
/** A Preferences tab: 44 px high on a touch screen (#148) */
const tabTrigger = 'pointer-coarse:min-h-11';
const SAVED_LABEL_MS = 2000;

type SaveStatus = 'idle' | 'saved' | 'not-saved';

/**
 * Merge one object of entries (MCP servers, thinking effort per provider) onto the stored one.
 * It writes only the entries that this dialog changed or deleted since `base`.
 */
function mergeEntries(
  stored: object | undefined,
  changed: object | undefined,
  base: object | undefined
): Record<string, unknown> {
  const baseEntries: Record<string, unknown> = { ...base };
  const merged: Record<string, unknown> = { ...stored };
  for (const id of Object.keys(base ?? {})) {
    if (!changed || !(id in changed)) delete merged[id];
  }
  for (const [id, entry] of Object.entries(changed ?? {})) {
    if (JSON.stringify(entry) !== JSON.stringify(baseEntries[id])) merged[id] = entry;
  }
  return merged;
}

export function PreferencesDialog({
  open,
  onOpenChange,
  onChange,
  initialTab,
}: PreferencesDialogProps) {
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadPreferences());
  const [tab, setTab] = useState<PreferencesTab>('providers');
  const [wasOpen, setWasOpen] = useState(open);
  // The stored preferences as this dialog last saw them. A save writes only what differs from it.
  const baseline = useRef(preferences);

  const [providerError, setProviderError] = useState('');
  const [status, setStatus] = useState<SaveStatus>('idle');
  const {
    status: kiroStatus,
    refresh: refreshKiro,
    isRefreshing: isRefreshingKiro,
  } = useKiroStatus();
  // The provider choice is a server setting (SEC-25): a switch saves it at once
  const enabledProviders = useEnabledProviders();
  const saveProviderSelection = useSaveProviderSelection();
  const [isSavingProviders, setIsSavingProviders] = useState(false);
  const handleToggleProvider = async (provider: Provider, on: boolean) => {
    setIsSavingProviders(true);
    try {
      // A fresh read, not the cache: another tab can have changed the list since this page loaded
      const { enabled: current } = await getProviderSelection();
      const next = normalizeProviders(
        on ? [...current, provider] : current.filter((p) => p !== provider)
      );
      if (next.length === 0) {
        setProviderError(PROVIDER_SELECTION_MESSAGES.empty);
        setStatus('not-saved');
        return;
      }
      await saveProviderSelection(next);
      setProviderError('');
      setStatus('saved');
    } catch (error) {
      const reason = error instanceof Error ? ` ${error.message}` : '';
      setProviderError(`Not saved.${reason}`);
      setStatus('not-saved');
    } finally {
      setIsSavingProviders(false);
    }
  };
  // Set when you pick Kiro while signed out: it becomes the default when the sign-in that the app
  // started works. A sign-in in a terminal (then Check again) never changes the default.
  const makeKiroDefault = useRef(false);
  const applyKiroDefault = useRef<(status: KiroStatus) => void>(() => {});
  // Here, not in the Providers tab: a sign-in goes on when you switch tabs or close the dialog
  const kiroSignIn = useKiroSignIn({
    onSignedIn: (signedIn) => applyKiroDefault.current(signedIn),
    onError: () => {
      makeKiroDefault.current = false;
    },
  });

  const isKiroSignedIn = kiroStatus?.state === 'signed-in';
  const { phase: signInPhase, cancel: cancelSignIn, reset: resetSignIn } = kiroSignIn;
  // Kiro is off (from this dialog or from another view): its row and panel are gone, so stop the
  // sign-in and the wish to make Kiro the default. An old error must not show when Kiro is on again.
  const kiroIsOn = enabledProviders.includes('kiro');
  useEffect(() => {
    if (kiroIsOn) return;
    makeKiroDefault.current = false;
    if (signInPhase === 'error') resetSignIn();
    else cancelSignIn();
  }, [kiroIsOn, signInPhase, cancelSignIn, resetSignIn]);
  // The status turned signed in (for example, from a terminal): the sign-in of the app is over.
  // An error would show again after a later sign-out.
  useEffect(() => {
    if (!isKiroSignedIn || signInPhase === 'idle') return;
    makeKiroDefault.current = false;
    if (signInPhase === 'error') resetSignIn();
    else cancelSignIn();
  }, [isKiroSignedIn, signInPhase, cancelSignIn, resetSignIn]);

  // Reload on open: other controls (the header theme toggle) also save preferences
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPreferences(loadPreferences());
      setProviderError('');
      setStatus('idle');
      if (initialTab) setTab(initialTab);
    }
  }
  // Theme previews show the variant these preferences draw now
  const resolvedVisualMode = useResolvedVisualMode(preferences.visualMode);

  // The latest preferences, for saves that run after this render (timer, blur, close)
  const latest = useRef(preferences);
  useLayoutEffect(() => {
    latest.current = preferences;
  });
  useLayoutEffect(() => {
    if (open) baseline.current = loadPreferences();
  }, [open]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kiroPhase = kiroSignIn.phase;

  const cancelPending = () => {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
  };

  /**
   * Store the preferences. It refuses only a change that makes the default provider unusable:
   * a new default that has no API key or is not signed in (Kiro), or the removal of the API key
   * of the current default. Other changes save also when the stored default is not ready.
   * `currentKiroStatus` is for a save that runs before the render with the new status.
   */
  const save = useCallback(
    (changed: UserPreferences, currentKiroStatus: KiroStatus | undefined = kiroStatus) => {
      cancelPending();
      // Put this dialog's changes on the stored preferences: another tab can have saved since open
      const stored = loadPreferences();
      const next: UserPreferences = { ...stored };
      for (const key of Object.keys(changed) as (keyof UserPreferences)[]) {
        if (JSON.stringify(changed[key]) === JSON.stringify(baseline.current[key])) continue;
        if (key === 'mcpServers' || key === 'thinkingEffortByProvider') {
          // An object of entries: two tabs can change two different entries
          Object.assign(next, {
            [key]: mergeEntries(stored[key], changed[key], baseline.current[key]),
          });
        } else {
          Object.assign(next, { [key]: changed[key] });
        }
      }
      if (JSON.stringify(next) === JSON.stringify(stored)) {
        // Nothing to write. An earlier error is about a change that the user has undone.
        setProviderError('');
        setStatus('idle');
        return;
      }
      if (next.preferredProvider !== stored.preferredProvider) {
        // A new default must be ready
        if (!isProviderConfigured(next, next.preferredProvider)) {
          setProviderError(
            `Not saved. Add an API key for ${providerLabel(next.preferredProvider)}, or choose a different default provider.`
          );
          setStatus('not-saved');
          return;
        }
        const kiroError =
          next.preferredProvider === 'kiro'
            ? kiroDefaultProviderError(currentKiroStatus)
            : undefined;
        if (kiroError) {
          setProviderError(kiroError);
          setStatus('not-saved');
          return;
        }
      } else if (
        isProviderConfigured(stored, stored.preferredProvider) &&
        !isProviderConfigured(next, next.preferredProvider)
      ) {
        // The key of the current default goes away
        setProviderError(
          `Not saved. Add an API key for ${providerLabel(next.preferredProvider)}, or choose a different default provider.`
        );
        setStatus('not-saved');
        return;
      }
      savePreferences(next);
      baseline.current = next;
      latest.current = next;
      setPreferences(next);
      onChange(next);
      setProviderError('');
      setStatus('saved');
    },
    [onChange, kiroStatus]
  );

  const savePending = () => {
    if (pending.current) save(latest.current);
  };

  // "Saved" shows for a moment, then the footer says again that changes save automatically
  useEffect(() => {
    if (status !== 'saved') return;
    const timer = setTimeout(() => setStatus('idle'), SAVED_LABEL_MS);
    return () => clearTimeout(timer);
  }, [status]);

  useEffect(() => cancelPending, []);

  const updatePreference = <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    // Two updates from one handler (a key and the primary search provider) both land
    const next = { ...latest.current, [key]: value };
    latest.current = next;
    setPreferences(next);
    if (TYPED_KEYS.has(key)) {
      cancelPending();
      pending.current = setTimeout(() => save(latest.current), SAVE_DELAY_MS);
    } else {
      save(next);
    }
  };

  // Called by the hook when a sign-in that the app started ends signed in
  useLayoutEffect(() => {
    applyKiroDefault.current = (signedIn) => {
      if (!makeKiroDefault.current) return;
      // Kiro is off: it cannot be the default provider
      if (!enabledProviders.includes('kiro')) {
        makeKiroDefault.current = false;
        return;
      }
      makeKiroDefault.current = false;
      // A closed dialog has an old snapshot: the header can have changed the theme since then
      const next: UserPreferences = {
        ...(open ? latest.current : loadPreferences()),
        preferredProvider: 'kiro',
      };
      latest.current = next;
      setPreferences(next);
      // The hook passes the new status: the cached one still says signed out
      save(next, signedIn);
    };
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      savePending();
      // The saved servers are final now: the MCP button checks them
      window.dispatchEvent(new CustomEvent(MCP_SERVERS_CHECK_EVENT));
      // A sign-in that runs keeps its wish; an open form or an error does not
      if (kiroPhase !== 'starting' && kiroPhase !== 'waiting') makeKiroDefault.current = false;
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* Fixed height, so the tabs and the footer do not move between tabs */}
      <DialogContent
        className="sm:max-w-2xl h-[min(85vh,760px)] flex flex-col gap-4"
        // A typed value saves when focus leaves its field, or on Enter
        onBlur={savePending}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) savePending();
        }}
      >
        <DialogHeader>
          <DialogTitle>Preferences</DialogTitle>
          <DialogDescription>Choose your providers, tools, and display settings.</DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as PreferencesTab)}
          className="flex min-h-0 w-full flex-1 flex-col"
        >
          {/*
           * Two columns below `sm`, so "Web Search" and "MCP Servers" fit at 390 px (#148);
           * five columns from `sm` up. Each tab is 44 px high on a touch screen.
           */}
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-5 sm:gap-0 sm:pointer-fine:h-9">
            <TabsTrigger value="providers" className={tabTrigger}>
              Providers
            </TabsTrigger>
            <TabsTrigger value="chat" className={tabTrigger}>
              Chat
            </TabsTrigger>
            <TabsTrigger value="web-search" className={tabTrigger}>
              Web Search
            </TabsTrigger>
            <TabsTrigger value="mcp" className={tabTrigger}>
              MCP Servers
            </TabsTrigger>
            <TabsTrigger value="display" className={tabTrigger}>
              Display
            </TabsTrigger>
          </TabsList>

          <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
            <TabsContent value="providers" className="mt-0">
              <ProviderSettings
                preferences={preferences}
                onUpdate={updatePreference}
                enabledProviders={enabledProviders}
                onToggleProvider={(provider, on) => void handleToggleProvider(provider, on)}
                isSavingProviders={isSavingProviders}
                kiro={{
                  status: kiroStatus,
                  refresh: refreshKiro,
                  isRefreshing: isRefreshingKiro,
                  signIn: kiroSignIn,
                  setMakeDefault: (value) => {
                    makeKiroDefault.current = value;
                  },
                  // The folder is a server setting: its row says "Saved", and so does the footer
                  onFolderSaved: () => setStatus('saved'),
                }}
              />
            </TabsContent>

            <TabsContent value="chat" className="mt-0 space-y-6">
              <div className="flex items-start gap-3 rounded-lg border px-3 py-3">
                <Label
                  htmlFor="ask-user-enabled"
                  className="flex flex-1 flex-col items-start gap-1 leading-snug"
                >
                  Let the model ask questions
                  <span className="text-xs font-normal text-muted-foreground">
                    The model can stop in the middle of a reply and ask you multiple-choice
                    questions. Only for models that use tools. Not for Bedrock Mantle or Kiro.
                  </span>
                </Label>
                <Switch
                  id="ask-user-enabled"
                  checked={preferences.askUserEnabled}
                  onCheckedChange={(checked) => updatePreference('askUserEnabled', checked)}
                />
              </div>

              <div className="space-y-2">
                <p id="ask-user-timeout-label" className="text-sm font-medium leading-none">
                  Time to answer a question
                </p>
                <RadioGroup
                  aria-labelledby="ask-user-timeout-label"
                  // The time does nothing while the model cannot ask
                  disabled={!preferences.askUserEnabled}
                  value={String(preferences.askUserTimeoutMinutes)}
                  onValueChange={(v) => updatePreference('askUserTimeoutMinutes', Number(v))}
                  className="flex flex-wrap gap-4"
                >
                  {ASK_USER_TIMEOUT_MINUTES.map((minutes) => (
                    <div key={minutes} className="flex items-center space-x-2">
                      <RadioGroupItem value={String(minutes)} id={`ask-user-${minutes}`} />
                      <Label htmlFor={`ask-user-${minutes}`} className="font-normal">
                        {minutes} min
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
                <p className="text-xs text-muted-foreground">
                  When the model asks you questions and you do not answer in this time, the model
                  continues without your answer.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="instructions">Instructions</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={preferences.instructions === DEFAULT_INSTRUCTIONS}
                    onClick={() => updatePreference('instructions', DEFAULT_INSTRUCTIONS)}
                  >
                    Reset to default
                  </Button>
                </div>
                <Textarea
                  id="instructions"
                  value={preferences.instructions}
                  onChange={(e) => updatePreference('instructions', e.target.value)}
                  maxLength={INSTRUCTIONS_MAX_CHARS}
                  aria-describedby="instructions-help"
                  rows={4}
                />
                <p id="instructions-help" className="text-xs text-muted-foreground">
                  The model gets these instructions in every chat. Leave empty to send none. Not for
                  Kiro: Kiro uses the instructions of its own agent.
                </p>
              </div>
            </TabsContent>

            <TabsContent value="web-search" className="mt-0">
              <WebSearchSettings preferences={preferences} onUpdate={updatePreference} />
            </TabsContent>

            <TabsContent value="mcp" className="mt-0 space-y-6">
              <BuiltInFetch
                enabled={preferences.builtInFetch}
                onEnabledChange={(on) => updatePreference('builtInFetch', on)}
                servers={preferences.mcpServers}
              />
              <MCPServerSettings
                servers={preferences.mcpServers || {}}
                onChange={(mcpServers) => updatePreference('mcpServers', mcpServers)}
                importDismissed={preferences.mcpImportDismissed}
                onImportDismissedChange={(keys) => updatePreference('mcpImportDismissed', keys)}
              />
            </TabsContent>

            <TabsContent value="display" className="mt-0 space-y-6">
              <div className="space-y-2">
                {/* The picker has its own name, "Color theme": this is only the visible text */}
                <p className="text-sm font-medium leading-none">Color theme</p>
                <ColorThemePicker
                  value={preferences.colorTheme}
                  visualMode={resolvedVisualMode}
                  onChange={(v) => updatePreference('colorTheme', v)}
                />
              </div>

              <div className="space-y-2">
                <p id="appearance-label" className="text-sm font-medium leading-none">
                  Appearance
                </p>
                <RadioGroup
                  aria-labelledby="appearance-label"
                  value={preferences.visualMode}
                  onValueChange={(v) => updatePreference('visualMode', v as VisualMode)}
                  className="flex gap-4"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="system" id="system" />
                    <Label htmlFor="system" className="font-normal">
                      System
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="light" id="light" />
                    <Label htmlFor="light" className="font-normal">
                      Light
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="dark" id="dark" />
                    <Label htmlFor="dark" className="font-normal">
                      Dark
                    </Label>
                  </div>
                </RadioGroup>
              </div>

              <div className="space-y-2">
                <p id="density-label" className="text-sm font-medium leading-none">
                  Content density
                </p>
                <RadioGroup
                  aria-labelledby="density-label"
                  value={preferences.contentDensity}
                  onValueChange={(v) => updatePreference('contentDensity', v as ContentDensity)}
                  className="flex gap-4"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="comfortable" id="comfortable" />
                    <Label htmlFor="comfortable" className="font-normal">
                      Comfortable
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="compact" id="compact" />
                    <Label htmlFor="compact" className="font-normal">
                      Compact
                    </Label>
                  </div>
                </RadioGroup>
                <p className="text-xs text-muted-foreground">
                  Compact uses less space between messages and in the sidebar.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="initials">Avatar initials</Label>
                <Input
                  id="initials"
                  value={preferences.avatarInitials}
                  onChange={(e) =>
                    updatePreference('avatarInitials', validateInitials(e.target.value))
                  }
                  placeholder="AB"
                  maxLength={2}
                  className="w-24"
                />
                <p className="text-xs text-muted-foreground">
                  One or two letters shown next to your messages. Leave empty for no avatar.
                </p>
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {providerError && (
          <p role="alert" className="text-sm text-destructive">
            {providerError}
          </p>
        )}

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p role="status" className="text-sm text-muted-foreground">
            {status === 'saved' ? (
              <span className="text-status-ok">Saved</span>
            ) : status === 'not-saved' ? (
              <span className="text-destructive">Not saved</span>
            ) : (
              'Changes save automatically.'
            )}
          </p>
          {/* "Done", not "Close": the dialog's X button is already named Close */}
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
