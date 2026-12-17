/**
 * The provider choice (SEC-25):
 *
 * - `GET /api/providers` returns `{ configured, enabled }`. It only reads the file.
 * - `POST /api/providers` (JSON, at most 1 KB) takes `{ enabled: Provider[] }`: known ids only,
 *   at least one. It writes `~/.local-llm-ui/providers.json` and returns the stored choice.
 *
 * The same middleware is the gate of the provider routes: a request to the route of a provider
 * that is off gets a 403 before any proxy reads it. While the file is not set up, every provider
 * is on. In `createLocalApi` (server/app.ts) it runs after the same-origin guard (SEC-13) and
 * before every provider route. The browser never sends a path.
 */
import type { Connect } from 'vite';

import type { Provider } from '../src/db/types.ts';
import {
  PROVIDER_SELECTION_BODY_LIMIT,
  isProvider,
  parseProviderSelectionRequest,
} from '../src/utils/providerSelection.ts';
import { getProviderSettings } from './provider-settings.ts';
import type { ProviderSettings } from './provider-settings.ts';
import { isApiPath, readBodyWithLimit, sendJson } from './security.ts';

/**
 * Route prefix → provider. A prefix matches the path itself or the path plus `/…`, so
 * `/api/bedrock` does not match `/api/bedrock-aisdk`. `/api/aisdk` serves Groq, Cerebras, and the
 * Anthropic model list: its provider is the `provider` query parameter.
 */
const ROUTE_PROVIDERS: ReadonlyArray<readonly [string, Provider | 'query']> = [
  ['/api/bedrock-aisdk', 'bedrock'],
  ['/api/bedrock', 'bedrock'],
  ['/api/mantle', 'bedrock-mantle'],
  ['/api/aisdk', 'query'],
  ['/api/anthropic', 'anthropic'],
  ['/api/openrouter', 'openrouter'],
  ['/api/lmstudio-aisdk', 'lmstudio'],
  ['/api/lmstudio-sdk', 'lmstudio'],
  ['/api/lmstudio', 'lmstudio'],
  ['/api/ollama-aisdk', 'ollama'],
  ['/api/ollama', 'ollama'],
  ['/api/splash-aisdk', 'splash'],
  ['/api/splash', 'splash'],
  ['/api/kiro', 'kiro'],
];

/** Routes under a provider prefix that serve the whole app, not that provider */
const SHARED_ROUTES: ReadonlySet<string> = new Set(['/api/bedrock-aisdk/mcp-status']);

export type RouteProvider =
  { kind: 'none' } | { kind: 'provider'; provider: Provider } | { kind: 'unknown' };

/**
 * The provider that a request path serves. `unknown`: an `/api/aisdk` request with no known
 * `provider` query parameter.
 */
export function routeProvider(pathname: string, search: URLSearchParams): RouteProvider {
  if (SHARED_ROUTES.has(pathname)) return { kind: 'none' };
  for (const [prefix, provider] of ROUTE_PROVIDERS) {
    if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) continue;
    if (provider !== 'query') return { kind: 'provider', provider };
    const value = search.get('provider');
    return isProvider(value) ? { kind: 'provider', provider: value } : { kind: 'unknown' };
  }
  return { kind: 'none' };
}

export function createProvidersProxy(
  options: { settings?: ProviderSettings } = {}
): Connect.NextHandleFunction {
  const settings = () => options.settings ?? getProviderSettings();

  return async (req, res, next) => {
    const raw = req.url ?? '/';
    let url: URL | undefined;
    try {
      url = new URL(raw, 'http://localhost');
    } catch {
      url = undefined;
    }
    // The routes match the raw path. A path that the parser changes (`..`, `%2e`, `//`) could
    // name one route here and another route there, so it does not go past the gate
    if (url?.pathname !== raw.split('?')[0] && isApiPath(raw)) {
      sendJson(res, 400, { error: 'Invalid request path' });
      return;
    }
    if (!url) return next();
    const { pathname } = url;

    try {
      if (pathname === '/api/providers') {
        if (req.method === 'GET') {
          sendJson(res, 200, await settings().read());
          return;
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, POST' });
          return;
        }
        const body = await readBodyWithLimit(req, res, PROVIDER_SELECTION_BODY_LIMIT);
        if (body === null) return;
        let json: unknown;
        try {
          json = JSON.parse(body);
        } catch {
          sendJson(res, 400, { error: 'The request body is not valid JSON' });
          return;
        }
        const parsed = parseProviderSelectionRequest(json);
        if (!parsed.ok) {
          console.log('[providers] choice refused: not a valid list');
          sendJson(res, 400, { error: parsed.error });
          return;
        }
        const stored = await settings().write(parsed.value.enabled);
        console.log(`[providers] choice saved: ${stored.enabled.length} on`);
        sendJson(res, 200, stored);
        return;
      }

      const route = routeProvider(pathname, url.searchParams);
      if (route.kind === 'none') return next();
      if (route.kind === 'unknown') {
        sendJson(res, 400, { error: 'Invalid or missing provider' });
        return;
      }
      const { enabled } = await settings().read();
      if (enabled.includes(route.provider)) return next();
      console.warn(`[providers] blocked a request: ${route.provider} is off`);
      sendJson(res, 403, {
        error: 'This provider is turned off. Turn it on in Preferences → Providers.',
      });
    } catch {
      console.warn('[providers] route failed');
      if (!res.headersSent) sendJson(res, 500, { error: 'Could not read or save the providers' });
      else res.end();
    }
  };
}
