# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Local LLM UI is a React chat interface for interacting with multiple LLM providers: Ollama, LM Studio, Amazon Bedrock, Bedrock Mantle, Anthropic, OpenRouter, Groq, Cerebras, and Kiro (Kiro CLI 3 over the Agent Client Protocol; see `docs/KIRO-PROVIDER.md`). Built with TypeScript, Vite, shadcn/ui (Radix primitives + Tailwind CSS), and Dexie.js for client-side persistence.

## Commands

```bash
# Development
npm run dev              # Start dev server (http://localhost:5173)
npm run build            # TypeScript check + production build

# Quality
npm run lint             # ESLint check
npm run lint:fix         # ESLint auto-fix
npm run format           # Prettier format

# Testing
npm run test             # Watch mode
npm run test:run         # Single run
npm run test:ui          # With Vitest UI
npm test -- path/file.test.ts  # Single test file

# Make shortcuts (quiet output)
make check               # lint + test:run
make fix                 # format + lint:fix
```

## Architecture

### Provider Services (browser)

`src/services/*.ts` list the models of each provider (`getModels()`). `useAllModels.ts` calls them in parallel. The chat does not go through these services: `useBedrockChat.ts` posts to the provider's server proxy and reads one SSE format from all of them (`content`, `reasoning`, `toolCall`, `toolResult`, `metadata`, `error`).

| Service | Provider | Models from |
|---------|----------|-------------|
| `ollama.ts` | Ollama | `/api/ollama/api/tags` |
| `lmstudio.ts` | LM Studio | `/api/lmstudio-sdk/models`, then `/api/lmstudio/v1/models` |
| `bedrock.ts` | Amazon Bedrock | `/api/bedrock/models` |
| `mantle.ts` | Bedrock Mantle | `/api/mantle/models` with the key and the Region in `X-Mantle-Api-Key` and `X-Mantle-Region` |
| `aisdk.ts` | Groq, Cerebras, Anthropic | `/api/aisdk/models?provider=…` with the key in `X-Api-Key`. Anthropic: a live list from Anthropic `GET /v1/models` (at most 5 pages, `display_name` as the name); each upstream call has a 10 s timeout. On any failure the browser uses a static fallback list (Anthropic: the 4 latest Claude models) |
| `openrouter.ts` | OpenRouter | `/api/openrouter/models` |
| `kiro.ts` | Kiro | `POST /api/kiro/models` (a POST: a load can start Kiro CLI), `POST /api/kiro/sessions` and `/open` (the Kiro sessions section), `/api/kiro/status`, sign-in and sign-out, `POST /api/kiro/usage` (account credits) |

The provider API keys are only in the preferences (`local-llm-ui-preferences`). `useAllModels.ts` passes each key to `getModels({ apiKey })`; the services keep no copy. `src/utils/legacyApiKeys.ts` (`migrateLegacyApiKeys`, called in `src/main.tsx`) moves keys from the older `localStorage` entries once. Do not add another place that stores a key.

### Provider Choice (SEC-25)

The user turns providers on and off. The dev server stores the list in `~/.local-llm-ui/providers.json` (`{ "version": 1, "enabled": [...] }`, no keys; `server/provider-settings.ts`, 0700 folder, 0600 file, temp file and `rename`). `server/providers-proxy.ts` serves `GET /api/providers` (`{ configured, enabled }`) and `POST /api/providers` (`{ enabled }`, 1 KB, known ids only, at least one), and it is the gate of the provider routes: a route of a provider that is off gets `403` (`routeProvider`; `/api/aisdk` uses the `provider` query, and its chat body must name the same provider; `/api/bedrock-aisdk/mcp-status` is not gated). The plugin comes right after `react()` in `vite.config.ts`, before every proxy. The schema and parsers are in `src/utils/providerSelection.ts` (`ALL_PROVIDERS`, `effectivePreferredProvider`).

In the browser, `src/hooks/useProviderSelection.ts` reads the choice once (`useProviderSelection`, only in AppShell) and other views read the cache (`useEnabledProviders`, never fetches; all on with no cache). AppShell renders nothing before the choice is known, `ProviderSetup` (`src/layout/ProviderSetup.tsx`) when there is no file and no `local-llm-ui-preferences`, and else the app. With no file but saved preferences (an upgrade), `loadProviderSelection` stores all providers with no screen. `useAllModels(preferences, enabled)` runs no query for a provider that is off, `useKiroStatus` does not run while Kiro is off (so sessions and usage stay off), the checklist lists only providers that are on, and Preferences → Providers has a switch on each row and a **Turned off** group. The stored `preferredProvider` and the keys are kept; while the default provider is off, the app uses `effectivePreferredProvider`.

