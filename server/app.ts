/**
 * The composition root of the `/api` routes (design 0001, D1-1). The Vite dev and preview servers
 * (the `local-api` plugin in vite.config.ts) and the standalone server (`server/main.ts`) mount
 * the same handler, so each route is registered in one place.
 *
 * Order (D1-2): the same-origin guard (SEC-13), then the provider gate (SEC-25), then the routes.
 * Register a new route after the provider gate.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import type { Connect } from 'vite';

import { createAISDKProxy } from './aisdk-proxy.ts';
import { createAnthropicProxy } from './anthropic-aisdk-proxy.ts';
import { handleAskUserAnswer } from './ask-user.ts';
import { handleBedrockAISDKRequest } from './bedrock-aisdk-proxy.ts';
import { handleBedrockRequest } from './bedrock-proxy.ts';
import { createKiroProxy } from './kiro-proxy.ts';
import { createLMStudioAISDKProxy } from './lmstudio-aisdk-proxy.ts';
import { handleLMStudioRequest } from './lmstudio-proxy.ts';
import { handleMantleRequest } from './mantle-proxy.ts';
import { createMCPImportProxy } from './mcp-import-proxy.ts';
import { closeAllMCPClients } from './mcp-manager.ts';
import { createOllamaAISDKProxy } from './ollama-aisdk-proxy.ts';
import { createOpenRouterAISDKProxy } from './openrouter-aisdk-proxy.ts';
import { createPlainProxy } from './plain-proxy.ts';
import { createProviderSettings } from './provider-settings.ts';
import { createProvidersProxy } from './providers-proxy.ts';
import { createApiGuard } from './security.ts';
import { createSplashAISDKProxy } from './splash-aisdk-proxy.ts';
import { handleSplashRequest } from './splash.ts';
import { type Storage, createStorage } from './storage/index.ts';
import { createStorageRoutes } from './storage/routes.ts';

export interface LocalApi {
  /** A Connect middleware: it answers an `/api` request, or calls `next()` */
  handle(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void;
  /** Stops the MCP servers and the Kiro agent, and closes the database */
  close(): Promise<void>;
}

/**
 * `home` is for tests. The default is the real home folder of each module. `storage` is for tests
 * too; the default is the database in `home` (design 0002).
 */
export function createLocalApi(opts: { home?: string; storage?: Storage } = {}): LocalApi {
  const { home } = opts;
  const kiro = createKiroProxy();
  const storage = opts.storage ?? createStorage({ home: home ?? homedir() });
  const storageRoutes = createStorageRoutes(storage);
  const handlers: Connect.NextHandleFunction[] = [
    // Rejects cross-site requests to /api (SEC-13). Keep it first, before every route
    createApiGuard(),
    // The provider choice (GET and POST /api/providers) and the gate of the provider routes: a
    // provider that is off gets a 403 (SEC-25). Before every provider route
    createProvidersProxy(home ? { settings: createProviderSettings({ home }) } : {}),
    // Chats, messages, files, and saved prompts (SEC-28). Not a provider route
    storageRoutes,
    // The answers to the ask_user tool of the chat proxies (not Kiro or Mantle) (SEC-26)
    async (req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/api/ask-user/answer' || path.startsWith('/api/ask-user/answer/')) {
        await handleAskUserAnswer(req, res);
      } else {
        next();
      }
    },
    // /api/bedrock-aisdk is the chat and MCP status; /api/bedrock is the model list
    async (req, res, next) => {
      if (req.url?.startsWith('/api/bedrock-aisdk')) {
        await handleBedrockAISDKRequest(req, res);
      } else if (req.url?.startsWith('/api/bedrock')) {
        await handleBedrockRequest(req, res);
      } else {
        next();
      }
    },
    // Bedrock Mantle (OpenAI-compatible endpoints)
    async (req, res, next) => {
      if (req.url?.startsWith('/api/mantle')) {
        await handleMantleRequest(req, res);
      } else {
        next();
      }
    },
    createAISDKProxy(), // Groq and Cerebras
    createAnthropicProxy(),
    createLMStudioAISDKProxy(),
    createOllamaAISDKProxy(),
    createSplashAISDKProxy(),
    // Splash model list (GET only)
    async (req, res, next) => {
      if (req.url?.startsWith('/api/splash/')) await handleSplashRequest(req, res);
      else next();
    },
    createOpenRouterAISDKProxy(),
    // Kiro CLI status, sign-in, sign-out, models, and chat
    kiro,
    // Import MCP servers from the config files of other tools (POST only, SEC-13)
    createMCPImportProxy({ home }),
    // LM Studio SDK: model management
    async (req, res, next) => {
      if (!req.url?.startsWith('/api/lmstudio-sdk')) {
        next();
        return;
      }
      try {
        await handleLMStudioRequest(req, res);
      } catch {
        console.warn('[LMStudio] Model discovery unavailable — local server is not connected.');
        if (!res.headersSent) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: 'LM Studio is not connected. Start LM Studio and enable its local server.',
              errorType: 'ConnectionError',
            })
          );
        }
      }
    },
    // The plain proxies to the local model servers, prefix removed (D1-3)
    createPlainProxy('/api/lmstudio', 'http://localhost:1234', 'LM Studio'),
    createPlainProxy('/api/ollama', 'http://localhost:11434', 'Ollama'),
  ];

  return {
    handle(req, res, done) {
      let index = 0;
      const next = (err?: unknown): void => {
        const handler = handlers[index++];
        if (err !== undefined || !handler) {
          done(err);
          return;
        }
        // A route that throws or rejects gets the error handler of the server, not a crash
        try {
          void Promise.resolve(handler(req, res, next)).catch(next);
        } catch (error) {
          next(error);
        }
      };
      next();
    },
    async close() {
      // Each part closes, also when an earlier part fails
      const steps = [
        () => kiro.close(),
        () => storageRoutes.close(),
        () => storage.close(),
        closeAllMCPClients,
      ];
      const results = await Promise.allSettled(steps.map(async (step) => step()));
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
}
