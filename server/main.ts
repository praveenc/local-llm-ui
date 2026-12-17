/**
 * The standalone server (design 0001, section 3): `npm start` or `bin/local-llm-ui.mjs`. It runs
 * the built app from `dist/` and the same /api routes as the dev server, with no Vite.
 *
 * - Loopback only: 127.0.0.1 and ::1, never 0.0.0.0 (D1-6). Every request gets the Host check
 *   (SEC-27) first.
 * - The default address is http://localhost:5173, the origin of the dev server: the keys and
 *   preferences (localStorage) belong to that origin (D1-5). The chats are on the server. A port
 *   in use is an error; the server never picks another port (D1-9).
 * - One server at a time (`server-lock.ts`, D1-10).
 */
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import packageJson from '../package.json' with { type: 'json' };
import { createLocalApi } from './app.ts';
import { createHostCheck } from './host-check.ts';
import { errorCode } from './private-files.ts';
import { errorForLog, sendJson } from './security.ts';
import { acquireServerLock } from './server-lock.ts';
import { createStaticHandler } from './static.ts';

const DEFAULT_PORT = 5173;
const SHUTDOWN_LIMIT_MS = 5000;

const VERSION = packageJson.version;

const HELP = `Usage: local-llm-ui [options]

Runs Local LLM UI at http://localhost:${DEFAULT_PORT}.

Options:
  --port N     Listen on port N (1024-65535). Default ${DEFAULT_PORT}. The browser keeps your
               keys and preferences for one address, so on another port you type them again.
  --open       Open the app in the browser.
  --no-open    Do not open the browser. Default: open when the terminal is interactive.
  --version    Print the version.
  --help       Print this help.`;

const portInUseMessage = (port: number) =>
  `Port ${port} is in use. Local LLM UI or \`npm run dev\` may already be running. Stop it, or ` +
  'use `--port N` (the browser keeps your keys and preferences for one address, so on another ' +
  'port you type them again).';

type Command =
  | { run: 'help' }
  | { run: 'version' }
  | { run: 'server'; port: number; open: boolean }
  | { error: string };

/** The command line, parsed by hand: there are only five options */
export function parseArgs(args: string[], interactive: boolean): Command {
  let port = DEFAULT_PORT;
  let open = interactive;
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = args[i].split(/=(.*)/s);
    // `--open=false` must not turn the option on
    if (inline !== undefined && name !== '--port') return { error: `${name} takes no value.` };
    if (name === '--help' || name === '-h') return { run: 'help' };
    if (name === '--version' || name === '-v') return { run: 'version' };
    if (name === '--open') open = true;
    else if (name === '--no-open') open = false;
    else if (name === '--port') {
      const value = inline ?? args[++i];
      port = /^\d+$/.test(value ?? '') ? Number(value) : NaN;
      if (!(port >= 1024 && port <= 65535)) return { error: 'The port must be 1024-65535.' };
    } else return { error: 'Unknown option. Run with --help.' };
  }
  return { run: 'server', port, open };
}

export interface StartOptions {
  /** 0 picks a free port (tests) */
  port: number;
  home: string;
  open: boolean;
  /** The built app (`dist/`) */
  staticDir: string;
}

export interface RunningServer {
  port: number;
  url: string;
  /** Stops the api (MCP servers, Kiro), then the listeners, then removes the lock */
  close(): Promise<void>;
}

/** Listens on host, or rejects with the listen error */
function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

const closeServer = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve());
    // A chat that still streams would keep close() waiting
    server.closeAllConnections();
  });

export async function startServer(opts: StartOptions): Promise<RunningServer> {
  const release = await acquireServerLock(opts.home, { port: opts.port, version: VERSION });
  const api = createLocalApi({ home: opts.home });
  const servers: Server[] = [];
  try {
    const serveStatic = createStaticHandler(opts.staticDir);
    let hostCheck = createHostCheck(opts.port);
    const handler = (
      req: Parameters<typeof serveStatic>[0],
      res: Parameters<typeof serveStatic>[1]
    ) => {
      const fail = (err: unknown) => {
        console.error(`[local-api] A route failed: ${errorForLog(err)}`);
        if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
        else res.destroy();
      };
      hostCheck(req, res, () =>
        api.handle(req, res, (err) => {
          if (err === undefined) serveStatic(req, res).catch(fail);
          else fail(err);
        })
      );
    };

    let port = opts.port;
    for (const host of ['127.0.0.1', '::1']) {
      const server = createServer(handler);
      try {
        port = await listen(server, port, host);
        servers.push(server);
        // With port 0, the first listen picks the port
        hostCheck = createHostCheck(port);
      } catch (error) {
        // A computer with no IPv6 loopback
        if (host === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(errorCode(error) ?? '')) {
          continue;
        }
        throw errorCode(error) === 'EADDRINUSE' ? new Error(portInUseMessage(port)) : error;
      }
    }
    const url = `http://localhost:${port}`;
    if (opts.open) openBrowser(url);

    return {
      port,
      url,
      async close() {
        try {
          await api.close();
        } finally {
          await Promise.all(servers.map(closeServer));
          await release();
        }
      },
    };
  } catch (error) {
    await Promise.all(servers.map(closeServer));
    try {
      await api.close();
    } finally {
      await release();
    }
    throw error;
  }
}

const OPENERS: Partial<Record<NodeJS.Platform, string>> = { darwin: 'open', linux: 'xdg-open' };

function openBrowser(url: string): void {
  const command = OPENERS[process.platform];
  if (!command) return;
  execFile(command, [url], (error) => {
    if (error) console.log(`Could not open the browser. Open ${url}`);
  });
}

/** The command line entry: `node dist-server/main.js` and `bin/local-llm-ui.mjs` */
export async function main(args: string[]): Promise<void> {
  const command = parseArgs(args, !!process.stdout.isTTY && !process.env.CI);
  if ('error' in command) {
    console.error(command.error);
    process.exit(1);
  }
  if (command.run === 'help') return console.log(HELP);
  if (command.run === 'version') return console.log(VERSION);

  let running: RunningServer;
  try {
    running = await startServer({
      port: command.port,
      open: command.open,
      home: os.homedir(),
      staticDir: path.join(import.meta.dirname, '../dist'),
    });
  } catch (error) {
    // A Node error message can hold a path: print only its code
    const code = errorCode(error);
    console.error(code ? `Could not start Local LLM UI (${code}).` : (error as Error).message);
    process.exit(1);
  }
  console.log(`Local LLM UI v${VERSION} running at ${running.url}`);

  // D1-13: a clean stop removes the lock; a stop that hangs ends after 5 s with code 1
  let stopping = false;
  const stop = () => {
    // SIGINT and SIGTERM together must not close the server twice
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
    running.close().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

const isEntry = () => {
  try {
    return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (isEntry()) void main(process.argv.slice(2));
