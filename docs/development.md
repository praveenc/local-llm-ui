# Development

This guide tells you how to build and test Local LLM UI, and how the app works.

[← Back to README](../README.md)

For the project structure and the technologies, see the [README](../README.md#project-structure).

## Commands

| Command | Action |
|---|---|
| `npm run dev` | Start the development server on port 5173 |
| `npm run build` | Do a type check and build the app (`dist/`) and the standalone server (`dist-server/`) |
| `npm start` | Start the built standalone server on port 5173 (`--port N`, `--no-open`; put them after `--`) |
| `npm run lint` / `npm run lint:fix` | Run ESLint / fix ESLint problems |
| `npm run format` | Format the code with Prettier |
| `npm run test` / `npm run test:run` | Run the tests in watch mode / one time |
| `make check` | Run lint and the tests with short output |
| `make e2e` | Run the browser scenarios (Playwright) |
| `make verify` | Run all checks, the build, the browser scenarios, and the diff report. See [Verification](verification.md) |
| `make fix` | Format the code and fix lint problems |

Husky runs ESLint and Prettier on the staged files before each commit. The **Check** workflow (`.github/workflows/check.yml`) runs on each pull request and on `main`. Its jobs run in parallel: **lint** (ESLint and the Prettier check, with a cache of the files that passed), **test** (all tests, in 2 shards), **build**, and **verify** (the browser scenarios and the diff report). To change the number of shards, change the `shard` list and the `--shard` value together. A pull request with a failed check must not merge. For the contribution rules, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## How it works

The React app runs in the browser. The server proxies keep AWS credentials and SDK calls on the server. All `/api` routes are in one handler, `createLocalApi` in `server/app.ts`. Two servers mount it:

- `npm run dev`: the Vite dev server. The `local-api` plugin in `vite.config.ts` mounts the routes. `npm run preview` mounts them too.
- `npm start`: the standalone server (`server/main.ts`), after `npm run build`. It serves `dist/` and the same routes, with no Vite. It listens only on `127.0.0.1` and `::1`, and it refuses a request with another `Host` (421). Only one runs at a time (`~/.local-llm-ui/server.lock`).

Do not run both at the same time: they use the same port. Keep port 5173, because the browser stores the API keys and preferences for one address.

The server stores the chats, messages, attached files, and saved prompts in a SQLite database, `~/.local-llm-ui/data/app.db`, with the file bytes in `~/.local-llm-ui/data/files/`. Tests must never open this folder: a unit test uses `withInMemoryStorage()` (`src/test/storageHarness.ts`), and a server test gives `createStorage` a temporary home.

To add a route, register it in `server/app.ts` after the provider gate.

| Route | Target |
|---|---|
| `/api/ollama`, `/api/ollama-aisdk` | Ollama on `localhost:11434`. `/api/ollama/*` is a plain proxy (`server/plain-proxy.ts`): 502 when Ollama does not run |
| `/api/lmstudio`, `/api/lmstudio-sdk`, `/api/lmstudio-aisdk` | LM Studio on `localhost:1234`. `/api/lmstudio/*` is a plain proxy: 502 when LM Studio does not run |
| `/api/splash-aisdk/chat`, `/api/splash/models` | Splash on `127.0.0.1`, port `SPLASH_PORT` or `8000`. Not a plain proxy: the models route makes a server-side fetch, because Splash rejects a browser `Origin`. 503 when Splash does not answer |
| `/api/bedrock`, `/api/bedrock-aisdk` | Amazon Bedrock through the AWS SDK. `/api/bedrock-aisdk/mcp-status` also checks the MCP servers for every provider |
| `/api/mantle` | Bedrock Mantle |
| `/api/anthropic` | Anthropic |
| `/api/openrouter` | OpenRouter |
| `/api/aisdk` | Groq and Cerebras |
| `/api/ask-user/answer` | Your answer to the questions of the `ask_user` tool. It goes to the chat reply that waits for it (no outside call) |
| `/api/kiro` | Kiro CLI on the computer that runs the app: status, sign-in, models, chat, permission answers, saved sessions, the folder for new chats, and account credits |
| `/api/providers` | The providers that are on (`GET` reads, `POST` saves `~/.local-llm-ui/providers.json`). It is also the gate: a route of a provider that is off gets the error 403 |
| `/api/storage/<op>`, `/api/storage/files/<id>`, `/api/storage/events` | The chats, messages, files, and saved prompts in the local database (`POST` for each operation, `GET` for the file bytes and the change feed). Not a provider route |
| `/api/mcp/import/scan`, `/api/mcp/import/read` | The MCP servers in the config files of other tools (a fixed list of files in your home folder) |

The routes accept requests only from the pages of the app. A request from a different website gets the error 403. A request with a body (`POST`, `PUT`, `PATCH`, or `DELETE`) that is not JSON gets the error 415. Scripts and `curl` can still call the routes: they do not send the headers of a browser, but a request with a body must send `Content-Type: application/json`.
