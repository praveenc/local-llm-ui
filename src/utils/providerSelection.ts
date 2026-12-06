/**
 * The providers that the user turned on, shared by the browser and the server.
 *
 * The server stores the choice in `~/.local-llm-ui/providers.json` (`server/provider-settings.ts`)
 * as `{ "version": 1, "enabled": ["ollama", ...] }`. It holds provider ids only, never a key.
 * No file, or a file that is not valid, means "not set up": the browser shows the first-run
 * screen, or, for a user of an older version, turns every provider on (`upgradeSelection`).
 *
 * The list is explicit: a provider that a later version adds starts off for a user who already
 * has the file.
 *
 * Shared code: no DOM and no Node imports.
 */
import type { Provider } from '../db/types.ts';
import { isRecord } from './isRecord.ts';

/** Every provider, in the order of the first-run screen */
export const ALL_PROVIDERS: readonly Provider[] = [
  'ollama',
  'lmstudio',
  'bedrock',
  'kiro',
  'anthropic',
  'bedrock-mantle',
  'cerebras',
  'groq',
  'openrouter',
];

/** The providers that run on this computer and cost nothing per request */
export const LOCAL_PROVIDERS: readonly Provider[] = ['ollama', 'lmstudio'];

/** The providers that the first-run screen ticks: the local ones */
export const FIRST_RUN_PROVIDERS = LOCAL_PROVIDERS;

export const PROVIDERS_FILE_VERSION = 1;
/** Limit of the POST body and of the file, in bytes */
export const PROVIDER_SELECTION_BODY_LIMIT = 1024;

export const PROVIDER_SELECTION_MESSAGES = {
  notList: 'The request needs a list of provider ids in "enabled"',
  unknown: 'The list has a provider id that the app does not know',
  empty: 'Turn on at least one provider',
} as const;

/** The answer of `GET /api/providers` and `POST /api/providers` */
export interface ProviderSelection {
  /** False when there is no valid file yet */
  configured: boolean;
  /** The providers that are on, in ALL_PROVIDERS order. All of them when not configured. */
  enabled: Provider[];
}

export interface ProviderSelectionRequest {
  enabled: Provider[];
}

export const isProvider = (value: unknown): value is Provider =>
  typeof value === 'string' && (ALL_PROVIDERS as readonly string[]).includes(value);

/** Known ids only, each once, in ALL_PROVIDERS order */
export const normalizeProviders = (values: readonly unknown[]): Provider[] =>
  ALL_PROVIDERS.filter((provider) => values.includes(provider));

/**
 * The enabled list of the file, or undefined for a file that does not count (wrong shape,
 * another version, or no known provider). Unknown ids are dropped.
 */
export function parseProvidersFile(value: unknown): Provider[] | undefined {
  if (!isRecord(value) || value.version !== PROVIDERS_FILE_VERSION) return undefined;
  if (!Array.isArray(value.enabled)) return undefined;
  const enabled = normalizeProviders(value.enabled);
  return enabled.length > 0 ? enabled : undefined;
}

/** The body of `POST /api/providers`. Strict: an unknown id is an error. */
export function parseProviderSelectionRequest(
  value: unknown
): { ok: true; value: ProviderSelectionRequest } | { ok: false; error: string } {
  if (!isRecord(value) || !Object.hasOwn(value, 'enabled') || !Array.isArray(value.enabled)) {
    return { ok: false, error: PROVIDER_SELECTION_MESSAGES.notList };
  }
  const list: unknown[] = value.enabled;
  if (list.length > ALL_PROVIDERS.length * 2 || !list.every(isProvider)) {
    return { ok: false, error: PROVIDER_SELECTION_MESSAGES.unknown };
  }
  const enabled = normalizeProviders(list);
  if (enabled.length === 0) return { ok: false, error: PROVIDER_SELECTION_MESSAGES.empty };
  return { ok: true, value: { enabled } };
}

/** The server's answer, checked; undefined when the browser cannot read it */
export function parseProviderSelectionResponse(value: unknown): ProviderSelection | undefined {
  if (!isRecord(value) || typeof value.configured !== 'boolean') return undefined;
  if (!Array.isArray(value.enabled)) return undefined;
  const enabled = normalizeProviders(value.enabled);
  if (enabled.length === 0) return undefined;
  return { configured: value.configured, enabled };
}

/**
 * The provider that new chats start with: the preferred one when it is on, else the first
 * provider that is on (ALL_PROVIDERS order: local ones first). The stored preference is kept, so
 * it comes back when the provider is turned on again.
 */
export function effectivePreferredProvider(
  preferred: Provider,
  enabled: readonly Provider[]
): Provider {
  if (enabled.includes(preferred)) return preferred;
  return enabled[0] ?? preferred;
}
