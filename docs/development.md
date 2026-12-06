# Development

This guide tells you how to build and test Local LLM UI, and how the app works.

[← Back to README](../README.md)

For the project structure and the technologies, see the [README](../README.md#project-structure).

## Commands

| Command | Action |
|---|---|
| `npm run dev` | Start the development server on port 5173 |
| `npm run build` | Do a type check and make a production build |
| `npm run lint` / `npm run lint:fix` | Run ESLint / fix ESLint problems |
| `npm run format` | Format the code with Prettier |
| `npm run test` / `npm run test:run` | Run the tests in watch mode / one time |
| `make check` | Run lint and the tests with short output |
| `make e2e` | Run the browser scenarios (Playwright) |
| `make verify` | Run all checks, the build, the browser scenarios, and the diff report. See [Verification](verification.md) |
| `make fix` | Format the code and fix lint problems |

Husky runs ESLint and Prettier on the staged files before each commit. The **Check** workflow (`.github/workflows/check.yml`) runs ESLint, the Prettier check, all tests, and the build on each pull request and on `main`. Its **verify** job runs the browser scenarios and the diff report. A pull request with a failed check must not merge. For the contribution rules, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## How it works

The React app runs in the browser. Vite middleware in `vite.config.ts` adds server proxies. The proxies keep AWS credentials and SDK calls on the server.

| Route | Target |
|---|---|
| `/api/ollama`, `/api/ollama-aisdk` | Ollama on `localhost:11434` |
| `/api/lmstudio`, `/api/lmstudio-sdk`, `/api/lmstudio-aisdk` | LM Studio on `localhost:1234` |
| `/api/bedrock`, `/api/bedrock-aisdk` | Amazon Bedrock through the AWS SDK. `/api/bedrock-aisdk/mcp-status` also checks the MCP servers for every provider |
| `/api/mantle` | Bedrock Mantle |
| `/api/anthropic` | Anthropic |
| `/api/openrouter` | OpenRouter |
| `/api/aisdk` | Groq and Cerebras |
| `/api/ask-user/answer` | Your answer to the questions of the `ask_user` tool. It goes to the chat reply that waits for it (no outside call) |
| `/api/kiro` | Kiro CLI on the computer that runs the app: status, sign-in, models, chat, permission answers, saved sessions, the folder for new chats, and account credits |
| `/api/providers` | The providers that are on (`GET` reads, `POST` saves `~/.local-llm-ui/providers.json`). It is also the gate: a route of a provider that is off gets the error 403 |
| `/api/mcp/import/scan`, `/api/mcp/import/read` | The MCP servers in the config files of other tools (a fixed list of files in your home folder) |

The routes accept requests only from the pages of the app. A request from a different website gets the error 403. A request with a body (`POST`, `PUT`, `PATCH`, or `DELETE`) that is not JSON gets the error 415. Scripts and `curl` can still call the routes: they do not send the headers of a browser, but a request with a body must send `Content-Type: application/json`.
