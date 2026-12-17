import type { IncomingMessage, ServerResponse } from 'http';

import { parseSplashModels } from '../src/utils/splashModels.ts';
import { errorForLog, sendJson } from './security.ts';

const DEFAULT_PORT = 8000;
const REQUEST_TIMEOUT_MS = 5000;
/** Splash serves one model, so its list is small. Another program on the port gets no more. */
const MODELS_BODY_MAX = 256 * 1024;

/** The key that the provider needs when the user sets none; Splash ignores it without --api-key */
const SPLASH_KEY_PLACEHOLDER = 'splash';

/** `SPLASH_PORT` as an integer from 1 to 65535, else 8000 */
export function parseSplashPort(env: NodeJS.ProcessEnv): number {
  const raw = env.SPLASH_PORT?.trim() ?? '';
  const port = /^\d+$/.test(raw) ? Number(raw) : 0;
  return port >= 1 && port <= 65535 ? port : DEFAULT_PORT;
}

// Read once at start. The host is fixed: the browser cannot point the server at another host.
const splashPort = parseSplashPort(process.env);
export const splashBaseUrl = `http://127.0.0.1:${splashPort}/v1`;

const NOT_CONNECTED = `Cannot connect to Splash on port ${splashPort}. Start it with \`splash serve\`.`;
const KEY_REJECTED =
  'Splash rejected the API key. Set the Splash API key in Preferences, or start Splash without --api-key.';
const LOADING = 'Splash is loading the model. Try again in a few seconds.';

/** The key of the request header, or the placeholder */
export function splashKey(headers: IncomingMessage['headers']): string {
  const key = headers['x-api-key'];
  return (typeof key === 'string' && key.trim()) || SPLASH_KEY_PLACEHOLDER;
}

/** The text for an upstream HTTP status, or undefined for other statuses */
function statusText(status: unknown): string | undefined {
  if (status === 401) return KEY_REJECTED;
  if (status === 503) return LOADING;
  return undefined;
}

/** A short message for a chat error. It never has the key: the text comes from fixed strings. */
export function splashErrorMessage(error: unknown, fallback: (error: unknown) => string): string {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  const text = statusText(status);
  if (text) return text;
  const message = error instanceof Error ? error.message : '';
  return message.includes('ECONNREFUSED') || message.includes('fetch failed')
    ? NOT_CONNECTED
    : fallback(error);
}

/** The body as text; throws when it is over `max` bytes, before it reads more */
async function readCapped(response: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw new Error('Model list too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleSplashRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const { pathname } = new URL(req.url || '', 'http://localhost');
  if (pathname !== '/api/splash/models') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
    return;
  }

  let response: Response;
  try {
    // No Origin or Host from the browser: Splash answers 403 to a browser Origin
    response = await fetch(`${splashBaseUrl}/models`, {
      headers: { Authorization: `Bearer ${splashKey(req.headers)}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      // Never follow a redirect: it could send the key to another host. A 3xx gets the 502 below.
      redirect: 'manual',
    });
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'TimeoutError') {
      sendJson(res, 504, { error: `Splash on port ${splashPort} did not answer in time.` });
    } else {
      sendJson(res, 503, { error: NOT_CONNECTED });
    }
    return;
  }

  const notSplash = { error: `The server on port ${splashPort} is not Splash.` };
  const text = statusText(response.status);
  if (text || !response.ok) {
    // The body is not read: cancel it, so that the connection is free
    await response.body?.cancel();
    sendJson(res, text ? response.status : 502, text ? { error: text } : notSplash);
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(await readCapped(response, MODELS_BODY_MAX));
  } catch (error) {
    console.warn('[Splash] Model list is not JSON:', errorForLog(error));
    sendJson(res, 502, notSplash);
    return;
  }
  const parsed = parseSplashModels(body);
  if (!parsed) {
    sendJson(res, 502, notSplash);
    return;
  }
  sendJson(res, 200, parsed);
}
