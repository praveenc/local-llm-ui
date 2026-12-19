# AGENTS.md

Instructions for coding agents (Claude Code, Kiro, Codex, Cursor, Copilot, and others) and for the people who work with them. This file is the only copy of the shared instructions:

- Claude Code reads it through `CLAUDE.md`, which has one line: `@AGENTS.md`.
- Kiro and the other tools read this file directly.
- Rules for one tool or one scope go in that tool's own place, not here. For example, `.kiro/steering/ui-ux-guidelines.md` has the UI rules.
- Claude Code also loads the path-scoped rules in `.claude/rules/` and the permissions in `.claude/settings.json`.
- Personal rules (your git setup, your AWS profile) go in `CLAUDE.local.md` (Git ignores it) or in your user-level agent config. Do not put them here.

Keep this file short. It loads into every agent session. Put long explanations in `docs/` and link to them.

## Project

Local LLM UI is a React chat app for 10 model providers: Ollama, LM Studio, Splash, Amazon Bedrock, Bedrock Mantle, Anthropic, OpenRouter, Groq, Cerebras, and Kiro (Kiro CLI 3 over the Agent Client Protocol). Stack: TypeScript (strict), React 19, Vite 8, Tailwind CSS 4, shadcn/ui (Radix), TanStack Query, SQLite (`better-sqlite3`) through the local server (`server/storage/`), the AI SDK, and Vitest.

How it works: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Read the part that you change before you change it.

## Setup and run