### Server Proxies (vite.config.ts → server/)

Vite middleware keeps credentials and SDK calls on the server. Each chat proxy uses the AI SDK `streamText` with the shared tool loop (`tool-loop.ts`), web search tool (`web-search.ts`), and MCP tools (`mcp-manager.ts`). Shared helpers: `security.ts` (`apiGuardPlugin`, the same-origin guard for every `/api` route: keep it the first plugin, add no other `enforce: 'pre'` plugin that serves `/api`, keep `server.cors` off, and add no `GET` that changes state; CORS, body limit in bytes (`readBodyWithLimit`), token cap, `endStreamWithError`; for each chat proxy `readChatRequest` (body limit, JSON, and the field checks of SEC-22, called before any key check, MCP start, or SSE header), `startEventStream` (SSE headers, right before the stream loop), `abortOnClose` (stops the provider call when the browser closes the response), and `capErrorText` / `sendJsonError` (error text at most 500 characters); `limitStreamedBody` (16 KB on the plain `/api/ollama` and `/api/lmstudio` proxies)), `think-tags.ts` (splits inline `<think>` tags into reasoning for Ollama and LM Studio).

- `/api/bedrock` (models), `/api/bedrock-aisdk` (chat, MCP status) → AWS SDK
- MCP servers (`server/mcp-manager.ts`): a local server's command is any program name or a full path that starts with `/` or `~/` (no allowlist, no relative path; SEC-01, SEC-23). The shape rule and the argument check are in `src/utils/mcpCommand.ts` (shared with the form's `validateMCPServerConfig`); `server/mcp-command.ts` (`resolveCommand`) finds the program on the child's `PATH` (the user's `PATH` wins), expands `~/` with `os.homedir()`, and the manager spawns that resolved path. Errors never show an argument value, a URL query, or the resolved host path. One start for each server id and config, the SDK init timeout (15 s, it ends the process), the last 4 KB of each child's stderr in the error text and a copy in the terminal (`[MCP <name>]`), and a client that leaves the cache when its process stops. `POST /api/bedrock-aisdk/mcp-status` takes `closeOthers: true` and closes servers that are off or no longer in the list. The browser checks on page load, when Preferences closes (`MCP_SERVERS_CHECK_EVENT`), when the MCP popover opens, and with the **Check** button (`src/components/sidebar/MCPServerCheck.tsx`), never while the user types. It sends only complete servers (`checkableServers` in `src/utils/mcpServers.ts`; `fetchMCPServerStatus` in `src/services/mcpStatus.ts`)
- MCP import (`server/mcp-import.ts`, routes in `server/mcp-import-proxy.ts`, a Vite plugin after `apiGuardPlugin`, no `enforce`; SEC-24): the **Import** line of the MCP Servers tab reads the MCP config files of other tools. The browser never sends a path: `importFiles()` is the fixed list (Kiro, Pi, Claude Code `~/.claude.json` top-level `mcpServers` only, Cursor, Claude Desktop, Gemini CLI, Devin Desktop, Windsurf; Codex is not read) under `os.homedir()`. A file must be a regular file after links, at most 4 MB (`MAX_IMPORT_FILE_BYTES`), strict `JSON.parse`; names go through `Object.hasOwn` and `isSafeServerName`. Both routes are `POST` only (405 for another method, 404 for another `/api/mcp/*` path), and every error is short JSON with no path and no value.
  - `POST /api/mcp/import/scan` (body at most 1 KB) returns, for each file, the tool, the file as `~/…`, a status (`ok`, `missing`, `too-large`, `unreadable`), and each server with no secret value: masked arguments (`maskArguments`: flags with key, token, secret, or password in the name, `-e`/`--env` and `--header`/`-H` values, and the query, fragment, and user info of any `scheme://` URL), the URL without query, env and header names only, the command and path arguments in the home folder as `~/…`, a `${…}` count, and `blocked` (the reason that the app cannot run it: `cannotRunReason` plus the SEC-03 rule from the exported `validateUrlSecurity`). It also has `homeHash` (`shortHash` of the home folder; none when the home folder is `/`). A server key is `tool:revision:name`, and the revision is a hash of the scan view.
  - `POST /api/mcp/import/read` (body at most 16 KB, `{ keys }`: 1 to 100 strings of at most 300 characters) reads the files again and returns the selected servers as `MCPServerConfig` with their values and `enabled: false`. It skips a server that is gone, changed, or blocked, with a reason. This is the only place where values leave the server.
  - The browser side: `src/services/mcpImport.ts` (`scanMCPImport`, `readMCPImport`), `src/components/sidebar/MCPServerImport.tsx` (the line and the list), and the scan on mount in `MCPServerSettings.tsx`. Imported servers go through the normal preferences save, off. **Not now** stores `shortHash` values of the "same server" keys in `preferences.mcpImportDismissed` (`string[]`, default `[]`), never key text. After **Not now**, the line counts and names only the rows with a hash that is not stored (`newImportRows`); **Import** lists all of them. `validateMCPServerConfig` also refuses an argument with shell characters, and env value fields are password fields.
