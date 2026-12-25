/**
 * User preferences management utilities
 */
import type { Provider } from '../db/types';
import type { MCPServersMap } from '../types/mcp';
import type { ColorTheme } from './colorThemes';
import type { ThinkingEffort } from './thinkingEffort';
import type { WebSearchPreferences } from './webSearch';

export type { Provider };
/** 'system' follows the OS setting; 'light' and 'dark' pin one scheme */
export type VisualMode = 'system' | 'light' | 'dark';
export type ContentDensity = 'comfortable' | 'compact';

export interface UserPreferences extends WebSearchPreferences {
  preferredProvider: Provider;
  visualMode: VisualMode;
  /** Color palette; the resolved visual mode picks its light or dark variant */
  colorTheme: ColorTheme;
  /** Spacing of the chat and the sidebar. Set as data-density on <html>. */
  contentDensity: ContentDensity;
  /** 1-2 letters shown next to your messages. Empty: no avatar. */
  avatarInitials: string;
  // Bedrock Mantle settings
  bedrockMantleApiKey?: string;
  bedrockMantleRegion?: string;
  // AI SDK provider settings
  groqApiKey?: string;
  cerebrasApiKey?: string;
  anthropicApiKey?: string;
  openrouterApiKey?: string;
  /** Splash needs a key only when it starts with `--api-key` */
  splashApiKey?: string;
  /** The model picker lists only OpenRouter's free models. Absent: all of its models. */
  openrouterFreeOnly?: boolean;
  // Web search keys and provider order: see WebSearchPreferences
  // MCP Servers
  mcpServers?: MCPServersMap;
  /** The built-in FetchV2 server (**Let the model read web pages**), see `activeMCPServers` */
  builtInFetch: boolean;
  // Default thinking effort for each provider
  thinkingEffortByProvider?: Partial<Record<Provider, ThinkingEffort>>;
  /** The Kiro sign-in method that you used last. The Kiro row starts with it. */
  kiroSignIn?: KiroSignInPreference;
  /** Show your Kiro sessions in the sidebar (D11). Absent: the Kiro row has not asked yet. */
  showKiroSessions?: boolean;
  /** The id of the agent that a new Kiro chat starts with (D9). Absent: Kiro's own default. */
  kiroDefaultAgent?: string;
  /**
   * Short hashes (`shortHash`, never the key text) of the "same server" keys of the import rows
   * that were in the files when you clicked **Not now** (item 25). The import line shows again
   * only when a new key appears.
   */
  mcpImportDismissed?: string[];
  /** Offer the model the `ask_user` tool (**Let the model ask questions**) */
  askUserEnabled: boolean;
  /** Minutes to answer a question of the `ask_user` tool (ASK_USER_TIMEOUT_MINUTES) */
  askUserTimeoutMinutes: number;
  /** Text that the model gets as the system prompt in every chat (**Instructions**). Not for Kiro. Empty: none. */
  instructions: string;
}

export interface KiroSignInPreference {
  method: 'builder-id' | 'identity-center';
  /** Start URL and Region of the IAM Identity Center, kept for the next sign-in */
  startUrl?: string;
  region?: string;
}

const STORAGE_KEY = 'local-llm-ui-preferences';

/** The Bedrock Mantle Region when the preferences have none */
export const DEFAULT_MANTLE_REGION = 'us-west-2';

export const DEFAULT_INSTRUCTIONS =
  'Ask clarifying questions before giving detailed answers. No preamble. No em or en dashes in the output.';

const DEFAULT_PREFERENCES: UserPreferences = {
  preferredProvider: 'ollama',
  visualMode: 'system',
  colorTheme: 'neutral',
  contentDensity: 'comfortable',
  avatarInitials: '',
  bedrockMantleRegion: DEFAULT_MANTLE_REGION,
  builtInFetch: true,
  mcpImportDismissed: [],
  askUserEnabled: true,
  askUserTimeoutMinutes: 10,
  instructions: DEFAULT_INSTRUCTIONS,
};

