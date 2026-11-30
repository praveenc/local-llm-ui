import { LMStudioClient } from '@lmstudio/sdk';
import type { IncomingMessage, ServerResponse } from 'http';

import { setCORSHeaders } from './security.ts';

// LMStudio SDK client - connects via WebSocket to LM Studio
let client: LMStudioClient | null = null;
let clientConnectionFailed = false;
let lastConnectionAttempt = 0;
const CONNECTION_RETRY_DELAY = 5000; // 5 seconds between retry attempts
const LMSTUDIO_HTTP_MODELS_URL = 'http://127.0.0.1:1234/v1/models';

async function isLMStudioReachable(): Promise<boolean> {
  try {
    const response = await fetch(LMSTUDIO_HTTP_MODELS_URL, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    return response.ok || response.status >= 400;
  } catch {
    return false;
  }
}

const NOT_CONNECTED_MESSAGE =
  'LM Studio is not connected. Start LM Studio and enable its local server.';

/** The app's own "not connected" error. It already ran the wait of 5 s, so no reset follows it. */
class LMStudioNotConnectedError extends Error {
  constructor() {
    super(NOT_CONNECTED_MESSAGE);
    this.name = 'LMStudioNotConnectedError';
  }
}

/** The connection that is in progress. Calls at the same time share it. */
let connecting: Promise<LMStudioClient> | null = null;

async function connect(): Promise<LMStudioClient> {
  const isReachable = await isLMStudioReachable();
  if (!isReachable) {
    clientConnectionFailed = true;
    // The wait of 5 s starts when the attempt fails, also when the SDK test took 5 s to fail
    lastConnectionAttempt = Date.now();
    throw new LMStudioNotConnectedError();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Create client with error handling
    const next = new LMStudioClient({
      // Use default localhost connection
      baseUrl: 'ws://127.0.0.1:1234',
    });
    // Test the connection by making a simple call with a timeout
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Connection timeout')), 5000);
    });
    await Promise.race([next.system.listDownloadedModels(), timeoutPromise]);
    client = next;
    clientConnectionFailed = false;
    return next;
  } catch {
    client = null;
    clientConnectionFailed = true;
    lastConnectionAttempt = Date.now();
    throw new LMStudioNotConnectedError();
  } finally {
    clearTimeout(timer);
  }
}

async function getClient(): Promise<LMStudioClient> {
  if (client) return client;

  // If connection previously failed, wait before retrying
  if (clientConnectionFailed && Date.now() - lastConnectionAttempt < CONNECTION_RETRY_DELAY) {
    throw new LMStudioNotConnectedError();
  }

  connecting ??= connect().finally(() => {
    connecting = null;
  });
  return connecting;
}

// Reset client on connection errors (allows retry)
function resetClient(): void {
  client = null;
  clientConnectionFailed = false;
}

export async function handleLMStudioRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const url = new URL(req.url || '', `http://${req.headers.host}`);
  const pathname = url.pathname;

  // Set CORS headers (SEC-05: restricted to dev server origins)
  setCORSHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    res.end();
    return;
  }

  try {
    if (pathname === '/api/lmstudio-sdk/models') {
      await handleListModels(res);
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  } catch (error) {
    const err = error as Error;

    let errorMessage = 'Internal server error';
    let statusCode = 500;

    // Check for connection-related errors
    const isConnectionError =
      err.message?.includes('ECONNREFUSED') ||
      err.message?.includes('connect') ||
      err.message?.includes('WebSocket') ||
      err.message?.includes('Cannot connect to LM Studio') ||
      err.message?.includes('LM Studio is not connected') ||
      err.message?.includes('Failed to connect');

    if (isConnectionError) {
      console.warn('[LMStudio] Model discovery unavailable — local server is not connected.');
      errorMessage = 'LM Studio is not connected. Start LM Studio and enable its local server.';
      statusCode = 503;
      // Reset the client so the next request connects again. Not after the app's own error:
      // it set the wait of 5 s, and a reset would end the wait.
      if (!(error instanceof LMStudioNotConnectedError)) resetClient();
    } else {
      console.error('LMStudio SDK proxy error:', error);
    }

    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: errorMessage,
        errorType: err.name,
        errorDetail: err.message,
      })
    );
  }
}

async function handleListModels(res: ServerResponse): Promise<void> {
  const lmstudio = await getClient();

  // Get all downloaded models (not just loaded ones)
  const downloadedModels = await lmstudio.system.listDownloadedModels();

  // Filter out embedding models and map to our format
  const models = downloadedModels
    .filter((model) => model.type === 'llm')
    .map((model) => ({
      modelId: model.path,
      modelName: model.displayName || model.path,
      modelKey: model.modelKey,
      provider: 'lmstudio',
      maxContextLength: model.maxContextLength,
      architecture: model.architecture,
      paramsString: model.paramsString,
      // LM Studio says whether the model reads images (D-A c)
      vision: 'vision' in model && model.vision === true,
    }));

  console.log(`LMStudio SDK: Found ${models.length} LLM models`);

  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ models }));
}