- `/api/mantle` → Bedrock Mantle (OpenAI-compatible, no AI SDK)
- `/api/anthropic`, `/api/openrouter`, `/api/aisdk` (Groq, Cerebras) → API key in `X-Api-Key`
- `/api/ollama-aisdk`, `/api/lmstudio-aisdk` → local servers through the AI SDK (Ollama provider, OpenAI-compatible provider)
- `/api/lmstudio-sdk` → LM Studio SDK (model list)
- `/api/lmstudio`, `/api/ollama` → plain HTTP proxies
- `/api/kiro` → Kiro CLI (`server/kiro-proxy.ts`). Two layers sit behind it: `server/acp/` is the generic ACP harness layer (agent process, process groups, permissions, update mapping; it has no harness names, and a test checks this), and `server/kiro/` is the Kiro harness adapter. A new harness adds its own adapter folder next to `server/kiro/`.
  - `GET /api/kiro/status` runs `kiro-cli --version` and `kiro-cli whoami -f json` with `execFile` (no shell) and keeps the result 30 s. It also returns `folder` (`{ path, isDefault }`, the folder for new chats, written as `~/…`).
  - `POST /api/kiro/login` runs `kiro-cli login --use-device-flow` and streams the code and the sign-in URL as SSE.
  - `POST /api/kiro/login/cancel` stops the sign-in.
  - `POST /api/kiro/logout` signs out.
  - `POST /api/kiro/models` lists the Kiro models (a POST: a load can start Kiro CLI). It also returns `sessionOptions`: the agent (category `mode`) and the other session options of the short session, with Kiro's default values (`server/kiro/models.ts`). An option that Kiro keeps per process (`contentCollection`, named in `server/kiro/harness.ts`) has `scope: 'process'`. A body `{ refreshOptions: true }` (a strict boolean) loads the default options again with no status read; the browser throttles it to once a minute (`refreshDefaultSessionOptions` in `src/services/kiro.ts`).
  - `POST /api/kiro/sessions` lists the Kiro sessions from `session/list` (id, folder name, title, last change, status; never-used sessions are left out; kept 60 s). A POST: it can start Kiro CLI.
  - `POST /api/kiro/sessions/open` loads one session from Kiro's list with replay and returns it as compact messages (JSON, at most 16 MB). It is read only, and it closes the session after the replay (`server/kiro/sessions.ts`, `server/kiro/replay.ts`). With `ifUpdatedAfter` (an ISO time with a zone, at most 40 characters) the server finds the session's folder in its `session.json`, reads Kiro's exact `updatedAt` with a `session/list` of that folder (1 s cap), and answers `{ unchanged: true, updatedAt }` with no load when it is the same instant, 409 while a turn runs, or the replay after `skipTurns`. It never loads an id that Kiro does not list, and no answer has a path (SEC-18).
  - `POST /api/kiro/chat` streams a Kiro reply through one shared `kiro-cli acp` (`server/acp/agent.ts` with the Kiro harness in `server/kiro/harness.ts`; the route is `server/kiro/chat.ts`). It gets the new message, the earlier messages, and how many of them the Kiro session has seen (`src/utils/kiroChat.ts`). When Kiro asks to run a tool, it sends a `permission` event with a server-made `requestId` and Kiro's options, and a `permissionResult` event when the question ends (`src/utils/kiroPermissions.ts`). The body may also have `sessionOptions` (id → value, at most 20): the server sets only options that the session lists, to listed values, reads each one back, and sends a `sessionOptions` event with the current options (`server/kiro/chat-options.ts`, `server/acp/session-options.ts`, `src/utils/sessionOptions.ts`; SEC-20). For a known session it sends `sessionUpdatedBefore` (Kiro's time read after the load) right after `session`, and for every reply `sessionUpdatedAt` (the time after the turn) before `metadata`; a reply counts one more turn only when the time before equals the stored `kiro.updatedAt` (`isKiroChatInSync` in `src/utils/kiroSessions.ts`).
  - `POST /api/kiro/permission` answers one open Kiro question with `{ requestId, optionId }` (JSON, 1 KB at most; 404 for an unknown or ended question, 400 for an option that the question does not list). The open questions are in `server/acp/permission-registry.ts`. It never starts Kiro CLI.
  - `POST /api/kiro/usage` returns the account plan and credits (`server/kiro/usage.ts`, parser in `src/utils/kiroUsage.ts`). It calls `_kiro/account/getUsage`, keeps the result 5 min for each account (a call stores its result only when its account is still the current one), and does not start Kiro CLI when the status says signed out. A POST: it can start Kiro CLI.
  - `POST /api/kiro/settings` sets the folder for new Kiro chats: `{ workspaceDir: string | null }` (JSON, 4 KB at most; `null` is the default `~/.local-llm-ui/kiro`). The server checks the real path (exists, a folder, owned, writable, not `/`, the home folder, a system folder, or a settings folder) and stores it in `~/.local-llm-ui/kiro-settings.json` (mode 600). The chat body never has a folder (SEC-16, SEC-21). `server/kiro/settings.ts`, shared checks in `src/utils/kiroSettings.ts`. It never starts Kiro CLI.