- Node.js 22.12 or later. Run `npm install`. It runs `husky` (the Git hooks) and the install script of `better-sqlite3` (`allowScripts` in `package.json`). The script gets a prebuilt binary. When none exists for your Node.js version or platform, it builds from source with Python and a C++ toolchain. After you change the Node.js version, run `npm rebuild better-sqlite3`.
- For the browser scenarios, install Chromium one time: `npx playwright install chromium`.
- Start the app with `npm run dev` (http://localhost:5173). All `/api` routes are in `server/app.ts` (`createLocalApi`). The `local-api` plugin in `vite.config.ts` mounts them in the dev and preview servers.
- `npm run build && npm start` runs the standalone server (`server/main.ts`, built to `dist-server/`) at the same address. Do not run it and `npm run dev` together: they use the same port.
- AWS credentials and `AWS_REGION` for Bedrock come from the usual AWS chain and the shell that runs `npm run dev`. Vite does not put `.env` values in `process.env`, so a `.env` file has no effect on the server.
- The dev server keeps its own files in `~/.local-llm-ui/` (`providers.json`, `kiro-settings.json`, and the chat database in `data/`). Tests must never read or write the real folder (see [Tests](#tests)).

## Commands

Use the `make` targets. They keep the output short.

```bash
make verify                     # everything below + browser scenarios + diff report
make check                      # lint + all tests
make e2e                        # browser scenarios (Playwright)
make fix                        # Prettier + ESLint fixes
make build                      # type check + production build
make check VERBOSE=1            # full output, to debug a failure
make build TAIL_LINES=5         # less output
npx vitest run path/to/file.test.ts  # one test file (npm test watches)
npm run dev                     # the app, for a manual check
```

## Before you say that a change is done

1. Run `make verify`. It must pass. If a step fails, give its name and its output. Do not hide a failure, and do not skip a test to make the run pass. If a step fails, fix it and rerun only that step (`make check`, `make e2e`, or `npx vitest run <file>`). Run `make verify` one more time at the end. See [docs/verification.md](docs/verification.md).
2. Add or update tests for the behavior that you changed. A feature that a user can see also gets a browser scenario in `e2e/`.
3. Read the diff report. Remove the new unused code that it lists. Give the reason for each WARN in the pull request. A refactor must not grow the product code.
4. Put the report table in the pull request **Tests** section.
5. Update the docs that the change affects (see [Docs to update](#docs-to-update)).
6. Add an entry to `docs/CHANGELOG.md` for a change that a user can see.
7. Say what you did not check. For example: "I did not test this with a real provider."

## Code map

| Area | Where |
|---|---|
| App state, first-run gate | `src/layout/AppShell.tsx` |
| Chat UI | `src/components/chat/` (`ChatContainer.tsx` is the root) |
| Preferences dialog | `src/components/sidebar/PreferencesDialog.tsx`, `ProviderSettings.tsx` |
| Model lists of all providers | `src/hooks/useAllModels.ts`, `src/services/` |
| Chat stream of all providers | `src/hooks/useChat.ts`, `src/utils/replyStore.ts` |
| Server proxies | `server/`, registered in `server/app.ts` |
| Standalone server (`npm start`) | `server/main.ts`, `server/static.ts`, `server/host-check.ts` |
| Same-origin guard, body limits | `server/security.ts` |
| Kiro (ACP) | `server/acp/` (generic), `server/kiro/` (Kiro adapter) |
| Code shared by browser and server | `src/utils/` |
| Stored chats | `server/storage/`, `src/services/storageClient.ts`, `src/services/conversationService.ts` |
| Preferences and API keys | `src/utils/preferences.ts` |

## Rules

### Security

The app runs on the user's computer with the user's rights. Before you change a route, the MCP code, or a file on disk, read the part of [docs/SECURITY-LEARNINGS.md](docs/SECURITY-LEARNINGS.md) for your area. Find the headings with `grep -n '^## ' docs/SECURITY-LEARNINGS.md`. Then read only the section for MCP, the server proxy, or the client.

- Keep API keys only in the preferences (`local-llm-ui-preferences` in `localStorage`). Do not add another place that stores a key: not a file, not a service, not a log.
- Every `/api` route goes behind the same-origin guard (SEC-13). The `local-api` plugin is the only `enforce: 'pre'` plugin. `createApiGuard` runs first inside `createLocalApi`. Keep `server.cors` off.
- Use `POST` for a route that changes state. A `GET` must only read.
- Read a body with `readBodyWithLimit` and a small limit (SEC-07). Check the JSON with a parser in `src/utils/` before you use a field (SEC-22).
- Never take a file path from the browser. The server uses fixed paths under `os.homedir()`.
- A file that the server writes: folder 0700, file 0600, a temp file and then `rename` (see `server/provider-settings.ts`).
- Errors and logs give a reason. They never show a key, a file's content, an argument value, or a host path.
- A new security rule gets the next SEC number in `docs/SECURITY-LEARNINGS.md`, a row in its Audit History table, and a line in its File Structure list.

### Code

- TypeScript strict. No `any`. Use `import type` for types. Use the `@/` alias for `src/` in browser code.
- `src/utils/` is shared by the browser and the server. Do not import DOM or Node APIs there.
- `vite.config.ts` loads `server/` and the `src/utils/` files that the server imports. In these files, write relative imports with the `.ts` extension (`'../db/types.ts'`). Vite's native config loader warns about an import with no extension.
- UI: use shadcn/ui (`src/components/ui/`) and the theme tokens. All 8 theme variants must work. Read `.kiro/steering/ui-ux-guidelines.md` before UI work.
- The app does not send `temperature` or `top_p`. Do not add them.
- `src/db/types.ts` has the `Provider` type. `ALL_PROVIDERS` in `src/utils/providerSelection.ts` is the list of all providers.

### Add a provider

Change all of these, or the new provider is only partly there:

- `src/db/types.ts` (`Provider`) and `src/utils/providerSelection.ts` (`ALL_PROVIDERS`).
- `src/components/sidebar/providerOptions.ts` (label and icon) and `src/hooks/useAllModels.ts` (`PROVIDER_NAMES`, the service).
- `src/hooks/useChat.ts` (the chat route) and `src/utils/attachments.ts` (`PROVIDER_TABLE`, the files that it reads).
- `src/utils/preferences.ts` (`PROVIDER_API_KEY_FIELDS`), if it needs a key. `src/utils/thinkingEffort.ts` (`THINKING_EFFORT_PROVIDERS`), if it takes a thinking effort.
- `server/providers-proxy.ts` (`ROUTE_PROVIDERS`), so that the provider gate covers its routes. Its routes in `server/app.ts`.
- `src/components/chat/provider-logos.ts` (`PROVIDER_LOGO_MAP`) and `src/components/chat/providerHelp.ts` (the hint when the provider is not available). `src/components/ai-elements/model-selector.tsx` (the `provider` union of `ModelSelectorLogoProps`), if the logo name is new.
- `src/utils/modelContext.ts` (the context-window fallback), if the provider does not report a context size.
- `docs/providers.md`, `docs/ARCHITECTURE.md`, and the README.

`git grep -il <closest existing provider>` gives the full list. Use LM Studio for a local provider and Groq for a keyed provider.

A user who already has `~/.local-llm-ui/providers.json` gets the new provider turned off. Say this in the changelog.

### Add an `/api` route

- Register it in `server/app.ts` after the provider gate. Do not add a Vite plugin or a `server.proxy` entry for it.
- Follow the [Security](#security) rules.
- If the route belongs to one provider, add its prefix to `ROUTE_PROVIDERS` in `server/providers-proxy.ts`.
- Test it through `createApiGuard()` and a real HTTP server, as `server/__tests__/provider-settings.test.ts` does. Test a cross-site request (403), a body that is not JSON (415), and a body over the limit (413).

### Add a migration

- Add a new object to `MIGRATIONS` in `server/storage/migrations.ts`. Never change a released migration: a database that ran it does not run it again.
- An additive change (a new table, a new nullable column or a column with a default, a new index) keeps the `minCompatible` of the step before. An older app can still use the database.
- A breaking change (a drop, a rename, a new NOT NULL column with no default, a changed meaning) sets `minCompatible` to the new version. An older app then refuses the database, so it never writes bad data.
- Use `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`. A database whose version went back then migrates again with no error.
- SQLite has no `ADD COLUMN IF NOT EXISTS`. Read `PRAGMA table_info(<table>)` first and add the column only when it is missing. Otherwise a database whose version went back fails with "duplicate column name".
- A new or narrower `UNIQUE` or `CHECK` constraint is a breaking change: raise `minCompatible`. The structure check does not compare constraints, so only the marker protects an older app.
- Add a test in `server/storage/__tests__/db.test.ts`.

## Tests

- Vitest. Put tests in a `__tests__/` folder next to the code.
- The default environment is jsdom. A server test starts with `// @vitest-environment node`.
- A server test that touches the home folder injects a temporary home. A test that starts a real Vite server sets `HOME` to a temporary folder. Then the real `~/.local-llm-ui/` cannot change the result.
- A test that reads or writes chats, messages, files, or saved prompts calls `withInMemoryStorage()` from `src/test/storageHarness.ts`, not fake-indexeddb. It gives each test a new SQLite database in memory, with the real op handlers. Seed rows through the services or `seedRows()`. The storage hooks need no `QueryClientProvider`.
- A component that calls a TanStack Query hook needs a `QueryClientProvider`, or gets a prop, or mocks the hook.
- Test the behavior that a user sees: query by role and accessible name, not by class name.
- A test for a bug must fail without the fix. Check this one time before you finish.
- Browser scenarios are in `e2e/` (Playwright). They use the fakes in `e2e/fixtures.ts`, not a real provider. A page error or `console.error` fails the scenario.
- The browser scenarios share one server database and run in parallel. Give each chat its own text.
- Claude Code loads the full conventions for each test type from `.claude/rules/*-tests.md` and `.claude/rules/e2e.md`.

## Docs to update

| When you change | Update |
|---|---|
| What a user sees or does | `README.md` (only if a feature or a step changes), the guide in `docs/` |
| A provider | `docs/providers.md` |
| A route, a hook, a module | `docs/ARCHITECTURE.md`, and `docs/development.md` if a route changes |
| A security rule | `docs/SECURITY-LEARNINGS.md` |
| UI rules | `.kiro/steering/ui-ux-guidelines.md`, `docs/UIUX-IMPROVEMENTS.md` |
| Anything that a user can see | `docs/CHANGELOG.md` |
| Rules for agents | this file |

Changelog: add the entry under `## [Unreleased]`, then the month (`### 2026-11`), then `#### Added`, `Changed`, `Removed`, or `Fixed`. Say what changed for the user, and what was wrong before for a fix. End with the PR link, for example `([#165])`, and add the link line at the bottom of the file.

## Writing

Write docs, code comments, commit messages, and pull requests in ASD-STE100 Simplified Technical English:

- Use short sentences, one instruction or one fact in each sentence.
- Use the active voice and the present tense.
- Use one word for one thing. Use the UI's own words for buttons and fields, in **bold** in user docs.
- Give the reason for a rule.

## Git and pull requests

- Do not commit or push unless the user asks.
- Name a branch by its type: `feat/`, `fix/`, `refactor/`, `docs/`, `test/`, or `chore/`. For example `feat/provider-selection`.
- Use Conventional Commits: `feat(providers): add a choice of active providers`. Keep the subject under 72 characters. Write the body in ASD-STE100.
- Do not add AI signatures: no `Co-authored-by` lines for an AI, no "Generated with" lines, no session links. The commit author is the person who submits the change.
- Do not skip the pre-commit hook (`--no-verify`). It runs ESLint and Prettier on the staged files.
- Never commit secrets, `.env` files, or files under `~/.local-llm-ui/`.
- Open pull requests with `gh pr create`. Use these sections in the description:
  - **Summary**: what changes and why.
  - **Changes**: each file or area, and what changes in it.
  - **Tests**: the commands that you ran, with the results, and what you did not run.
  - **Notes**: decisions, limits, and follow-up work.
- The maintainer merges with a merge commit, not a squash. Keep each commit whole: it must build and pass the tests.
