import React, { useCallback, useEffect, useRef, useState } from 'react';

import { ChatContainer } from '../components/chat';
import { PreferencesDialog, Sidebar } from '../components/sidebar';
import { useAllModels } from '../hooks/useAllModels';
import type { UnifiedModel } from '../hooks/useAllModels';
import { useConversationMutations } from '../hooks/useConversationMutations';
import { useKiroStatus } from '../hooks/useKiroStatus';
import { useProviderSelection } from '../hooks/useProviderSelection';
import { useResolvedVisualMode } from '../hooks/useResolvedVisualMode';
import { useStoredConversation } from '../hooks/useStorageQuery';
import { conversationService } from '../services';
import { setFallbackReplyOpener } from '../services/replyNotices';
import {
  DEFAULT_COLOR_THEME,
  applyColorTheme,
  applyContentDensity,
  isColorTheme,
  systemVisualMode,
  toggledVisualMode,
} from '../utils/colorThemes';
import {
  findModel,
  needsKiroModels,
  pickDefaultModel,
  pickLocalModel,
} from '../utils/modelSelection';
import type { ModelRef, PendingModel } from '../utils/modelSelection';
import { isOpenRouterFreeModel } from '../utils/openrouterModels';
import {
  clearLastSelectedModel,
  loadLastSelectedModel,
  loadPreferences,
  saveLastSelectedModel,
  savePreferences,
} from '../utils/preferences';
import type { Provider, UserPreferences } from '../utils/preferences';
import { effectivePreferredProvider } from '../utils/providerSelection';
import { effortForModel, getDefaultThinkingEffort } from '../utils/thinkingEffort';
import type { ThinkingEffort } from '../utils/thinkingEffort';
import { loadMaxToolSteps, saveMaxToolSteps } from '../utils/toolSteps';
import {
  WEB_SEARCH_PROVIDER_LABELS,
  getPrimaryWebSearchProvider,
  resolveWebSearch,
} from '../utils/webSearch';
import { AppLayout } from './AppLayout';
import { ProviderSetup } from './ProviderSetup';
import { StorageImport } from './StorageImport';

const toModelRef = (message?: { modelId: string; provider: Provider }): ModelRef | undefined =>
  message ? { id: message.modelId, provider: message.provider } : undefined;

/**
 * Reads the provider choice first (SEC-25): the first-run screen when there is none, else the app
 * with the providers that are on. Nothing fetches a model before the choice is known. The one-time
 * chat import from IndexedDB runs between the two (design 0002).
 */
export default function AppShell() {
  const { data: selection } = useProviderSelection();
  if (!selection) return <div className="min-h-svh bg-background" aria-busy="true" />;
  if (!selection.configured) return <ProviderSetup />;
  return (
    <StorageImport>
      <AppMain enabledProviders={selection.enabled} />
    </StorageImport>
  );
}