Code shared by the browser and the server lives in `src/utils/` (`thinkingEffort.ts`, `toolSteps.ts`, `webSearch.ts`, `mediaTypes.ts`, `errorMessage.ts`, `kiroStatus.ts`, `kiroLogin.ts`, `kiroModels.ts`, `kiroChat.ts`, `kiroPermissions.ts`, `kiroSessions.ts`, `sessionOptions.ts`, `kiroSettings.ts`, `mcpCommand.ts`, `mcpImport.ts`, `providerSelection.ts`). Keep these free of DOM and Node imports.

### Data Persistence (Dexie.js/IndexedDB)

- `src/db/schema.ts` - Database schema (conversations, messages, savedPrompts). Version 3 adds the index `kiro.sessionId` on conversations (K7). Version 4 adds the table `attachments` (`id, messageId, conversationId`) with the bytes of attached files; a message keeps only the file metadata (`name`, `format`, `sizeBytes`, `kept`)
- `src/services/conversationService.ts` - Conversation CRUD. `addMessage(input, files)` writes the message and its file rows in one transaction; when the file write fails or the 500 MB cap is reached, it saves the message with the metadata only (`kept: false`), so the text is never lost. Delete and fork delete or copy the file rows
- `src/services/kiroImport.ts` - Import a Kiro session as a conversation, and add the turns that were made in the terminal
- `src/services/kiroSyncs.ts` - The sync of one chat with Kiro: `prepareKiroSend` (before each Kiro send, also with the section off, it asks the open route with `ifUpdatedAfter` and adds the new turns first) and the open check, queued per chat with `trackKiroSync`. A chat with no turn count gets one count-only recount on open
- `src/services/promptsService.ts` - Saved prompts operations

### Component Structure

- `src/layout/AppShell.tsx` - Main orchestrator, manages state
- `src/layout/AppLayout.tsx` - Layout wrapper with sidebar
- `src/components/chat/ChatContainer.tsx` - Chat UI container
- `src/components/chat/SessionAgentPicker.tsx`, `SessionOptionsMenu.tsx` - The **Agent** picker (ACP category `mode`) and the **Options** menu for a Kiro chat (K9). `SessionAgentList.tsx` is the agent list that the picker and the default agent row share
- `src/components/sidebar/KiroFolderSetting.tsx`, `KiroDefaultAgent.tsx` - The "Folder for new Kiro chats" and "Default agent" rows of the Kiro row in Preferences (KD, `KiroChatDefaults.tsx` renders both)
- `src/components/ai-elements/` - Reusable AI UI components (prompt-input, message, model-selector, reasoning, context)
- `src/components/sidebar/Sidebar.tsx` - Conversation list, saved prompts, preferences
- `src/components/ui/` - shadcn/ui components

