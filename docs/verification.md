# Verification

This guide tells you how to show that a change works and does not add bloat. `make verify` is the last step of each feature, fix, and refactor. The **Check** workflow runs the same checks on each pull request.

[← Back to Development](development.md)

## What `make verify` does

| Step | Command | It answers | It fails on |
|---|---|---|---|
| 1. Static checks and unit tests | `make check`, `npm run format:check` | Does the code still pass? | A lint error, a format problem, a failed test |
| 2. Build | `make build` | Does the app still build? | A type error, a build error |
| 3. Browser scenarios | `make e2e` | Does the change work when the app runs? | A failed scenario, an uncaught error or a `console.error` in the page |
| 4. Diff report | `node scripts/verify-report.mjs` | Did the change make the product better, or only bigger? | New unused code |

The steps stop at the first failure. The whole run takes about 40 s.

## Browser scenarios (`e2e/`)

Playwright runs the real dev server and the real UI in Chromium.

- The server gets a new temporary `HOME`. The real `~/.local-llm-ui/` cannot change a result, and the first-run screen shows each time.
- The `setup` project goes through the first-run screen (`e2e/first-run.spec.ts`). The other scenarios start after it, with Ollama as the only provider.
- The `standalone` project (`e2e/standalone.spec.ts`) runs against the built server (`node dist-server/main.js --port 5198`), with its own temporary `HOME`. `make verify` builds before the scenarios. A plain `make e2e` builds only when `dist-server/main.js` is missing, so run `npm run build` after a server change.
- `e2e/fixtures.ts` fakes the model providers in the browser:
  - a fake Ollama with one model, `e2e-model:1b`;
  - a fake MCP check: each server is connected, and no server starts;
  - `fakeChat(events)`: the chat route answers with these SSE events (the format of `server/chat-stream.ts`);
  - a fake Splash with one model, `splash-e2e-model`, with the Low and High thinking efforts;
  - `fakeSplashChat(events)`: the Splash chat route answers with these SSE events.
- Each scenario fails when the page throws or logs `console.error`. Thus a runtime error that a unit test cannot see fails the run.
- The fakes stop at the browser. The server's chat proxies have their own HTTP tests in `server/__tests__/`.

Commands:

```bash
make e2e                                  # all scenarios, short output
npx playwright test e2e/chat.spec.ts      # one file
npx playwright test --headed              # see the browser
npx playwright show-trace test-results/<test>/trace.zip   # what happened in a failed run
```

The first time on a computer, install the browser: `npx playwright install chromium`.

### Add a scenario

A new feature that a user can see gets at least one scenario. A fix for a bug that a user can see gets one when a unit test cannot show the bug.

1. Import `test`, `expect`, and `sendMessage` from `./fixtures`.
2. Fake the provider answer with `fakeChat([...])`, or with `page.route()` for another route.
3. Do what the user does: find elements by role and accessible name (`getByRole('button', { name: 'Submit' })`), as the unit tests do.
4. Check what the user sees.
5. Make the scenario fail one time: remove the call that the feature adds, and run the scenario. It must fail. Put the call back.

## Diff report (`scripts/verify-report.mjs`)

The report compares the working tree (also changes that are not committed) with the merge base of `origin/main`. Set `VERIFY_BASE` for another base.

| Check | Result | Rule |
|---|---|---|
| New unused code (knip) | FAIL | knip finds an unused file, export, type, or dependency that the base does not have. Existing findings do not count. |
| Tests for product changes | WARN | Product code (`src/`, `server/`, `vite.config.ts`) changed, and no test changed. |
| Refactor does not grow the product | WARN | Only on a `refactor/` branch: the product code has more lines than before. |
| First-load bundle | WARN | The files that the page loads first grow by more than 2% or 20 KB (minified bytes). The report also gives the gzip size. The check does not use it, because gzip bytes change by about 1 KB when the minifier only renames variables. When the base does not build with the packages of this checkout (the branch removes a package that the base imports), the result is WARN with no comparison. |
| New dependencies | WARN | `package.json` has a package that the base does not have. |
| Lines changed | INFO | Lines added and removed in product code, tests, docs, and other files. |
| New `shortcut:` comments | INFO | Each new `shortcut:` comment, with its text. |

A FAIL stops the change. Remove the unused code, or use it. Do not export a function only for a test that could use the public function.

A WARN needs a reason in the pull request **Notes**. For example: "No test change: the change is a comment."

The knip settings are in `knip.json`. Add an entry there only for a file that runs without an import (a script, a test fixture that a test starts by its path).

## In a pull request

Put the report table in the **Tests** section of the pull request. The **build** job of the **Check** workflow also writes it to the job summary.