function AppMain({ enabledProviders }: { enabledProviders: readonly Provider[] }) {
  // Checks kiro-cli at launch, so Preferences can show it at once (only while Kiro is on)
  useKiroStatus();
  const [maxTokens, setMaxTokens] = useState<number>(6144);
  // Max tool steps is kept across sessions
  const [maxToolSteps, setMaxToolStepsState] = useState<number>(() => loadMaxToolSteps());
  const setMaxToolSteps = (steps: number) => {
    setMaxToolStepsState(steps);
    saveMaxToolSteps(steps);
  };
  const [navigationOpen, setNavigationOpen] = useState<boolean>(true);
  const clearHistoryRef = React.useRef<(() => void) | null>(null);
  // Set by ChatContainer: puts text into the chat input (saved prompts use it)
  const insertPromptRef = React.useRef<((text: string) => void) | null>(null);
  const [autoSelectNote, setAutoSelectNote] = useState<string | undefined>(undefined);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesTab, setPreferencesTab] = useState<'providers' | undefined>(undefined);
  const openPreferences = (tab?: 'providers') => {
    setPreferencesTab(tab);
    setPreferencesOpen(true);
  };

  // Conversation state
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const { updateConversationTitle } = useConversationMutations();
  // Header title; follows renames in the sidebar and in the header
  const activeTitle = useStoredConversation(activeConversationId)?.title;

  // Load user preferences
  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() => loadPreferences());
  // A change in another tab (theme, keys) applies here too
  useEffect(() => {
    const update = () => setUserPreferences(loadPreferences());
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, []);
  // The stored default provider when it is on, else the first provider that is on
  const preferredProvider = effectivePreferredProvider(
    userPreferences.preferredProvider,
    enabledProviders
  );

  // Unified model selection
  const [selectedModel, setSelectedModel] = useState<UnifiedModel | null>(null);
  const {
    providers,
    isLoading: isLoadingOtherModels,
    isKiroLoading,
  } = useAllModels(userPreferences, enabledProviders);

  // Web search: the user's choice for the open chat, or null to follow the preference. The state
  // comes from the live preferences, so a new key or default shows at once. A model that cannot
  // use tools sends no search, but the choice is kept for the next model.
  const [webSearchOverride, setWebSearchOverride] = useState<boolean | null>(null);
  const webSearch = resolveWebSearch(
    userPreferences,
    webSearchOverride,
    selectedModel?.supportsTools
  );
  const primaryWebSearch = getPrimaryWebSearchProvider(userPreferences);
  const handleToggleWebSearch = () => setWebSearchOverride(!webSearch.on);

  // Thinking effort: starts at the provider's default from Preferences each time the provider
  // changes, then keeps the user's pick from the chat input. The state keeps the pick as made;
  // the menu and the request use the nearest level that the selected model offers, so Off stays
  // Off after a model without Off, and Max comes back on a Kiro model with Max.
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>('default');
  const effectiveThinkingEffort = selectedModel
    ? effortForModel(thinkingEffort, selectedModel)
    : thinkingEffort;
  const applyModel = (model: UnifiedModel) => {
    if (model.provider !== selectedModel?.provider) {
      setThinkingEffort(
        getDefaultThinkingEffort(userPreferences.thinkingEffortByProvider, model.provider)
      );
    }
    setSelectedModel(model);
  };

  // A model picked in the chat input is also the default for new chats. The pick also cancels a
  // default model that waits for the lists, so the default does not replace the pick.
  const handleSelectModel = (model: UnifiedModel) => {
    modelRequestRef.current++;
    setPendingModel(null);
    setAutoSelectNote(undefined);
    applyModel(model);
    saveLastSelectedModel(model);
  };

  // Model to select once the model list has loaded: the default for a new chat, or the opened
  // conversation's model
  const [pendingModel, setPendingModel] = useState<PendingModel | null>(null);
  // Kiro's list holds up the restore (and the chip) only when a Kiro model is in play
  const isLoadingModels =
    isLoadingOtherModels ||
    (isKiroLoading && needsKiroModels(providers, pendingModel, selectedModel));
  if (pendingModel && !isLoadingModels) {
    setPendingModel(null);
    if (pendingModel.kind === 'conversation') {
      // Drop a stale result when the user has since opened another conversation
      const match = findModel(providers, pendingModel.model);
      if (match && pendingModel.conversationId === activeConversationId) applyModel(match);
    } else if (activeConversationId === null) {
      const match = pickDefaultModel(providers, pendingModel.provider, pendingModel);
      if (match) {
        applyModel(match);
        setAutoSelectNote(undefined);
      } else if (!selectedModel) {
        // First run or the saved model is gone: take a local model, never a paid one
        const local = pickLocalModel(providers);
        if (local) {
          applyModel(local);
          setAutoSelectNote(`Picked ${local.name}, the first model ${local.providerName} has.`);
        }
      }
    }
  }

  // Only the newest request may set the pending model, so a slow lookup cannot override a newer one
  const modelRequestRef = useRef(0);
  const requestModel = useCallback((load: () => Promise<PendingModel | null>) => {
    const request = ++modelRequestRef.current;
    void load().then((next) => {
      if (request === modelRequestRef.current) setPendingModel(next);
    });
  }, []);

  const requestDefaultModel = useCallback(
    (provider: Provider) => {
      requestModel(async () => {
        const [preferred, any] = await Promise.all([
          conversationService.getLatestMessageForProvider(provider),
          conversationService.getLatestMessage(),
        ]);
        return {
          kind: 'default',
          provider,
          last: loadLastSelectedModel(),
          preferred: toModelRef(preferred),
          any: toModelRef(any),
        };
      });
    },
    [requestModel]
  );

  // On mount, when a provider is turned on or off, and when the OpenRouter free-only switch
  // changes: a model that is no longer listed is dropped, and a new chat takes the default model
  // again. A paid OpenRouter model is dropped when free-only is on, so the next send is free.
  const enabledKey = enabledProviders.join(',');
  const freeOnly = userPreferences.openrouterFreeOnly === true;
  const modelListKey = `${enabledKey}|${freeOnly ? 'free' : 'all'}`;
  const [seenModelListKey, setSeenModelListKey] = useState(modelListKey);
  if (seenModelListKey !== modelListKey) {
    setSeenModelListKey(modelListKey);
    if (
      selectedModel &&
      (!enabledProviders.includes(selectedModel.provider) ||
        (freeOnly &&
          selectedModel.provider === 'openrouter' &&
          !isOpenRouterFreeModel(selectedModel.id)))
    ) {
      setSelectedModel(null);
    }
  }
  useEffect(() => {
    const enabled = modelListKey.split('|')[0].split(',') as Provider[];
    // A chat that is open keeps its model: the pending default applies only to a new chat
    requestDefaultModel(effectivePreferredProvider(loadPreferences().preferredProvider, enabled));
  }, [requestDefaultModel, modelListKey]);

  // The scheme drawn now: for 'system', the OS scheme, followed live. Apply it with the
  // color theme on mount and whenever either changes
  const resolvedVisualMode = useResolvedVisualMode(userPreferences.visualMode);
  useEffect(() => {
    applyColorTheme(
      window.document.documentElement,
      userPreferences.colorTheme,
      resolvedVisualMode
    );
  }, [userPreferences.colorTheme, resolvedVisualMode]);

  useEffect(() => {
    applyContentDensity(window.document.documentElement, userPreferences.contentDensity);
  }, [userPreferences.contentDensity]);

  // A new chat, or a chat opened from the sidebar, starts with the web search preference. The
  // first message of a new chat (handleConversationChange) keeps the choice made before it.
  const handleNewChat = () => {
    setActiveConversationId(null);
    setWebSearchOverride(null);
    if (clearHistoryRef.current) {
      clearHistoryRef.current();
    }
    requestDefaultModel(preferredProvider);
  };

  const handleSelectConversation = (id: string) => {
    setActiveConversationId(id);
    setWebSearchOverride(null);
    requestModel(async () => {
      const message = await conversationService.getLatestMessage(id);
      const model = toModelRef(message);
      return model ? { kind: 'conversation', conversationId: id, model } : null;
    });
  };

  // The Open action of a reply toast, when no sidebar is mounted (collapsed or closed)
  useEffect(() => {
    setFallbackReplyOpener(handleSelectConversation);
    return () => setFallbackReplyOpener(null);
  });

  const handleToggleTheme = () => {
    handleAppearanceChange({
      visualMode: toggledVisualMode(resolvedVisualMode, systemVisualMode()),
    });
  };

  // Header theme menu and toggle: save on top of the latest stored preferences
  const handleAppearanceChange = (
    change: Partial<Pick<UserPreferences, 'colorTheme' | 'visualMode'>>
  ) => {
    const next: UserPreferences = { ...loadPreferences(), ...change };
    savePreferences(next);
    setUserPreferences(next);
  };

  const handleConversationChange = (id: string | null) => {
    setActiveConversationId(id);
  };

  const handlePreferencesChange = (preferences: UserPreferences) => {
    const providerChanged = preferences.preferredProvider !== userPreferences.preferredProvider;
    setUserPreferences(preferences);
    // Apply a changed default effort to the selected model's provider now
    if (selectedModel) {
      const oldDefault = getDefaultThinkingEffort(
        userPreferences.thinkingEffortByProvider,
        selectedModel.provider
      );
      const newDefault = getDefaultThinkingEffort(
        preferences.thinkingEffortByProvider,
        selectedModel.provider
      );
      if (newDefault !== oldDefault) setThinkingEffort(newDefault);
    }
    if (providerChanged) {
      // A new default provider replaces the model last picked in the chat input
      clearLastSelectedModel();
      // Apply it now, unless a conversation is open (it keeps its model)
      if (activeConversationId === null) {
        requestDefaultModel(
          effectivePreferredProvider(preferences.preferredProvider, enabledProviders)
        );
      }
    }
  };

  return (
    <AppLayout
      title={activeTitle || 'New conversation'}
      onRenameTitle={
        activeConversationId
          ? (newTitle) => updateConversationTitle(activeConversationId, newTitle)
          : undefined
      }
      onNewChat={handleNewChat}
      navigationOpen={navigationOpen}
      onNavigationChange={setNavigationOpen}
      visualMode={userPreferences.visualMode}
      theme={resolvedVisualMode}
      onToggleTheme={handleToggleTheme}
      colorTheme={
        isColorTheme(userPreferences.colorTheme) ? userPreferences.colorTheme : DEFAULT_COLOR_THEME
      }
      onColorThemeChange={(colorTheme) => handleAppearanceChange({ colorTheme })}
      onVisualModeChange={(visualMode) => handleAppearanceChange({ visualMode })}
      navigation={(closeNavigation) => (
        <Sidebar
          onNewChat={() => {
            closeNavigation();
            handleNewChat();
          }}
          onInsertPrompt={(text) => {
            closeNavigation();
            insertPromptRef.current?.(text);
          }}
          onOpenPreferences={() => {
            closeNavigation();
            openPreferences();
          }}
          activeConversationId={activeConversationId}
          onSelectConversation={(id) => {
            closeNavigation();
            handleSelectConversation(id);
          }}
        />
      )}
    >
      <div className="flex h-full flex-col">
        <ChatContainer
          providers={providers}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          isLoadingModels={isLoadingModels}
          maxTokens={maxTokens}
          setMaxTokens={setMaxTokens}
          maxToolSteps={maxToolSteps}
          setMaxToolSteps={setMaxToolSteps}
          thinkingEffort={effectiveThinkingEffort}
          setThinkingEffort={setThinkingEffort}
          webSearch={webSearch}
          webSearchProviderLabel={primaryWebSearch && WEB_SEARCH_PROVIDER_LABELS[primaryWebSearch]}
          onToggleWebSearch={handleToggleWebSearch}
          conversationId={activeConversationId}
          onConversationChange={handleConversationChange}
          onClearHistoryRef={clearHistoryRef}
          avatarInitials={userPreferences.avatarInitials}
          onInsertPromptRef={insertPromptRef}
          onOpenPreferences={() => openPreferences('providers')}
          defaultProvider={preferredProvider}
          autoSelectNote={autoSelectNote}
          enabledProviders={enabledProviders}
        />
      </div>
      <PreferencesDialog
        open={preferencesOpen}
        onOpenChange={setPreferencesOpen}
        initialTab={preferencesTab}
        onChange={handlePreferencesChange}
      />
    </AppLayout>
  );
}