### Key Hooks

- `useAllModels.ts` - Aggregates models from all providers
- `useBedrockChat.ts` - Chat state and streaming for every provider. The state of a running reply is not in the hook: it lives in `src/utils/replyStore.ts`, keyed by conversation id, so a reply keeps running when you open another chat. A run writes only through its own handle, and every database write of a reply uses the reply's own conversation id.
- `useReplies.ts` - `useReply(id)` and `useReplyActivity()` read the reply store with `useSyncExternalStore` (the reply of the open chat, and the sidebar words "Replying…" and "Waiting for your answer"). The toast rules are in `src/utils/replyNotice.ts` (`REPLY_NOTICE_RULES`), and `src/services/replyNotices.ts` shows the toast (the **Open** action only for a chat that is not on screen)
- `useConversation.ts`, `useConversations.ts` - Conversation state/CRUD
- `useSavedPrompts.ts` - Saved prompts with Dexie reactive queries
- `useKiroSessions.ts` - The Kiro sessions list (focus and 60 s refresh), import, and the sync of terminal turns on open (`syncKiroChatOnOpen`, only while the section is on and Kiro is signed in)
- `useSessionOptions.ts` - The agent and options of the open chat: lists from the last snapshot, values from the conversation (`kiro.options`), the picks that no reply has applied yet (kept in the conversation as `kiroPicks`, so they survive a reload), and for a new chat the default agent from `preferences.kiroDefaultAgent`. `refreshLists()` asks for the default lists again for a chat with no Kiro session

## Code Conventions

- **Commits**: Conventional Commits (`feat(scope):`, `fix(scope):`, `refactor(scope):`)
- **Components**: shadcn/ui (Radix UI + Tailwind), functional with hooks
- **TypeScript**: Strict mode, avoid `any`, use type imports (`import type { T }`)
- **Path alias**: `@/` maps to `src/`
- **Pre-commit**: Husky runs lint-staged (ESLint + Prettier)

## Provider-Specific Notes

- **Sampling parameters**: The app does not send `temperature` or `top_p` (UI or proxies). Claude 4.7+ rejects them ("`temperature` is deprecated for this model"); all models use their own defaults
- **Attached files**: one rule in `src/utils/attachments.ts` for the browser and the server: the file kinds (images png, jpeg, gif, webp only; PDF; Office; text and code), which provider reads which kind (`PROVIDER_TABLE`, `fileAccepts`), the limits (4.5 MB a file, 20 images and 5 other files a message, 7.5 MB in total), and the reasons in words. Ollama, LM Studio, and OpenRouter read images only for models whose model list reports vision (`ModelInfo.vision` → `UnifiedModel.accepts`). `server/model-messages.ts` (`toModelMessages`) turns the request messages into AI SDK messages for one provider: native file parts where the provider reads them, text files as `<file name="…">` blocks in the message text, and a `400` before the stream for a file that the provider cannot take. Mantle and Kiro take no files. OpenRouter always gets a `file-parser` plugin for a PDF (`native` for a model with `file` in its modalities, else the free `cloudflare-ai`), so OpenRouter never runs its paid OCR
- **LM Studio**: Turn on JIT Loading in the LM Studio server settings; the app does not load models itself

## Container Requirement

**All git operations (commit, push, tag) must run inside the git-workspace container.**

### Setup

1. **Check if running**: `docker ps --filter name=my-git-workspace --format '{{.Names}}'`
2. **Start only if not running**: `docker compose run -d --rm --name my-git-workspace git-workspace`

### Verify Git Identity

Before any commit, verify git config:

```bash
docker exec my-git-workspace sh -c "cat ~/.gitconfig.local"
```

Expected: username `praveenc`, email `1090396+praveenc@users.noreply.github.com`

### Running Git Commands

```bash
docker exec my-git-workspace git -C /workspace/repos/local-llm-ui <command>
docker exec my-git-workspace gh <command>
```

Repo path inside container: `/workspace/repos/local-llm-ui`

## Testing, Linting, Formatting and Build

Always use targets provided in the Makefile for the above operations

```bash
make check              # Quick validation(minimal output)

make fix                # Auto-fix issues
make check VERBOSE=1    # Full output for debugging
make build TAIL_LINES=5 # Even less output
```