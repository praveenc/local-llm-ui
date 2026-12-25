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

Husky runs ESLint and Prettier on the staged files before each commit. The **Check** workflow (`.github/workflows/check.yml`) runs on each pull request and on `main`. Its jobs run in parallel: **lint** (ESLint and the Prettier check, with a cache of the files that passed), **test** (all tests, in 3 shards), **build** (the type check, the build, and the diff report), and **e2e** (the browser scenarios, in 2 shards). To change the number of shards, change the `shard` list, the job name, and the `--shard` value together. A pull request with a failed check must not merge. For the contribution rules, see [CONTRIBUTING.md](../CONTRIBUTING.md).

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

## Landing page

The project website, https://praveenc.github.io/local-llm-ui/, is a static page in `site/`. It is not part of the app.

- `site/index.html` has the page, with its CSS. `site/main.js` has its script. `site/404.html` shows for a missing page. `site/og.png` is the picture for link previews. `site/fonts/` has Inter and JetBrains Mono, with their licenses.
- The page loads files only from its own folder. Its Content-Security-Policy blocks all other hosts. Do not add a CDN link or a font from another site.
- Use relative URLs, for example `fonts/inter-latin-opsz-normal.woff2`. The site is under `/local-llm-ui/`, so a URL that starts with `/` points to the wrong folder.
- Write `__VERSION__` where the page shows the version. The build puts the version of `package.json` there.

To preview the page:

1. Run `node scripts/build-site.mjs`. It copies `site/` to `dist-site/` and puts in the version. It stops with an error if a `__VERSION__` stays.
2. Serve `dist-site/` under the path `/local-llm-ui/`, as GitHub Pages does. For example, make a folder with a link `local-llm-ui` to `dist-site`, run `python3 -m http.server 4510` in that folder, and open `http://localhost:4510/local-llm-ui/`.

The **Pages** workflow (`.github/workflows/pages.yml`) builds the site in the **build** job and publishes it in the **deploy** job. It runs on `main` when `site/`, `scripts/build-site.mjs`, `package.json`, or the workflow changes. To run it by hand, open **Actions → Pages → Run workflow**. In the repository settings, **Settings → Pages → Source** must be **GitHub Actions**.

If **deploy** fails with `No artifacts named "github-pages"`, open the run and click **Re-run failed jobs**. GitHub sometimes lists a new artifact a few seconds late ([actions/deploy-pages#451](https://github.com/actions/deploy-pages/issues/451)). Do not use **Re-run all jobs**: it uploads a second artifact to the same run, and **deploy** then fails because it finds two.