/**
 * Load user preferences from localStorage
 */
let parsedCache: { raw: string; parsed: Partial<UserPreferences> | null } | undefined;

export const loadPreferences = (): UserPreferences => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      // Parse each stored string one time: hooks read the preferences on each render
      if (parsedCache?.raw !== stored) parsedCache = { raw: stored, parsed: JSON.parse(stored) };
      return {
        ...DEFAULT_PREFERENCES,
        ...parsedCache.parsed,
      };
    }
  } catch (error) {
    console.error('Failed to load preferences:', error);
  }
  return DEFAULT_PREFERENCES;
};

/**
 * True when this browser has saved preferences: the app ran here before. Reads only whether the
 * entry exists, never its content.
 */
export const hasStoredPreferences = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * Save user preferences to localStorage
 */
export const PREFERENCES_CHANGED_EVENT = 'preferences-changed';

export const savePreferences = (preferences: UserPreferences): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    // Notify same-tab listeners (window.storage only fires cross-tab)
    window.dispatchEvent(new CustomEvent(PREFERENCES_CHANGED_EVENT));
  } catch (error) {
    console.error('Failed to save preferences:', error);
  }
};

export type ApiKeyField =
  'bedrockMantleApiKey' | 'groqApiKey' | 'cerebrasApiKey' | 'anthropicApiKey' | 'openrouterApiKey';

/**
 * Preference field that holds the API key, for providers that need one
 */
export const PROVIDER_API_KEY_FIELDS: Partial<Record<Provider, ApiKeyField>> = {
  'bedrock-mantle': 'bedrockMantleApiKey',
  groq: 'groqApiKey',
  cerebras: 'cerebrasApiKey',
  anthropic: 'anthropicApiKey',
  openrouter: 'openrouterApiKey',
};

/** Preference field of an optional API key: the provider works without it */
export const OPTIONAL_PROVIDER_API_KEY_FIELDS: Partial<Record<Provider, 'splashApiKey'>> = {
  splash: 'splashApiKey',
};

/**
 * True when a provider needs no API key, or its API key is set
 */
export const isProviderConfigured = (preferences: UserPreferences, provider: Provider): boolean => {
  const field = PROVIDER_API_KEY_FIELDS[provider];
  return !field || !!preferences[field]?.trim();
};

/**
 * Clean avatar initials: letters and digits only, at most 2, upper case. Empty means no avatar.
 */
export const validateInitials = (value: string): string =>
  value
    .replace(/[^A-Z0-9]/gi, '')
    .slice(0, 2)
    .toUpperCase();

/**
 * The model last picked in the chat input. Kept apart from the preferences so that the
 * Preferences dialog cannot overwrite it with an older copy.
 */
export interface LastSelectedModel {
  id: string;
  provider: Provider;
}

const LAST_MODEL_KEY = 'local-llm-ui-last-model';

export const loadLastSelectedModel = (): LastSelectedModel | undefined => {
  try {
    const stored = localStorage.getItem(LAST_MODEL_KEY);
    if (!stored) return undefined;
    const parsed = JSON.parse(stored) as Partial<LastSelectedModel>;
    if (typeof parsed.id === 'string' && typeof parsed.provider === 'string') {
      return { id: parsed.id, provider: parsed.provider };
    }
  } catch (error) {
    console.error('Failed to load last selected model:', error);
  }
  return undefined;
};

export const saveLastSelectedModel = (model: LastSelectedModel): void => {
  try {
    localStorage.setItem(
      LAST_MODEL_KEY,
      JSON.stringify({ id: model.id, provider: model.provider } satisfies LastSelectedModel)
    );
  } catch (error) {
    console.error('Failed to save last selected model:', error);
  }
};

export const clearLastSelectedModel = (): void => {
  try {
    localStorage.removeItem(LAST_MODEL_KEY);
  } catch (error) {
    console.error('Failed to clear last selected model:', error);
  }
};
