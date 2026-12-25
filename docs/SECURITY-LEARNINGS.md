# Security Learnings

This document captures security findings, hardening patterns, and best practices discovered while building local-llm-ui — a React + Node.js application that proxies requests to multiple LLM providers and integrates with MCP (Model Context Protocol) servers.

**First audit date**: 2026-03-06  
**Framework**: OWASP Top 10 for LLMs (2025) + Node.js security + MCP-specific risks

---

## Table of Contents

- [Architecture Security Model](#architecture-security-model)
- [MCP Security (Critical Surface)](#mcp-security-critical-surface)
- [Server Proxy Hardening](#server-proxy-hardening)
- [Client-Side Security](#client-side-security)
- [Common Pitfalls](#common-pitfalls)
- [Shared Security Utilities](#shared-security-utilities)
- [OWASP LLM Top 10 Relevance](#owasp-llm-top-10-relevance)
- [Positive Practices](#positive-practices)
- [Deferred Items](#deferred-items)
- [Audit History](#audit-history)

---

## Architecture Security Model

### Trust Boundaries

```
Browser (untrusted)
  → HTTP request body (untrusted — user can modify via devtools)
    → Local server routes (server/*.ts, in the Vite server or `npm start`)
      → MCP stdio child process (semi-trusted — user-configured)
      → MCP HTTP/SSE remote server (untrusted — arbitrary URL)
      → LLM provider API (trusted — AWS, Anthropic, etc.)
    → Response to browser (must sanitize)
```

**Key principle**: Everything from the client request body is untrusted. MCP configs, model names, token limits, tool arguments — all must be validated server-side.

---

## MCP Security (Critical Surface)

MCP is the highest-risk integration because it involves spawning child processes and making outbound HTTP requests based on user-controlled configuration.

### SEC-01: Command Injection Prevention (CRITICAL)

**Risk**: User-controlled `command` and `args` in stdio MCP configs are passed to `Experimental_StdioMCPTransport`, which spawns a child process.

**Hardening applied** (`src/utils/mcpCommand.ts`, `server/mcp-command.ts`, `server/mcp-manager.ts: validateStdioSecurity()`):

1. **No command allowlist.** Since SEC-23, a command can be any program. Until then, only `node`, `npx`, `python`, `python3`, `uvx`, `uv`, `docker`, `deno`, `bun`, and `bunx` could start. See SEC-23 for why the list went.

2. **A shape rule for the command** — `classifyCommand(raw)` in `src/utils/mcpCommand.ts` (no DOM and no Node imports; the server and the form `validateMCPServerConfig` both use it). It trims the command once and never changes its case. The result is one of:
   - `name`: no `/` and no `\`, for example `npx` or `github-mcp-server`. The server looks it up on `PATH` (SEC-23).
   - `absolute`: starts with `/`.
   - `home`: starts with `~/` and has more after it. The server expands `~/` (SEC-23).
   - `invalid`, with a text: empty ("Command is required"), a control character ("Command contains characters that the app does not allow"), or any other shape: a `\`, a relative path (`./x`, `bin/x`), `~`, `~/`, or `~user/x` ("Use a program name or a full path that starts with / or ~/"). The form shows the last one as "Command is not valid. Use a program name or a full path that starts with / or ~/."

3. **Shell metacharacter validation on args** — blocks `; rm -rf /`. No shell runs, so these characters do nothing there; the rule stays as a second line of defense:
   ```typescript
   const SHELL_METACHAR_PATTERN = /[;&|`$(){}!<>]/;
   ```
   `findDisallowedArgument(args)` returns the number of the first bad argument. The error names the number, never the value, because an argument can hold a secret: "Argument 2 contains characters that the app does not allow".

4. **No shell.** The AI SDK transport spawns with `shell: false`, so the app passes each argument as typed.

**How to read it**: a stdio config passes `validateStdioSecurity` (shape and arguments) before the config hash and before any start. `createClient` then resolves the program (`resolveCommand`, SEC-23) and spawns the resolved path. To change what a command can be, change `classifyCommand` and its tests in `src/utils/__tests__/mcpCommand.test.ts`. The form and the server then agree.

### SEC-02: Environment Variable Leak Prevention (HIGH)

**Risk**: `{ ...process.env, ...userEnv }` leaks AWS credentials, API keys, and all server-side secrets to MCP child processes.

**Hardening applied**:
```typescript
const SAFE_ENV_KEYS = [
  'PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TERM',
  'SHELL', 'NODE_ENV', 'TMPDIR', 'XDG_RUNTIME_DIR',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
];
```

Only these env vars are inherited. User-supplied env vars from the MCP config are merged on top.

**Never do this**:
```typescript
// ❌ BAD — leaks AWS_SECRET_ACCESS_KEY, etc.
env: { ...process.env, ...config.env }

// ✅ GOOD — explicit allowlist
env: { ...getSafeEnv(), ...config.env }
```

### SEC-03: SSRF Protection for Remote MCP Servers (HIGH)

**Risk**: User-configured HTTP/SSE MCP server URLs can target internal services, cloud metadata endpoints, or localhost.

**Hardening applied** (`server/mcp-manager.ts: validateUrlSecurity()`):

| Blocked Target | Why |
|---------------|-----|
| `169.254.169.254` | AWS EC2/ECS metadata — credential theft |
| `169.254.170.2` | ECS task metadata endpoint |
| `metadata.google.internal` | GCP metadata |
| `localhost`, `*.localhost`, `127.x.x.x`, `0.x.x.x` | Local services. RFC 6761 makes every `*.localhost` name resolve to loopback. The URL parser makes `http://0/` and `http://2130706433/` into dotted form first |
| `10.x.x.x`, `172.16-31.x.x`, `192.168.x.x` | RFC 1918 private IPs |
| `100.64.x.x` to `100.127.x.x` | Carrier-grade NAT (RFC 6598). Cloud networks and VPNs use it for internal hosts |
| `169.254.x.x` | Link-local addresses |
| `[::/80]`, `[fc00::/7]`, `[fe80::/10]` | IPv6 loopback (`[::1]`), unspecified (`[::]`), IPv4-compatible (`[::127.0.0.1]`), IPv4-mapped (`[::ffff:127.0.0.1]`), unique local, and link-local addresses. The URL parser compresses the zeros, so every address in `::/80` starts with `[::` |
| Non-http/https schemes | `file://`, `ftp://`, etc. |
| HTTP redirects | AI SDK 7 MCP transports default to `redirect: 'error'`, so a validated URL cannot redirect to a blocked target. The SSE transport also refuses a message endpoint on another origin |

The check removes the trailing dots of the host first. DNS reads `localhost.` as `localhost`, so before this rule a trailing dot went past the check.

**Limit**: the check reads the host name only. It does not resolve the name, so a public name whose DNS answer is a private address (DNS rebinding) still connects. A fix needs a `fetch` with a DNS lookup that checks each address and pins it for the connection.

### SEC-23: Standalone MCP Server Programs

**Before**: SEC-01 allowed only 10 runner commands (`node`, `npx`, `python`, `python3`, `uv`, `uvx`, `docker`, `deno`, `bun`, `bunx`) and refused any `/`. Many MCP servers are one program that you start by its name or its path, for example `github-mcp-server`, so the app could not run them.

**Why the allowlist goes** (D15 (a), `docs/UIUX-IMPROVEMENTS.md` item 24): it did not stop other code. `npx -y <package>`, `uvx <package>`, and `docker run <image>` already run any code that the user names. And the user's environment variables go on top of the safe ones (`{ ...getSafeEnv(), ...config.env }`), so a `PATH` in a server's environment could make `npx` start a different program named `npx`. So the allowlist gave little protection and blocked real servers.

**What stays**:

- SEC-13: only the app's own pages can call the routes that start a server.
- The dev server listens on loopback only.
- No shell (SEC-01), and the shell-character check on arguments (SEC-01).
- The safe environment (SEC-02).
- The shape rule (SEC-01): a program name, or a full path that starts with `/` or `~/`. A relative path is refused, because it depends on the folder where the dev server started.

**How the server finds the program** (`server/mcp-command.ts: resolveCommand(command, env)`):

- The command is trimmed once. The trimmed text is the text that the app checks, hashes, resolves, and shows in errors. The app never lowercases it, and the lookup is case-sensitive. Before, the check lowercased the command and the spawn used the text as typed, so `NODE` passed the check as `node`.
- A name is looked up on the `PATH` of the child's own environment: the safe environment with the server's environment on top, so a `PATH` that the user sets wins. This is the `PATH` that the child gets. The lookup skips empty and relative entries, folders, and files that are not executable (`fs.stat` follows links, `isFile()`, then `fs.access(X_OK)`), and keeps searching. The first match wins.
- `~/` expands with `os.homedir()` of the dev server process, never with a `HOME` from the server's environment.
- No `realpath` and no `normalize`: a program such as a virtualenv `python` finds its environment from the path that it was started with.
- The manager spawns the absolute path that `resolveCommand` returns, with the same environment. So the file that was checked is the file that runs. Node's own `PATH` search (which tries relative entries) never runs. A test puts a decoy program in a relative `PATH` entry and checks that it does not run.
- Linux and macOS only. A `\` stays refused.

**Errors** (they show in the MCP popover and under **Check**):

- "Command not found: x" for a name with no match on `PATH`.
- "x is not a program" for a `/` or `~/` path that is missing, a folder, or not executable, and for a spawn that fails after the check (`EACCES`, `ENOEXEC`, and similar). `x` is the command as the user typed it. The error never shows the resolved host path or the expanded home folder.
- An argument error names the argument number, not the value (SEC-01).
- A remote URL error shows only the scheme or the host, never the query or the user info. A URL that does not parse gives "[MCP Security] The URL is not valid" (SEC-03).

**Accepted risk**: anyone who can open the app can start any program on the host, with the user's rights. That was already true through `npx` and `uvx`. Keep the dev server on `localhost`, and share it only through an authenticated tunnel (SEC-13).

### SEC-24: Importing MCP Servers from Other Tools

**Risk**: The import reads MCP config files in the user's home folder. These files hold secrets: API keys in `env` and `headers`, tokens in arguments, and passwords in URLs. A route that reads files and returns them is a route that can leak them, to another website, to a path that the browser chooses, or to a log.

**Rules** (`server/mcp-import.ts`, `server/mcp-import-proxy.ts`, `src/utils/mcpImport.ts`):

- **A fixed list of files.** Eight files, from `importFiles()`: `~/.kiro/settings/mcp.json`, `~/.pi/agent/mcp.json`, `~/.claude.json`, `~/.cursor/mcp.json`, Claude Desktop (`~/.config/Claude/claude_desktop_config.json` on Linux, `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS), `~/.gemini/settings.json`, `~/.config/devin/mcp_config.json`, and `~/.codeium/windsurf/mcp_config.json`. The home folder is `os.homedir()`, never `HOME` or a value from a request. The browser sends no path, no tool name, and no file name. A key names a tool of the list, and the server looks the file up in its own list.
- **POST only, behind the same-origin guard.** `POST /api/mcp/import/scan` and `POST /api/mcp/import/read`. Another method gets `405` with `Allow: POST`, and another `/api/mcp/*` path gets `404`. The guard (SEC-13) runs first, so a cross-site page gets `403` and a body that is not JSON gets `415`. A `GET` would also be a request that a page can send without a preflight, so no route is a `GET`. The route is in `createLocalApi` after the guard, and `/api/mcpx` falls through to the next handler. `server/__tests__/api-guard.test.ts` lists both routes.
- **Small bodies** (`readBodyWithLimit`, SEC-07). `scan`: 1 KB. `read`: 16 KB, with `{ keys }`, 1 to 100 keys, each a string of 1 to 300 characters. A body over the limit gets `413`, and a bad body or bad keys get `400`. A failure gets `500` with "The import failed". The text of an error has no path and no value, and the log lines have counts only.
- **At most 4 MB per file.** The server checks the size with `stat`, opens the file with `O_NONBLOCK` (a FIFO cannot hang the read), checks `fstat` again, and reads at most the size of the file and one byte more. A file that grew after the check is "too large" over 4 MB, and "could not read" under it, so the app never parses a cut file.
- **Symlinks to regular files only.** `stat` follows links. A link to a folder, a device, or a FIFO is "could not read".
- **Strict JSON.** `JSON.parse` of the whole file, with no repair. A file that does not parse, or that is not an object, is "could not read". Only the file's own top-level `mcpServers` is read, so the `projects` key of `~/.claude.json` (the servers of single projects) is ignored.
- **`Object.hasOwn` and safe names.** A name that is `__proto__`, `constructor`, or `prototype`, that is empty or not text, that is longer than 200 characters (so that a key fits in 300), or that has a control character is left out. The same check applies to the names in `env` and `headers`. Reading a field of an entry uses `Object.hasOwn`, so an inherited field is never read. An entry or a value of the wrong type is shown as "The app cannot read this entry".
- **`scan` never returns a value.** It returns, for each server: the name, the transport, the command, the arguments, the URL, the names of the environment variables and headers, a count of `${…}` values, and the reason that it cannot run. It never returns:
  - an environment value or a header value (names only);
  - the query, the fragment, or the user info of a URL. This also holds for any `scheme://` URL (`http`, `https`, `ws`, `wss`, or any other) inside an argument, also after `--flag=`. User info is cut up to the last `@`, so a password that has a raw `/`, `?`, or `#` goes too. An `@` in a path can then cut the host. That hides more than it must, and it never shows a secret;
  - the value after a flag whose name has `key`, `token`, `secret`, or `password` (`--api-key x`, `--api-key=x`, `-token x`), the value of `-e NAME=value` and `--env NAME=value` (the name stays), and the value of `--header "Name: value"` and `-H` (the name stays). A short flag of one letter, such as `-k`, is not masked, because `-t` and `-p` are common Docker flags. `-H` is also the daemon flag of Docker, so `-H tcp://h:2375` shows as `tcp: ••••`;
  - the home folder. The command and a path argument in the home folder are written as `~/…`, and the file is written as `~/…`. The scan has `homeHash`, a 16-character hash of the home folder, so that the browser can write the app's own paths in the same form, for the "Already added" check. It is an unsalted FNV-1a hash of a low-entropy text (`/home/<login>/`), so it is an encoding, not a secret: anyone who can open the app can already get the real command from `read`. When the home folder is `/`, the scan sends no `homeHash` and no path gets a `~/` form.
- **`read` returns values only for the selected keys.** `read` reads the files again and returns a server in the app's `MCPServerConfig` shape, with its values and `enabled: false`, only for a key that the browser sends. A key has the tool, a revision, and the name. The revision is the first 16 characters of the SHA-256 of the scan view, so it holds no secret. A server that is gone, that changed, or that cannot run is skipped with a reason ("This server changed in the file. Open the tab again to see it."). The revision covers what the scan shows, so a change of an environment value or of a masked argument does not change it, and `read` returns the new value.
- **Imported servers are off.** The app saves each one with `enabled: false`, a new id, and no field that it does not use, and it ignores `disabled: true` in the file. No imported server starts until the user turns it on, and then SEC-01, SEC-02, and SEC-03 apply as for a server that the user typed. The scan marks a server that cannot run by the same rules as the start: `classifyCommand` and `findDisallowedArgument` (SEC-01), `${…}` or `$VAR` in the command or an argument, and the SSRF rule `validateUrlSecurity` (SEC-03, exported from `server/mcp-manager.ts`, with no second copy).
- **Not now stores short hashes only.** The preferences field `mcpImportDismissed` holds the 16-character FNV-1a hash of the "same server" key of each row that was in the list. The hash input is the masked view. A sync hash is used because the rows are built while the component renders, and `crypto.subtle` is async. An unsalted hash can be tested against guessed text, so it protects only from a look at the preferences. A collision hides the line, not the list.
- **The `${…}` rules.** `${…}` or `$VAR` in the command or an argument: the server cannot run, so the row has no checkbox and shows the reason. The app does not expand them, because it starts a program with no shell. In an environment value, a URL, or a header value: the server can be imported, and the row says "N values use ${…}. The app passes them as text. Type the real values after the import."
- **Same server.** The "same server" key compares the command and the masked arguments, or the transport and the URL without query. So `--token A` and `--token B`, or `-e TOKEN=a` and `-e TOKEN=b`, count as one server, and two URLs that differ only in the query count as one server.

**What the browser keeps**: after the import, the values are in the preferences (`localStorage`), as for a server that the user types. See "API Keys in localStorage (Known Limitation)". The env value fields of the MCP form are password fields now, as the header value fields were.

**Accepted risk**: `read` returns the secrets of the files to the page of the app for the keys that it selects. Anyone who can open the app can call it, and learn the servers and their values from these eight files. Keep the dev server on `localhost` and share it only through an authenticated tunnel (SEC-13, SEC-23). A server that the user imports can start any program when the user turns it on (SEC-23).

### SEC-31: The Built-In FetchV2 Server

**Risk**: The app starts an MCP server that the user did not add. The server downloads and runs a Python package, and it opens web pages that the model selects. A page can contain text that tells the model to open an address with parts of the chat in it.

**Rules** (`src/utils/mcpServers.ts`: `BUILT_IN_FETCH`):

- **A fixed version.** The version is in the code, never `@latest`. A new FetchV2 release does not change the app. Test the new version before you change it.
- **The same checks.** The config goes through SEC-01, SEC-02, SEC-10, and SEC-11, as each other server does.
- **No private network.** FetchV2 refuses local, private, and link-local addresses, also after a redirect. Do not set `FETCHV2_ALLOW_PRIVATE_NETWORKS` in the config.
- **A switch.** **Let the model read web pages** turns the server off. The user guide gives the reasons to do this.

**Accepted risk**: a page can still make a model send chat text to a public address. The server is on by default. `uv` selects the versions of the packages that FetchV2 needs, so these are not fixed. FetchV2 checks an address before it connects, so a DNS rebinding server can get past the check.

### SEC-25: The Provider Choice File and the Provider Gate

**Risk**: A route that writes a file in the home folder can be called by another website, or can write a file that the user did not ask for. A provider that the user turned off must not get requests, also when a page or a stale tab sends them.

**Rules** (`server/provider-settings.ts`, `server/providers-proxy.ts`, `src/utils/providerSelection.ts`):

- **One fixed file.** `~/.local-llm-ui/providers.json`, from `os.homedir()`. The browser sends no path. The folder is 0700 and the file is 0600 (`ensurePrivateDir`, as for SEC-21). A write goes to a temp file in the same folder, then a `rename`, one write at a time.
- **No keys.** The file has `{ "version": 1, "enabled": [...] }` and nothing else. The API keys stay in the browser preferences.
- **Strict request, loose file.** `POST /api/providers` takes JSON of at most 1 KB with `{ enabled }`. Every entry must be a known provider id, and at least one must be there. Else the answer is `400`. The file reader drops unknown ids. A file that is not a regular file, belongs to another user, is larger than 1 KB, does not parse, has another version, or has no known id counts as "not set up".
- **Same-origin guard.** It runs after the guard (SEC-13) in `createLocalApi`. A cross-site page gets `403`, and a body that is not JSON gets `415`. `GET /api/providers` only reads. Another method gets `405` with `Allow: GET, POST`.
- **The gate.** The same middleware runs before every provider proxy and before the plain proxies. It maps each route prefix to one provider (`routeProvider`) and answers `403` for a provider that is off. `/api/aisdk` serves three providers, so the gate reads the `provider` query parameter, and the Groq and Cerebras chat route refuses a body that names another provider than the query. `/api/bedrock-aisdk/mcp-status` serves the MCP check of the whole app, so the gate lets it through. While the file is not set up, every provider is on.
- **Logs.** The log names a reason and a provider id or a count. It never shows a path or the file content.

**Accepted risk**: the server keeps the last read in memory. A change to the file by hand while the dev server runs applies only after a restart.

### SEC-26: The Answers to the `ask_user` Tool

**Risk**: The model sends text that the app shows to the user, and a route takes text from the browser that goes back to the model. A route that answers a question can be called by another website, can answer a question twice, or can hold a request open for ever.

**Rules** (`server/ask-user.ts`, `src/utils/askUser.ts`):

- **A POST with JSON, small.** `POST /api/ask-user/answer` takes `{ requestId, answers }`. It goes through the guard (SEC-13): a cross-site page gets `403`, and a body that is not JSON gets `415`. The body is at most 8 KB (`readBodyWithLimit`), else `413`. Another method gets `405`. The route only answers an open question. It makes no outside call and writes no file.
- **The server's id.** Each question set gets a `randomUUID` when the tool runs. The route accepts only a lower-case UUID, never the model's tool call id.
- **Only the listed choices.** The registry keeps the questions. It accepts only option labels that the question lists, one answer for each question, and exactly one choice for a single-choice question. Else `400`. The "Other" text is at most 1,000 characters and is trimmed.
- **One answer.** The first valid answer ends the question. A second answer, or an answer to an ended question, gets `404`.
- **Every question ends.** The answer, the time limit (2 to 30 minutes, default 10), and the abort signal of the chat request (Stop, a closed page) end it. The map holds no question after its tool call ends. At the time limit the model gets "no answer", so a reply never hangs.
- **Checked model input.** The tool input is checked on the server before the question goes to the browser: 1 to 4 questions, 2 to 4 options, different labels, and length caps (header 40, question 500, label 100, description 300 characters). A bad input is a tool error for the model. The browser checks the `askUser` event again with the same parser, and shows all text as text, never as HTML.
- **Logs.** One line for each answer, with the result only (`answered`, `unknown`, `invalid`). Never the answers, the questions, or the request id.

**Accepted risk**: any page of the app can answer any open question, because the app has no user accounts (as SEC-17). The id is random, and another site cannot call the route (SEC-13). An answer can only pick a listed choice or add text that the user could also type in the chat.

### SEC-10: Connection Timeout and Process Cleanup (LOW)

**Risk**: An MCP server that does not answer blocks a chat request. A server process that the app does not close keeps running, with the user's rights, after nothing uses it.

**Hardening** (`server/mcp-manager.ts`):

- The AI SDK's `initializationOptions.timeout` limits the start to 15 s. On a timeout or any other failed start, the SDK closes the transport, which ends the child process. (Before Plan 3, a `Promise.race` timer rejected the start and left the child running.)
- The tool listing has the same 15 s limit (`listTools` with `options.timeout`). A timeout there closes the client. The listing sends no request after the limit, and it fails after 100 pages, so a server that always sends a next cursor cannot loop.
- When Ctrl+C or a closed terminal ends the dev server, `onProcessEnd` (`server/acp/process-end.ts`) sends SIGTERM to each stdio child that still runs. SIGTERM, not SIGKILL, so that a wrapper such as `npx` passes it on.
- A child that ignores SIGTERM gets SIGKILL after 2 s.
- One start for each server id and config. A second request waits for the same start, so two requests cannot start two processes.
- When a stdio process stops, its client leaves the cache. The next check or chat starts it again. The app never restarts a server by itself.
- A status check closes the client of a disabled server after it lists its tools (the **Check** button can check a disabled server). With `closeOthers: true` (the MCP popover sends it with the full list of servers), the check also closes the servers that are no longer in the list. Leases stop a cleanup from closing a client that another request uses.
- The browser starts no server while the user types: it checks on page load, when Preferences closes, when the MCP popover opens, and with **Check**. It sends only servers that pass `validateMCPServerConfig`.

**Limit**: the SDK spawns with no process group, so the app can signal only its direct child. `npx` (`npm exec`) passes SIGTERM on to the server, so no process stays. A wrapper that does not pass it on leaves the server running. A test records both cases.

**Error output in the UI**: the app keeps the last 4 KB of each child's stderr and puts its last 6 lines (at most 400 characters) in the error that the status route returns. The terminal still gets each line, with `[MCP <name>]` in front (control characters removed). Only the app's own pages can read the route (SEC-13). A server that writes a secret to stderr shows it in the popover, as it already did in the terminal.

### SEC-11: Runtime Config Validation (LOW)

**Risk**: TypeScript types only enforce at compile time. Malformed JSON from the request body passes through unchecked.

**Hardening**: `validateConfigStructure()` + `validateMCPConfig()` run before client creation:
- Checks `id`, `name`, `transport` are strings
- Validates transport-specific fields: `command`/`args` for stdio, `url` for http/sse
- `env` and `headers`, when present, must be objects of text values. An array or a number value is refused.
- Then runs SEC-01/02/03 security checks per transport type
- The error names only the server and its id: `Invalid MCP config for server "<name>" (<id>)`. Before Plan 3, it put the first 200 characters of the config in the error, with environment values and headers, and the status route returned it.

---

## Server Proxy Hardening

### SEC-05: CORS Restriction

**Before**: `Access-Control-Allow-Origin: *` on all proxies — any website could make requests.

**After** (2026-03, `server/security.ts: setCORSHeaders()`): only the dev server origins (`localhost` and `127.0.0.1`, ports 5173 and 5174) got the CORS header. Same-origin requests (no `Origin` header) always worked.

**Replaced by SEC-13** (2026-11): the guard rejects every cross-site request and every cross-site preflight to `/api` before a proxy runs. So the CORS header never got to a browser that needed it. `setCORSHeaders`, `ALLOWED_ORIGINS`, and the `OPTIONS` branches of five proxies are gone (#255). A same-origin `OPTIONS` request now goes to the route like any other method. Do not add CORS headers to a route: the app calls only its own origin.

### SEC-07: Request Body Size Limits

**Before**: All proxies used unbounded `body += chunk` — multi-GB body = OOM.

**After** (`server/security.ts: readBodyWithLimit()`, `limitStreamedBody()`):
- Every route that reads a body or forwards one has a limit. Default limit: **10MB**.
- The limit counts **bytes**, not characters (`Buffer.byteLength`). The body is decoded once at the end, so a character that is split across two chunks stays whole.
- Returns `null` and sends `413` JSON (`{"error":"Request body too large"}`) if exceeded. A declared `Content-Length` over the limit gets the `413` before any byte is read.
- The chat proxies read the body through `readChatRequest()` (SEC-22), which uses the same limit.
- Small routes have their own smaller limit, for example 1 KB for `POST /api/kiro/logout`, and 1 KB or 4 KB for the other Kiro routes. Before, logout did not read its body at all (`req.resume()`).
- The plain proxies `/api/ollama` and `/api/lmstudio` (`server/plain-proxy.ts`) pipe the body to the upstream and never read it into memory. `limitStreamedBody(req, res, PLAIN_PROXY_BODY_LIMIT)` runs before the body is piped, with **16 KB**: a declared `Content-Length` over the limit gets 413 before any byte goes upstream; a chunked body is counted, and at the limit the client gets 413 and the request is destroyed with `ECONNRESET`, so the proxy also destroys its upstream request. The upstream can get at most one socket read (up to 64 KB) past the limit. The app sends these proxies only `GET` requests with no body.

```typescript
const body = await readBodyWithLimit(req, res);
if (body === null) return; // 413 already sent
```

### SEC-09: maxOutputTokens Cap

**Before**: Client-supplied `max_tokens` passed through uncapped — could set 1,000,000.

**After** (`server/security.ts: capMaxTokens()`):
- Default: **2,048** tokens
- Cap: **32,768** tokens
- Applied in `chat-stream.ts` (the shared stream of the AI SDK chat proxies), `bedrock-aisdk-proxy.ts`, and `mantle-proxy.ts`

```typescript
maxOutputTokens: capMaxTokens(request.max_tokens), // Math.min(val ?? 2048, 32768)
```

### SEC-13: Same-Origin Guard

**Before**: SEC-05 only stopped another site from *reading* a response. The request itself still ran. A page on any site could send a form post, or a `fetch` with `mode: 'no-cors'` and a `text/plain` body, to `http://localhost:5173/api/...`. These are "simple" requests, so the browser sends them without a preflight. The proxies parsed the body as JSON whatever its `Content-Type` was. So the page could:

- start a chat that used the host's AWS credentials or API keys;
- send `mcpServers` to `/api/bedrock-aisdk/mcp-status` or a chat route, and so start an MCP server command on the host, for example `npx -y <package>` (since SEC-23, any program);
- send requests to Ollama and LM Studio through `/api/ollama` and `/api/lmstudio`.

**After** (`server/security.ts: checkApiRequest()`, `createApiGuard()`): one middleware checks every HTTP request to `/api` before any route. It is the first step of `createLocalApi()` (`server/app.ts`), the one handler of all `/api` routes:

1. When the request has `Sec-Fetch-Site`, the value must be `same-origin` or `none` (a typed URL). Browsers set this header, and a page cannot change it. `same-site` is rejected too, so another app on a different `localhost` port cannot call the API.
2. When the request has no `Sec-Fetch-Site` but has `Origin` (older browsers, or a plain-HTTP address that is not `localhost`), the Origin host must equal `Host`. For an `https` Origin, `X-Forwarded-Host` can match too. The tunnel sends `Host: localhost:5173` and its public `https` host in `X-Forwarded-Host`, and it replaces any `X-Forwarded-Host` that the client sends.
3. `POST`, `PUT`, `PATCH`, and `DELETE` must have `Content-Type: application/json`. A cross-site page cannot send JSON without a preflight, and the preflight fails rule 1 or 2.

A request that fails rule 1 or 2 gets `403 {"error":"Cross-site request blocked"}`. A request that fails rule 3 gets `415`. The server logs one line for each rejected request. Requests with neither header (curl, scripts) are not from a browser and pass rules 1 and 2.

The guard reads the path in two forms: the raw `req.url`, as most proxies match it, and the path after `new URL()`, as the OpenRouter proxy reads it (`/./api/x`, `/a/../api/x`, and `http://host/api/x` all become `/api/x`). Upper case counts too.

```typescript
// server/app.ts: createLocalApi()
const handlers = [createApiGuard(), createProvidersProxy(), /* every route, then the plain proxies */];

// vite.config.ts: the local-api plugin mounts api.handle in the dev and preview servers
plugins: [{ name: 'local-api', enforce: 'pre', /* ... */ }, tailwindcss(), react()],
server: { cors: false, /* ... */ },
preview: { cors: false, /* ... */ },
```

The standalone server (`server/main.ts`) mounts the same `api.handle` after the Host check (SEC-27). So the guard runs first in every server by construction.

**Order matters**:

- Register every new `/api` route in `server/app.ts`, after the provider gate. Do not add a Vite plugin or a `server.proxy` entry that serves `/api`: the standalone server does not have it, and it can run before the guard.
- Vite adds the middlewares of `configureServer` and `configurePreviewServer` in plugin order, sorted by `enforce`. The `local-api` plugin uses `enforce: 'pre'`, and it is the only plugin with `enforce: 'pre'`.
- Vite's own CORS middleware runs before every plugin. It answers preflights from any `localhost` port with `Access-Control-Allow-Origin`. In a browser without `Sec-Fetch-Site`, a page on another port could then add a forged `X-Forwarded-Host`. `server.cors` and `preview.cors` are `false`, so preflights reach the guard and get 403. The app calls only its own origin, so it does not need Vite's CORS.

`server/__tests__/api-guard.test.ts` starts real Vite servers in a child process: a test config with `server.proxy` and `preview.proxy`, and the app's own `vite.config.ts`. It checks that a cross-site post never reaches a proxy, that the `local-api` plugin runs first, and that a preflight from another `localhost` port fails. `server/__tests__/app.test.ts` and `server/__tests__/main.test.ts` check the same order in `createLocalApi` and in the standalone server.

**Rules for new routes**:

- A `GET` under `/api` must not change state. Older browsers send a cross-site `GET` (for example from `<img>`) without `Origin` or `Sec-Fetch-Site`, so rules 1 and 2 cannot stop it.
- A WebSocket upgrade does not go through the middleware, so the guard does not see it. A route that accepts upgrades must check `Origin` itself.

**What the guard does not do**: it does not authenticate. Anyone who can open the app in a browser can use it. Keep the dev server on `localhost`, and share it only through an authenticated tunnel.

### SEC-14: Running Kiro CLI

`server/kiro/` runs `kiro-cli` on the host (`run.ts`, `status.ts`, `login.ts`, `binary.ts`). The generic ACP code in `server/acp/` starts no program by itself: the Kiro harness (`server/kiro/harness.ts`) gives it the command. The rules:

- **No shell.** `execFile` with fixed arguments (`--version`, `whoami -f json`). No value from a request goes into the arguments.
- **Known binary.** `LOCAL_LLM_UI_KIRO_CLI`, else `~/.local/bin/kiro-cli`, else `PATH`. The file must be a regular, executable file. A bad `LOCAL_LLM_UI_KIRO_CLI` is an error, not a silent fallback to another binary. The error text has no path, because the status and sign-in routes send it to the browser.
- **Time limits.** 5 s for `--version` and 15 s for `whoami`, then `SIGKILL`. This kills only the direct child. The two short commands end by themselves. The long-running `kiro-cli acp` process for chat must run in its own process group, and a stop must end the whole group.
- **Environment.** The child gets the environment of the dev server, as in a terminal. Kiro CLI needs `HOME`, `PATH`, and `KIRO_API_KEY` when set.
- **Account data.** `GET /api/kiro/status` returns the account email. Only the app's own pages can read it (SEC-13). The server does not log it.
- **Sign-in arguments.** `POST /api/kiro/login` builds the arguments of `kiro-cli login --use-device-flow` only from a validated method: the start URL must be `https` on `*.awsapps.com`, `*.awsapps.cn`, or `*.app.aws`, with no user name, password, port, white space, control characters, or format characters (such as a right-to-left override), and the Region must match the Region pattern. Kiro CLI gets the normalized URL (`new URL(value).href`), the value that the app checked. The same checks run in the browser and on the server (`src/utils/kiroLogin.ts`).
- **Sign-in page.** The server sends the sign-in URL to the browser only when it is `https` on `*.awsapps.com` or `*.awsapps.cn`, on the host of the given start URL, or on `device.sso.<Region>.amazonaws.com` for the given Region. Any other URL stops the sign-in. The browser checks the URL again before it opens the tab, and it cuts `window.opener`. The code and the URL are never logged.
- **Sign-in process.** The login runs as its own process group, because `~/.local/bin/kiro-cli` can be a wrapper. Cancel, a closed browser tab (the response closes), a 10-minute time limit, and the end of the dev server stop the whole group. The end of the dev server includes Ctrl+C and a closed terminal: Node does not run its `exit` listeners for `SIGINT` and `SIGHUP`, so `server/acp/process-end.ts` adds listeners for them that kill the groups and then send the signal again. The group also gets `SIGKILL` after `kiro-cli login` ends, so that no process of a wrapper stays. Only one sign-in or sign-out runs at a time, and **Cancel** names the run (`runId`) that it stops.
- **Idle connections.** The sign-in stream sends a comment line (`: ping`) every 15 s, so a tunnel or a proxy does not close the connection while you approve the sign-in. A closed connection cancels the sign-in.
- **Read only.** The status route is a `GET` and must not change state (SEC-13). Sign-in and sign-out are `POST` with JSON.

### SEC-15: The Kiro Agent Process

`server/acp/agent.ts` runs one long-lived `kiro-cli acp` for all Kiro chats, with the Kiro harness in `server/kiro/harness.ts`. Kiro is a coding agent: its tools can read and change files and run shell commands in the session folder. The rules:

- **Tools ask, as in the terminal.** The app does not change `autopilot`. A new or loaded session keeps Kiro's default: Autopilot is on, a read of a file in the folder runs without a question, and shell commands and file writes ask. With kiro-cli 3.8.0, a read of a file outside the folder asked. MCP tool calls and skill loads also ask: kiro-cli 3.8.0 asked for them with Autopilot on (SEC-17). Each question goes to the browser, and the user answers it (SEC-17). The app does not answer for the user. It picks an option by `kind` only in the cases that it ends itself: a cancelled reply answers `cancelled` at once, and a question with no answer for 10 minutes gets `reject_once`. With no prompt handler, the generic agent denies the question.
- **No lock on the agent or Autopilot (D17).** Until K6, `server/kiro/autopilot.ts` kept Autopilot off and the default agent. K6 removes it, because the user's direction is that kiro-cli owns permissions (D15). This is safe enough because: (1) Kiro still asks before a shell command or a file write, and the user answers; (2) the chat body sets only `model`, `effortLevel`, `thinking`, and the session options that Kiro lists, to listed values only (SEC-16, SEC-20); (3) a request from another site cannot reach the routes (SEC-13). The risk that stays: a default agent with its own allow rules, or an **Always allow** rule, runs a tool with no question. This is the same as `kiro-cli` in a terminal. The generic `SessionGuard` hook in `server/acp/agent.ts` stays for a harness that needs a lock, and no harness sets it.
- **Nothing else from the agent.** Every other request from Kiro to the app gets JSON-RPC error `-32601` at once, so the app gives Kiro no file system or terminal access of its own (`clientCapabilities` `fs` and `terminal` are `false`).
- **Own folder.** New sessions run in `~/.local-llm-ui/kiro` (mode `0700`), not in the app's repository. The user can choose a different folder with a server setting (SEC-21).
- **No shell.** `spawn` with fixed arguments: `acp --agent-engine v3 --auth-method cli`.
- **Stop the whole tree.** The engine runs in process groups of its own. The app records these groups while the process runs (after start, each session open, and each reply start), and a stop also reads them with `ps` before it closes stdin. Then it sends `SIGTERM` and `SIGKILL` to each group, never to the app's own group or groups 0 and 1. After a crash, the app stops the recorded groups, because `ps` cannot find the children of a dead process. The same runs when the app exits, also on Ctrl+C and a closed terminal (`server/acp/process-end.ts`). The process also stops after 10 idle minutes. Accepted risk: between the record and the signal, a group number can belong to a new group of the same user. The time is short, and the number must belong to a new group leader.
- **Environment.** `kiro-cli acp` gets the environment of the dev server, as in a terminal, so that Kiro finds its credentials, `PATH`, and the user's MCP servers. Kiro's shell tools see the same variables, also API keys that you exported in the shell that runs `npm run dev`. Shell commands ask before they run, but a command that an **Always allow** rule covers runs with no question (see above).
- **Limits.** One JSON-RPC line may be at most 64 MB. `initialize` and `session/new` time out after 30 s, `session/load` after 120 s, and a reply that ignores `session/cancel` for 30 s stops the process.
- **Logs.** Only lifecycle lines (started, stopped, exited). No prompt text, tool input, or account data.

### SEC-16: The Kiro Chat Route

`POST /api/kiro/chat` (`server/kiro/chat.ts`, with `chat-options.ts` and `approvals.ts`) and `POST /api/kiro/models` (`server/kiro/models.ts`). The rules:

- **No folder from the browser.** A new session runs in `~/.local-llm-ui/kiro`, or in the folder that the user set in the server setting of SEC-21. The chat request has no folder field. An existing session runs in the folder of its own `session.json` (`server/kiro/session-files.ts`): the session id must match `sess_<uuid>`, the bucket folder must be 16 hex characters, the `id` in the file must match, and the SHA-256 of the folder must give the bucket name. So the request cannot name a folder or reach a path outside `~/.kiro/sessions`.
- **Only listed options, to listed values.** `server/kiro/chat-options.ts` sets only `model`, `effortLevel`, `thinking`, and the session options that Kiro lists (the agent and options such as Autopilot, see SEC-20). Each value must be one that the session lists. No other id reaches `set_config_option`.
- **Tools.** `server/kiro/approvals.ts` turns each permission question into an SSE event, and the user answers it (SEC-17). The route sends `: ping` every 15 s while a question is open, so a tunnel does not close the stream.
- **Sizes.** The body is at most 10 MB, the message at most 200,000 characters, the history at most 2,000 messages, and the context block that the server puts before the message at most 400,000 characters (older messages are left out, and a long message is cut).
- **Changes state, so a POST.** A model-list load can start Kiro CLI and make and delete a session, so the route is a `POST` with JSON, not a `GET` (SEC-13).
- **Kiro's time, read on the server (K11d).** For a known session, the route reads Kiro's `updatedAt` with a `session/list` filtered by the session's folder, after the load and after the prompt, each read capped at 1 s and ended at once by **Stop**. The folder is the one from the session's own `session.json` (above), or from `session/new` for a new session, never from the browser. The browser gets only the ISO times in `sessionUpdatedBefore` and `sessionUpdatedAt`. The `session` event is `{ id, created }`, so no folder or path reaches the browser. A failed or slow read leaves the event out and never fails the reply. The log has the error class only.
- **Errors.** The browser gets plain text. Unknown errors say "Kiro failed. See the terminal that runs npm run dev.", and the detail goes to the terminal. No folder path goes to the browser.
- **Logs.** One line per reply: the stop reason and the time. No message text, history, tool input or output, or title.

### SEC-17: Kiro Tool Approvals

Kiro asks before it runs a shell command or writes a file. The question goes through `server/acp/permission-registry.ts` (generic) and `server/kiro/approvals.ts` and `server/kiro/permission-route.ts` (Kiro). The rules:

- **A POST with JSON, small.** `POST /api/kiro/permission` takes `{ requestId, optionId }`. It goes through the guard (SEC-13). The body is at most 1 KB (`readBodyWithLimit`), and a larger body gets 413. Any other method gets 405. The route only answers a question that is open. It never starts Kiro CLI, and it changes no state when nothing is open.
- **The server's id, not Kiro's.** Each question gets a random UUID (`randomUUID`) when it arrives. The browser never sees Kiro's JSON-RPC id, so a request cannot target a Kiro id. The route accepts only a lower-case UUID. A bad body gets 400.
- **Only Kiro's options.** The registry keeps the options of the question. It accepts an `optionId` that the question lists and gives 400 for any other. The answer is the option id of Kiro's own list, and the app never builds one.
- **One answer.** The first valid answer wins, and the registry forgets the question. A second answer, or an answer to a question that has ended, gets 404. Two clicks cannot answer one question twice.
- **Every question ends.** **Stop**, a closed stream, a closed page, and a crash abort the question, and the answer to Kiro is `cancelled` (Kiro counts one Deny, and ignores a late answer). The 10-minute limit answers `reject_once`. Each question that the browser saw gets a `permissionResult`, and the browser ends every question that is still open when the stream ends. The registry holds no question after the prompt ends.
- **Plain text.** The command, title, and path in a question are cut to 2,000 characters on the server and in the browser parser. The browser shows them as text, never as HTML.
- **The whole command before an answer (K11a).** The question shows the command as Kiro sent it, up to 2,000 characters, with its line breaks, in a box that scrolls. It is never cut at a shorter length. When Kiro sent a longer command, the browser parser marks it (`commandCut`), and the question says that only the start shows. So the user never allows a command whose end is hidden without being told. The one-line `aria-label` is cut at 80 characters, but the visible command is not.
- **Logs.** One line for each answer. The line gives the result (`answered`, `unknown`, `invalid-option`). For an accepted answer, it also gives the option kind and the tool name, for example `[kiro] permission answer: answered (allow_always, run_command)`. The kind is `allow_once`, `allow_always`, `reject_once`, or `reject_always`, else `other`. The tool name is Kiro's tool id of the question (`_meta.kiro.toolId`, for example `run_command`, `disclose_context`, or `mcp_<server>_<tool>`), else the prefix of the tool call id, else `tool`. A tool name must have only letters, digits, `_`, and `-`, and at most 64 characters. The reason: the kind comes from a fixed list and the name passes a strict pattern, so neither can add a line break or user data to the log. The line has no request id, tool call id, option id, command, path, title, consent resource, or tool input (#244).
- **Idle stream.** A question can wait 10 minutes. The chat route sends `: ping` every 15 s while a question is open.
- **What still asks.** Shell commands and file writes ask, with Kiro's default agent and Autopilot on. MCP tool calls and skill loads also ask: with kiro-cli 3.8.0 and the default agent, they asked with Autopilot off and also with Autopilot on (probe of 2026-12-01). A file write also asks "Review changes" when Autopilot is off. The app has no rule of its own: Kiro keeps **Always allow** and **Always deny**, and Kiro decides which calls a rule covers. With kiro-cli 3.8.0, **Always allow** for one shell command did not cover a different command (`echo probe-beta` asked after **Always allow** for `echo probe-alpha`). **Always allow** for an MCP tool covered the same tool with other arguments in the same session. Each question offers the scopes session, workspace, and user, and does not say which one **Always allow** uses.
- **What does not ask.** Reads of a file in the folder, the tools that the default agent allows, and a call that an **Always allow** rule covers. With kiro-cli 3.8.0, a read of a file in the folder did not ask with Autopilot off (a read of a file outside the folder asked), and a Tool Load call (the load of an MCP tool before its first call in a session) did not ask with Autopilot on or off. This is Kiro's choice and is the same in a terminal (SEC-15).
- **Accepted risk.** Any page of the app can answer any open question, because the app has no user accounts. The id is random, and another site cannot call the route (SEC-13). Share the app only through an authenticated tunnel, as SEC-13 says. Someone who can open the app can also tell Kiro to run a command, so the answer route adds no new access.

### SEC-18: The Kiro Sessions Routes

`POST /api/kiro/sessions` and `POST /api/kiro/sessions/open` (`server/kiro/sessions.ts`, with `replay.ts`, `lease.ts`, and the generic `listSessions`, `replaySession`, and `closeSession` in `server/acp/agent.ts`). The parsers and limits that the browser and the server share are in `src/utils/kiroSessions.ts`. The rules:

- **Two routes, both `POST` with JSON.** A call can start Kiro CLI, so a `GET` answers 405 (SEC-13). The body is at most 1 KB. The guard of SEC-13 runs first, so a cross-site `POST` gets 403 and a body that is not JSON gets 415.
- **Folder name only.** The server reads `cwd` from `session/list` and sends the browser only the last part of it (`folder`). The browser never sends a folder. The open route loads the session in the `cwd` that Kiro lists for the id.
- **Ids from Kiro's list.** The id must match `sess_<uuid>` (400 otherwise) and must be in Kiro's own list (404 otherwise). So a request cannot name a session that Kiro does not list, and cannot reach a path.
- **Only the fields that the app needs.** The server keeps the id, the folder, the title, the last change, and the status of each session, and drops every other field when it parses the list. `_meta.kiro.customAgents` (13 MB of 14 MB) and the other `_meta` fields never reach the cache or the browser. The list has at most 2,000 sessions, newest first. One `session/list` runs at a time, and the parsed list is kept 60 s.
- **The replay is read only.** `session/load` with replay does not change the session files (checked with SHA-256 on the largest session). The replayed session is not added to the live sessions, so the app sends it no prompt, and it uses no tool. The server collects the updates as they come and keeps only compact turns. The load has the 120 s time limit of SEC-15. A replay for a session that answers a prompt now gets 409.
- **Response limits.** Tool output is cut to 8,000 characters, each string of tool arguments to 2,000, one message to 400,000, and the thinking of one reply to 100,000. The response has at most 16 MB of JSON. The server adds turns from the newest back, and says how many older turns it left out. The server leaves out images and counts them. Kiro's text is stored as text and shown through the same Markdown rendering as other replies.
- **Close after the reply, not after an error.** The chat route sends `session/close` after a prompt that ended, so the terminal can resume the session. It does not close after a failed prompt, because another program can hold the lease, and a close must not touch it. A replay closes only the session that it loaded. With kiro-cli 3.6.1, a close by a program that does not hold the lease did not remove the lease of the program that holds it.
- **No lock in the app.** When another program holds the session, the chat shows Kiro's own text (cut to 300 characters, in single spaces). The text names the other program and its process number, and no path.
- **Errors and logs.** The browser gets plain words in `{ error }`: "Kiro has no session with this id.", "Kiro is answering in this session. Try again when the reply ends.", and "Kiro could not open this session. See the terminal that runs npm run dev." The terminal gets the counts and the times: the sessions kept and all sessions, and for an import the turns, the messages, the bytes, and the time. No title, folder, message text, tool input or output, or session id is logged.
- **The exact check (K11d).** `POST /api/kiro/sessions/open` takes an optional `ifUpdatedAfter`. The parser accepts only an ISO time with a zone (`Z` or `±hh:mm`) of at most 40 characters that `Date.parse` reads, and gives 400 otherwise. The value is only compared with Kiro's time; it never names a file or a session. With it, the server finds the session's folder in its `session.json` (the checks of SEC-16), and reads Kiro's time with a `session/list` of that folder, capped at 1 s. The id must be in Kiro's list: in the folder list or, when that read fails, is slow, or lacks the id, in the full list. Otherwise the answer is 404 and nothing is loaded, because a `session/load` of an id that Kiro does not list would make a new session. The same instant gives `{ unchanged: true, updatedAt }` with no load. A reply that runs in the session, or a folder list that shows the session as not idle, gives 409 with no load. A failed read never gives `unchanged`. No answer has a `cwd` or a path.
- **Browser storage.** An import writes the conversation and its messages in one storage operation, which the local server runs in one SQLite transaction, and checks again that the session is not imported. **Delete** removes the conversation from the app only (D13): Kiro's files are not touched.

### SEC-19: The Kiro Account Credits Route

`POST /api/kiro/usage` (`server/kiro/usage.ts`) returns the plan and the credits of the signed-in Kiro account. The rules:

- **Account data goes only to the app's pages.** The route is behind the same-origin guard (SEC-13). A cross-site request gets 403.
- **Not logged.** The server never logs the plan, the credits, or the email. A failed call logs one line with the error class only.
- **A POST, because it can start Kiro CLI.** The call needs a running `kiro-cli acp`. The route accepts only `POST` with JSON and a body of at most 1 KB. Other methods get 405 and do not start Kiro CLI (SEC-13).
- **No start when signed out.** The server reads the cached status first. When Kiro is signed out or missing, it returns `{ "usage": null }` and does not start Kiro CLI.
- **Known fields only.** The parser in `src/utils/kiroUsage.ts` keeps only the fields that it knows, with the right types. It gives `null` for any other shape.
- **Errors.** Any failure gives `{ "usage": null }`. The browser gets no error text and no path.
- **Cache.** The server keeps the result 5 minutes and runs one call at a time. The app does not keep it in storage.
- **One account per call.** Each call keeps the account key that was current when it started. Its result goes into the cache only under that key, and only when that account is still the current one when the call ends. A read under a different account does not share the running call. So the credits of one account never show for another account.

### SEC-20: Kiro Session Options

The `sessionOptions` field of `POST /api/kiro/chat` sets the agent and the other options of a Kiro session. The code is in `server/kiro/chat-options.ts` and the generic `server/acp/session-options.ts`. The parser and the snapshot helpers that the browser and the server share are in `src/utils/sessionOptions.ts`. The rules:

- **What the body may set.** `model`, `effortLevel`, `thinking`, and the session options that Kiro lists. For each option, the value must be one that the option lists. A request cannot set an option that the session does not list, and it cannot set an option that an app control owns (the model and the Thinking level) through `sessionOptions`.
- **A small, strict field.** `parseSessionOptionsRequest` keeps at most 20 entries. The id and the value are strings of 1 to 200 characters with no control characters, and `__proto__`, `constructor`, and `prototype` are not accepted as ids. The parser drops any other entry and gives no error.
- **Listed values only, checked before the send.** Kiro takes an unlisted value without an error and changes the session (K9 probe): an unlisted Autopilot value turned Autopilot off, and an unlisted agent reset the session to the default agent. So `checkOptionChange` compares each value with the current list of the session just before it sends the value, and the agent goes first, because it can change the list. A value that the option does not list fails the reply with a plain text, and nothing goes to Kiro. An unknown id or an owned id is dropped, and the log shows only the count.
- **Read back.** After each change, the agent reads the value from Kiro. If Kiro did not take it, the reply fails with "Kiro did not change Autopilot. Try again.", with Kiro's name of the option.
- **Terminal changes stay.** A request on a live session sends only the picks that the user made. The generic agent does not remember these values, so a later `session/load` does not set them again (`remember: false`). The app does not undo a change that the user made in a terminal (D15).
- **The agent has its own rules.** An agent can have its own allow rules that run tools without a question. The user picks the agent in the list that Kiro gives, as in the terminal, and the app does not check the rules of the agent (D15, D17). The risk is the same as with `kiro-cli` in a terminal. A request cannot pick an agent that Kiro does not list. Shell commands and file writes still ask with Kiro's default agent (SEC-17).
- **Autopilot.** Turning Autopilot off adds questions: a file write asks for the write and then for "Review changes", and both go through the approval route (SEC-17). Turning it on removes only the "Review changes" step.
- **Only the sites of the app.** The same-origin guard runs first (SEC-13). A cross-site `POST` gets 403 and a body that is not JSON gets 415. Anyone who can open the app can pick an agent or change an option, as anyone who can open it can answer a question (SEC-17). Share the app only through an authenticated tunnel.
- **Compact data to the browser.** `compactSessionOption` keeps the id, the name (at most 120 characters), the description (at most 300), the current value, and at most 200 values with a name and a description. Kiro's `_meta` (the agent sources and paths) never goes to the browser, and a test checks it. The browser checks each snapshot with `parseSessionOptionsSnapshot` before it uses it.
- **Browser storage.** The conversation stores only the current values (`kiro.options`), not the lists. A pick that no reply has applied yet is stored next to it as `kiroPicks` (K11c). After a reload, each stored pick is checked against Kiro's lists before it is used or sent, and a value that Kiro no longer lists is dropped. While the lists are not known, nothing from storage is sent. The server still checks each value (the rules above).
- **A refresh of the lists (K11c).** `POST /api/kiro/models` takes `refreshOptions`, which must be the boolean `true`; any other value means no refresh. It makes one short session and deletes it, as the first load does. The browser allows one refresh a minute, and the server runs one load at a time and shares it. It does not read the status again. The route keeps its other rules (SEC-16).
- **Process-wide options are not replayed (K11c).** Kiro keeps `contentCollection` for the whole kiro-cli process. The Kiro harness names it, and the snapshot marks it with `scope: 'process'`. A new session never gets a stored value of such an option, so one chat cannot silently undo a change that another chat or a terminal made. A pick that the user made and did not send yet is still sent.
- **Errors and logs.** The browser gets plain text with Kiro's name of the option, and never the value that it sent. The terminal gets the count of dropped options. No id, value, or agent name is logged.

### SEC-21: The Folder for New Kiro Chats

`POST /api/kiro/settings` (`server/kiro/settings.ts`, route in `server/kiro-proxy.ts`) sets the folder in which new Kiro chats run. The checks that the browser and the server share are in `src/utils/kiroSettings.ts`. The rules:

- **A server setting, not a chat field.** The chat request never names a folder (SEC-16). The folder is stored on the server in `~/.local-llm-ui/kiro-settings.json` as `{ "workspaceDir": "<real path>" }`. No file, or `null`, means the default folder `~/.local-llm-ui/kiro`. The app makes the settings folder with mode `0700`, and sets `0700` on a real settings folder that has a looser mode. The file has mode `0600`. The file is outside Kiro's work folder. The server writes a temp file in the same folder and renames it, one write at a time.
- **A POST with JSON, small, no Kiro start.** The body is `{ workspaceDir: string | null }` and at most 4 KB (`readBodyWithLimit`). The guard of SEC-13 runs first, so a cross-site `POST` gets 403 and a body that is not JSON gets 415. A `GET` or any other method gets 405. The route never starts Kiro CLI.
- **The server checks every value.** The string has at most 1,024 characters and no control, format, or line-separator characters. A leading `~/` means the home folder. The path must be absolute. Then the server resolves the real path (`realpath`) and requires:
  - the folder exists, is a directory, is owned by the current user, and the user can write to it;
  - it is not `/`, not the home folder itself, and not a folder that holds the home folder;
  - it is not a system folder or inside one: on Linux `/etc /usr /bin /sbin /lib /lib32 /lib64 /boot /dev /proc /sys /run /var /snap`, and on macOS also `/System /Library /private /Applications /Volumes`. The list is not checked inside the real home folder, so a home in `/var/home` or `/private` still works;
  - it is not inside `~/.kiro`, `~/.aws`, `~/.ssh`, `~/.config`, or `~/.local-llm-ui`, and it does not hold one of them. The server checks both the literal path and the real path of each of these folders, so a settings folder that is a symlink (a dotfile manager) gives the same result. The default folder (`~/.local-llm-ui/kiro`) and the folders inside it pass the `~/.local-llm-ui` rule only. They must still pass the rules for `~/.kiro`, `~/.aws`, `~/.ssh`, `~/.config`, the home folder, and the system folders. The server checks the real path, so a default folder that is a symlink to a folder that holds `~/.ssh` is refused.
- **The real path is stored.** A symlink in the typed value is resolved before the checks, so a link to `/etc` is refused. The default folder, when typed, is stored as `null`. The server never creates a folder other than the default.
- **Checked again at each new chat.** The disk can change after the save. At each new session, `workspaceDir()` resolves the stored path and runs the checks again. If the folder is gone, is no longer the same real path, or fails a check, the chat fails with "The folder for new Kiro chats is not available. Choose a different folder in Preferences." It never falls back to the default folder, because that would run tools in a folder that the user did not pick. The model list uses the same folder and shows the same text.
- **Only new chats.** An existing session runs in the folder of its own `session.json` (SEC-16). A Kiro process starts in the default folder, and only `session/new` gets the stored folder, so a change needs no restart.
- **Settings file.** The server reads the file with `lstat`: it must be a regular file of at most 4 KB, owned by the user. A bad or missing file gives the default folder and one log line with no path or content.
- **Status.** `GET /api/kiro/status` (read only) also returns the folder, written as `~/…` when it is inside the home folder. It reads the cached setting or the small file, never creates a folder, and never starts Kiro CLI.
- **Errors and logs.** The browser gets plain words in `{ error }`, for example "This folder does not exist.", "Choose a folder that you own.", "Kiro cannot use your home folder itself. Choose a folder inside it.", "Kiro cannot use a system folder.", and "Choose a folder outside your settings folders." The terminal gets `saved` or `refused` and no path.
- **A linked folder keeps its mode (K11b, D28).** `ensurePrivateDir()` (`server/private-files.ts`, also used for `providers.json`) reads the path with `lstat` before `mkdir`. It sets `0700` only on a folder that it makes now or on a real directory. A `~/.local-llm-ui` or a work folder that is a symlink is followed, and its owner is checked with `stat` (a link to a folder of another user is refused), but the mode of its target is not changed. The settings file and its temp file stay `0600`. Only `ENOENT` from `lstat` means "missing"; any other error gives the generic "Could not save the folder. Try again." with no path. The harness uses the same rule for the default work folder, and logs the folder only to the terminal. A same-user process can swap a path for a link between `lstat` and `chmod`; the limits below accept this kind of race.
- **Accepted risk.** Any page of the app can change the folder, because the app has no user accounts. The same-origin guard stops other sites (SEC-13), and the app must be shared only through an authenticated tunnel. This is the same as SEC-17. Kiro's tools still ask before they run a command or write a file, but Kiro reads a file in the folder without a question, and the folder does not limit what Kiro can read or reach when the user answers a question. The folder is the place where Kiro starts, not a sandbox.
- **Limits of the checks.** The checks stop a mistake of the user, for example a system folder or a settings folder. They do not stop a person who can already run commands as the same user. A folder can change between the check and the moment that Kiro opens it, because Kiro opens it itself. A `~/.local-llm-ui` that is a symlink is followed when the app writes the setting (see the next rule).

### SEC-22: Chat Request Validation

**Before**: each chat proxy parsed the body with `JSON.parse` and used its fields as they came. Only the OpenRouter proxy checked them. Some proxies wrote the SSE headers, checked the API key, or started the request's MCP servers before they knew that the body was valid. So `{`, `{}`, or `{"model":42}` could start MCP server processes, give a raw `TypeError` as a stream error, or end a stream with no status. OpenRouter checked for an empty message only after the MCP start.

**After** (`server/security.ts`): every chat proxy (Groq and Cerebras, Anthropic, Amazon Bedrock, Bedrock Mantle, LM Studio, Ollama, OpenRouter) uses the same order:

1. `readChatRequest(req, res)`: the body limit (SEC-07), `JSON.parse`, and the field checks below. A bad body gets `400` JSON (`Invalid JSON body`, `Invalid chat request`, `Model is required`, and so on) and the proxy returns. A body over the limit gets `413`.
2. The checks of the proxy itself: the Groq or Cerebras `provider` (the error is `Invalid provider`, with no echoed value), the OpenRouter model pattern, the API key, and the Mantle region. The Mantle region and key checks run before the body read and have no side effect. A bad region gets `Invalid region`, with no echo of the header.
3. The MCP start. For Bedrock, the start is inside the `try` that closes the clients.
4. `startEventStream(res)` sets the SSE headers right before the stream loop. Every error before this point is a JSON status.

**The field rules** (`checkChatRequest`):

- `model`: a string that is not empty after a trim, at most 256 characters, with no control characters (U+0000 to U+001F, U+007F to U+009F). This rule is loose on purpose: an LM Studio model id can be a path with spaces and parentheses, and an Ollama id has a `:`. OpenRouter keeps its strict pattern `^[a-zA-Z0-9._\-/:@]+$` as an extra check, for OpenRouter only.
- `messages`: an array of `{ role: 'user' | 'assistant' | 'system', content: string, files? }`. A `tool` role is refused. Only a `user` message can have files. A `system` or `assistant` message with files is refused, because the proxies send only the files of a user message.
- `files`: at most 25 for each message. Each file is `{ name, format, bytes }`:
  - `name`: 1 to 255 characters, with no control characters and no line or paragraph separators or bidi controls (U+2028, U+2029, U+202A to U+202E, U+2066 to U+2069).
  - `format`: one of `ALLOWED_FORMATS` (`src/utils/attachments.ts`).
  - `bytes`: base64 (the alphabet, a length that is a multiple of 4, `=` only at the end), at most 4.5 MB decoded. The size comes from the length, with no decode.
  - Each message keeps the limits of a Bedrock Converse message: at most 20 images, 5 other files, and 7.5 MB raw (`messageLimitReason`). A chat stored before these checks can hold more files or a name that the server now refuses. The browser sends such earlier files as a text line, and **Regenerate** and **Retry** refuse such a message with a reason before they delete the reply, so an old chat still sends.
  - The server does not check that the bytes match `format`. A file with the wrong bytes goes to the provider, and the provider refuses it. A text file whose bytes have a NUL or more than 1% replacement characters goes as a "not readable as text" line.
- After `readChatRequest`, `toModelMessages` (`server/model-messages.ts`) refuses a file kind that the provider cannot take, with a `400` that names the kind and the provider, not the file name. This runs before the key check, the MCP start, and the SSE headers. The Mantle proxy refuses any file, and the Kiro route has no `files` field.
- A text file goes into the message text as `<file name="NAME">CONTENT</file>`. The name is escaped for an attribute, and `<file` and `</file` in the content (any case) are broken, so a file cannot close its block or open a new one. The content is still the user's own text, so a file that holds a prompt injection reaches the model as text.
- A tool step that the flatten rule turns into text goes as `<tool_result name="NAME">OUTPUT</tool_result>`. The name is escaped for an attribute, and `<tool_result` and `</tool_result` in the output (any case) are broken, as for a file block.
- OpenRouter: a request with a PDF always has a `file-parser` plugin. A model with `file` in its `input_modalities` gets `engine: 'native'`. Any other model, an unknown model, and a model list that does not load get `engine: 'cloudflare-ai'` (free). With no plugin, OpenRouter's default for a model without native file input is paid OCR. The model list is public, so its cache is shared by all keys and holds no key. A failed list fetch is remembered for 60 s.
- Messages with no text and no files are left out. Then at least one message must be left (`At least one non-empty message is required`). A message with files and no text stays.
- `max_tokens`: a positive integer, if present. SEC-09 still caps it.
- `enableWebSearch`: a boolean, if present. `mcpServers`: an array of objects, if present (SEC-11 checks each server).
- The other fields (`thinkingEffort`, `maxToolSteps`, `provider`) are checked by the helpers that use them.

**Shared helpers**: `readChatRequest`, `startEventStream`, `abortOnClose` (SEC-08 and OWASP LLM10 below), `sendJsonError` (a JSON error with the text capped at 500 characters and `Cache-Control: no-store`; it removes the SSE `Connection` header when no byte went out), `capErrorText`, and `isAbortAfterClientLeft`. See [Shared Security Utilities](#shared-security-utilities).

**Rule for a new chat proxy**: call `readChatRequest` first, and start nothing (no key use, no MCP server, no SSE header) before it returns a request. `server/__tests__/chat-request.test.ts` tests the rules, and each proxy test posts the same table of bad bodies (`BAD_BODIES` in `server/__tests__/fixtures/chat-proxy-harness.ts`, each with an MCP server in it) and expects `400` with no MCP start.

### SEC-27: The Standalone Server (Host Allowlist, Loopback Only)

**Risk**: `npm start` runs `server/main.ts`, a Node HTTP server with no Vite. The Vite dev and preview servers check the `Host` header before every plugin middleware (`server.allowedHosts` and `preview.allowedHosts`, checked in `node_modules/vite`: they allow `localhost`, `*.localhost`, and any IP address, with any port, and answer 403). The standalone server has no such check of its own. With no check, DNS rebinding works: a page on `evil.example` changes its DNS name to `127.0.0.1`. The page is then same-origin to itself, so `Sec-Fetch-Site` is `same-origin` and the guard (SEC-13) lets it through. Only the `Host` header (`evil.example:5173`) shows the attack.

**Rules** (`server/host-check.ts`, `server/main.ts`):

- **Host allowlist on every request**, not only `/api`: `localhost:<port>`, `127.0.0.1:<port>`, or `[::1]:<port>`, with the listen port, case-insensitive. Any other Host, a Host with no port or another port, and a missing Host get `421 {"error":"Unknown host"}` with `Cache-Control: no-store`. The check runs before the `/api` routes and before the static files. It is stricter than Vite's check (exact names, exact port).
- **Loopback only.** The server listens on `127.0.0.1` and `::1` (two listeners; it skips `::1` on a computer with no IPv6). It never listens on `0.0.0.0`, and there is no `--host` option. Other computers cannot connect.
- **No automatic port change.** On `EADDRINUSE` the server stops with exit code 1 and tells you to stop the other server or use `--port N`. The keys and the preferences (`localStorage`) belong to one exact origin, so a silent move to another port would show an empty app.
- **One server at a time.** `~/.local-llm-ui/server.lock` (folder 0700, file 0600) holds the pid and the port. The server writes it to a temp file, then links it in place, so another server never reads half a lock. A second server stops with a message that gives the port and the pid of the first one, and no path. A lock whose process is gone (`process.kill(pid, 0)` gives `ESRCH`) is replaced. The server removes the lock when it stops, only when the lock holds its own pid.
- **Static files** (`server/static.ts`): GET and HEAD only, the security headers on every reply, and the path is decoded one time and must stay in `dist/` after `path.resolve`. `..` and an encoded `%2e%2e` give 404. No directory listing.
- Errors give a reason, not a host path: a start error with a Node error code prints only the code.

**Not in v1**: a per-launch token (design D1-8). A browser attack is stopped by SEC-13 and the Host check. A local process already runs as the user. Look at this again when a tool can run programs.

**Tests**: `server/__tests__/host-check.test.ts` (the allowed forms, a wrong port, `evil.example:5173`, a missing Host, `localhost.evil.example`), `server/__tests__/static.test.ts`, `server/__tests__/server-lock.test.ts`, `server/__tests__/main.test.ts` (421 through the real server), and the `standalone` browser project (`e2e/standalone.spec.ts`), which sends a forged Host to the built server.

### SEC-28: The Storage Routes and the Served Files

**Risk**: From 2.0 the server keeps the chats, the messages, the attached files, and the saved prompts in SQLite (design 0002). Every page on the app's origin can call the storage routes, and the attached files can hold HTML or SVG. A stored file that the browser shows as a page of the app's origin runs its script with access to every chat. A generic table API, a path from the browser, or an error that shows SQL would give a page more than it needs.

**Rules** (`server/storage/`):

- **Behind the guard and the Host check.** The routes are in `createLocalApi` after the same-origin guard (SEC-13) and the provider gate, so the standalone server checks the Host first (SEC-27). They are not provider routes, so the provider gate never refuses them.
- **Operations, not tables.** `POST /api/storage/<op>` runs one named operation of `src/utils/storageApi.ts` in one transaction. An unknown op gets 404 and another method gets 405. Only `GET /api/storage/files/<id>` and `GET /api/storage/events` are GETs, and they only read.
- **Body limits and parsers first.** Each op has its own limit (64 KB by default, 11 MB for `messages.add`, 12 MB for `import.batch`), read with `readBodyWithLimit` (SEC-07). The op's parser checks the body before any database work (SEC-22). A failed check is `400 { error, code: 'invalid' }`, and the error names the field, never its value.
- **No path from the browser.** Every id matches `^[A-Za-z0-9_-]{1,128}$` (D2-14). A file is at `data/files/<conversationId>/<fileId>`, made from two checked ids. The files route decodes the id one time and checks it again; `..%2F` gives 404.
- **Files never run on the app's origin** (D2-7). The reply has `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, and `Cache-Control: private, max-age=31536000, immutable`. Only `image/png`, `image/jpeg`, `image/gif`, and `image/webp` show in place. Every other type, **SVG and HTML included**, gets `Content-Disposition: attachment`. A stored media type that is not a plain `type/subtype` is sent as `application/octet-stream`.
- **Errors and logs** (D2-13). An error is `{ error, code }` with the status of its code: `not-found` 404, `conflict` 409, `too-large` 413, `invalid` 400, `unavailable` 503. A database error becomes `conflict` or `unavailable` with a fixed text: no SQL, no path, no value. A log line gives only the op name and an error code.
- **Modes.** `~/.local-llm-ui/data/`, `data/files/`, each chat's folder, and `data/backups/` are 0700 (`ensurePrivateDirSync`, SEC-21). `app.db` is made with mode 0600 before SQLite opens it, so the `-wal` and `-shm` files get 0600 too. The umask is 0077 during the open where the process can set it. A file is written to a temp name with mode 0600, then renamed. A backup before a migration is 0600, and the 3 newest stay.
- **No keys.** The database holds no API key. Keys stay in the preferences in `localStorage`.

**Tests**: `server/storage/__tests__/routes.test.ts` (through `startServer` with a temporary home: 403 cross-site, 415 for a body that is not JSON, 413 over the limit, and 421 for a forged Host, for a read op, `messages.add`, `import.batch`, and the files GET; the headers of PNG, SVG, HTML, and a bad media type; the change feed), `server/storage/__tests__/db.test.ts` (the modes of the folders, `app.db`, `-wal`, `-shm`, and a backup), and `server/storage/__tests__/repository.test.ts`.

---

### SEC-29: The Splash Upstream

Splash is a local server. The server reaches it with its own `fetch` and the AI SDK, never with the plain proxy.

- **Fixed host.** The host is `127.0.0.1`. Only `SPLASH_PORT` changes the port. `parseSplashPort` reads it once at server start and takes an integer from 1 to 65535, else 8000. The browser cannot set a host or a port, so the routes are not an SSRF path.
- **No browser headers.** The server sends no `Origin` or `Host` of the browser. Splash refuses a request with a browser `Origin`.
- **The key.** The key comes in `X-Api-Key` and goes out as `Authorization: Bearer`. Without a key, the server sends the placeholder `splash`. The server makes the provider for each request and never stores or logs the key.
- **Fixed error texts.** Errors for 401, 503, and a refused connection are fixed strings. They have no key and no host path. The model list is parsed by `parseSplashModels` (SEC-22), and JSON that is not from Splash gets 502.
- **No redirect.** The models fetch uses `redirect: 'manual'` and the chat fetch uses `redirect: 'error'`. A redirect could send the key to another host, so a 3xx from the port gets 502.
- **Bounded model list.** Another program can use the port. The server reads at most 256 KB of `/v1/models`, else 502. `parseSplashModels` refuses a model id over 256 characters or with control characters, and keeps only the efforts that Splash documents.

### SEC-30: Raw and Parsed Request Paths

**Risk**: The provider gate (SEC-25) reads the parsed path (`new URL(req.url)`). Most routes after it match the raw `req.url` with `startsWith`. The parser resolves `.` and `..` segments, also their percent-encoded forms (`%2e`), and it reads `//x` as a host. So `/api/anthropic/chat/../../x` was `/x` for the gate and the Anthropic chat route for the proxy. A provider that the user turned off got the request.

**Rule** (`server/providers-proxy.ts`): when the raw path of an `/api` request (`isApiPath`) is not the same as the parsed path, the gate answers `400` (`Invalid request path`). No route gets the request. Fix this once in the gate, not in each route. The browser never sends such a path, because `fetch` resolves dot segments before it sends.

## Client-Side Security

### API Keys in localStorage (Known Limitation)

Nine API keys + MCP auth headers are stored in plaintext `localStorage`: five provider keys, the optional Splash key, and three web search keys (Brave Search, Exa, Tavily). This is inherent to the local-first, no-backend-auth architecture.

The keys are in one place only: the preferences object (`local-llm-ui-preferences`). The model list services get the key as an argument of `getModels`. They keep no copy, and no other `localStorage` entry holds a key. `migrateLegacyApiKeys` (`src/utils/legacyApiKeys.ts`, called in `src/main.tsx` before the first render) moves the keys of the older entries (`GROQ_API_KEY`, `CEREBRAS_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`) into the preferences once. The preferences value wins when both differ, the log has the key name and never the value, and it removes an older entry only after a read-back of the preferences matches. A preferences blob that does not parse is never written, and blocked storage removes nothing.

**Mitigations in place**:
- Keys sent via `X-Api-Key` headers (not URLs — won't appear in logs/history)
- AWS credentials use server-side provider chain (never sent from client)
- rehype-sanitize on LLM output rendering (reduces XSS → key theft chain)

**Future consideration**: `sessionStorage` (cleared on tab close) or encrypted storage with user passphrase.

### LLM Output Rendering

- **Markdown**: Rendered via `Streamdown` which uses `rehype-sanitize` — robust XSS mitigation
- **Code blocks**: Rendered via Shiki syntax highlighter (trusted processor, not raw HTML)
- **`dangerouslySetInnerHTML`**: Not used in `src/`. Streamdown renders the Shiki output of code blocks (`streamdown-code.ts`)
- **Web search results**: a tool gives the result URLs. `parseSearchResults` (`src/utils/toolResults.ts`) keeps only `http` and `https` URLs, so a `javascript:` or `data:` URL never becomes a link.

---

## Common Pitfalls

### 1. Never Spread process.env

```typescript
// ❌ Leaks all server secrets to child processes
env: { ...process.env, ...userEnv }

// ✅ Explicit allowlist
env: { ...getSafeEnv(), ...userEnv }
```

### 2. Never Add CORS Headers

```typescript
// ❌ Any website can read your API
res.setHeader('Access-Control-Allow-Origin', '*');

// ✅ No CORS header. createApiGuard (SEC-13) rejects cross-site requests and preflights
```

### 3. Always Limit Request Body Size

```typescript
// ❌ Unbounded — OOM with large payload
let body = '';
for await (const chunk of req) { body += chunk; }

// ✅ Size-limited with 413 response
const body = await readBodyWithLimit(req, res);
if (body === null) return;
```

### 4. Always Cap Token Output

```typescript
// ❌ User can request 1M tokens
maxOutputTokens: request.max_tokens

// ✅ Capped
maxOutputTokens: capMaxTokens(request.max_tokens)
```

### 5. Never Trust Client-Sent MCP Configs

MCP configs arrive in the request body from `localStorage`. They are user-modifiable via browser devtools. Always validate server-side before creating clients.

### 6. Never Force-Add Gitignored Files

Security reports, PR drafts, and temp docs live in `docs/tmp_docs/` (gitignored). Never use `git add -f` to commit them — they may contain vulnerability details.

### 7. Sanitize Error Messages

```typescript
// ❌ May contain AWS account IDs, ARNs, internal paths, or a whole upstream body
res.end(JSON.stringify({ error: err.message, errorDetail: err.stack }));

// ✅ Sanitized and capped
sendJsonError(res, 500, 'Internal server error'); // JSON, at most 500 characters
console.error('Proxy error:', errorForLog(err)); // the reason only, never the object
```

Every error text that a proxy sends to the browser is at most 500 characters (`MAX_ERROR_LENGTH`, `capErrorText()`): the SSE `error` event (`endStreamWithError`, `streamErrorMessage` in the tool loop, and the stream-part writes), the JSON `error` before a stream starts (`sendJsonError`), and `errorDetail` (Bedrock, Mantle). The cut never leaves half of a surrogate pair. Do not echo a request value (a header, a provider name) in an error.

A log line gives the reason of an error: `errorForLog(error)` returns the name, the message, and the status code, cut to 300 characters, with no control characters. Do not pass the error object to `console.error`. An AI SDK `APICallError` holds the request to the provider in `requestBodyValues`, and the log then shows the system prompt (#260).

---

## Shared Security Utilities

All shared utilities live in `server/security.ts`:

| Function | Purpose | Used By |
|----------|---------|---------|
| `createApiGuard()` | Middleware that rejects cross-site and non-JSON requests to `/api` (SEC-13) | `createLocalApi()` in `server/app.ts`, the first step |
| `checkApiRequest(req)` | The rules of the guard; returns `null` or a 403/415 rejection | `createApiGuard()` |
| `readBodyWithLimit(req, res, maxSize?)` | Read body with a limit in bytes (default 10MB), returns null + 413 on overflow | All routes that read a body |
| `limitStreamedBody(req, res, maxSize?)` | Limit a body that a proxy pipes upstream; 413 and destroy over the limit (SEC-07) | `/api/ollama`, `/api/lmstudio` (`PLAIN_PROXY_BODY_LIMIT`, 16 KB), in `server/plain-proxy.ts` |
| `readChatRequest(req, res, options?)` | Body limit, JSON, and the chat field checks; 400/413 JSON and null on a bad body (SEC-22) | All 8 chat proxies |
| `startEventStream(res)` | Set the SSE headers, right before the stream loop | All 8 chat proxies |
| `abortOnClose(res)` | An `AbortSignal` that aborts when the browser closes the response before it ends | All 8 chat proxies |
| `sendJsonError(res, status, message)` | JSON error with `Cache-Control: no-store`, text capped at 500 characters | Chat proxies, body limits |
| `sendJson(res, status, body, headers?)` | JSON reply with `Cache-Control: no-store` and `Content-Length`; returns the size in bytes | Kiro, MCP import, provider choice, and the Groq/Cerebras/Anthropic model list routes |
| `capErrorText(text)` | Cut an error text to 500 characters | Every error text sent to the browser |
| `errorForLog(error)` | The name, message, and status code of an error for a log line, not the object | Every proxy log of an error |
| `isAbortAfterClientLeft(error, res)` | Tell an abort after the browser left from a real error (no log, no reply) | Chat proxy catches |
| `capMaxTokens(requested?)` | Cap maxOutputTokens at 32,768, default 2,048 | All proxies with token params |

MCP-specific security functions live in `server/mcp-manager.ts`:

| Function | Purpose |
|----------|---------|
| `validateStdioSecurity(config)` | Command shape rule + arg metachar check (`classifyCommand`, `findDisallowedArgument` from `src/utils/mcpCommand.ts`) |
| `resolveCommand(command, env)` (`server/mcp-command.ts`) | Find the program on the child's `PATH`, or check a full path; returns the path to spawn (SEC-23) |
| `getSafeEnv()` | Safe env var allowlist for child processes |
| `validateUrlSecurity(url)` | SSRF protection for HTTP/SSE URLs |
| `validateConfigStructure(config)` | Runtime type validation |
| `validateMCPConfig(config)` | Combined structure + security validation |

---

## OWASP LLM Top 10 Relevance

How each OWASP LLM risk maps to this project:

| OWASP Risk | Relevance | Status |
|------------|-----------|--------|
| **LLM01: Prompt Injection** | MCP tool results flow back into LLM context — indirect injection vector | ⚠️ Architecture-level concern |
| **LLM02: Sensitive Info Disclosure** | process.env leak to MCP, API keys in localStorage, verbose errors | ✅ SEC-02 fixed, SEC-04/08 noted |
| **LLM03: Supply Chain** | npm dependencies, MCP servers from untrusted sources | ✅ npm audit clean; ⚠️ a local MCP server can be any program (SEC-23): the user decides which servers to trust |
| **LLM05: Improper Output Handling** | LLM markdown rendered in browser | ✅ rehype-sanitize in place |
| **LLM06: Excessive Agency** | MCP tools executed without confirmation | ⚠️ No human-in-the-loop yet |
| **LLM07: System Prompt Leakage** | No secrets in system prompts | ✅ N/A — no system prompts with secrets |
| **LLM10: Unbounded Consumption** | No rate limiting, uncapped tokens, a provider call that runs on after the browser left | ✅ SEC-09 fixed; every chat proxy stops the provider call when the browser closes the stream (`abortOnClose`, Mantle passes the signal to `fetch`); SEC-06 deferred |

---

## Positive Practices

Things this project does well:

1. **AWS credentials via provider chain** — never sent from client, never exposed
2. **API keys on headers** — not URLs, won't appear in server logs or browser history
3. **rehype-sanitize for markdown** — XSS mitigation for LLM output
4. **Abort signal support** — all chat proxies abort on client disconnect, preventing wasted API calls. `abortOnClose(res)` listens on the response: once the body is read, the request's own `close` has already fired, so a listener on `req` never ran
5. **MCP tool namespacing** — `serverName__toolName` prevents collisions
6. **`Promise.allSettled` for MCP** — one broken server doesn't take down the rest
7. **File upload filename sanitization** — dangerous characters stripped
8. **0 npm audit vulnerabilities** — clean dependency tree
9. **Lock file committed** — reproducible builds
10. **`.env` properly gitignored** — secrets not in version control

---

## Deferred Items

Items identified but not yet implemented (long-term):

| Item | Finding | Reason for Deferral |
|------|---------|-------------------|
| Rate limiting | SEC-06 | Needs a shared limiter in `createLocalApi` (dev, preview, and standalone servers) |
| Error message sanitization | SEC-08 | Partly done: every error text to the browser is capped at 500 characters, also the JSON error before a stream starts and `errorDetail` (see pitfall 7). Not done: a review of each upstream text, which can still hold up to 500 characters of the provider's own message. Lower risk for a local dev server. |
| sessionStorage for API keys | SEC-04 | Architecture-level UX change (keys cleared on tab close) |
| CSP/security headers | SEC-12 | Partly done: `securityHeaders` (`server/static.ts`) has `Content-Security-Policy` (`frame-ancestors`, `object-src`, `base-uri`, `img-src`), `X-Frame-Options`, `X-Content-Type-Options`, and `Referrer-Policy`. `vite.config.ts` sends them on `server` and `preview`, and the standalone server sends them on every static file. Not done: `script-src` and `style-src`, because the dev server and the pre-paint script in `index.html` need inline code. |
| Human-in-the-loop for MCP tools | LLM06 | Significant UX/architecture work |
| MCP tool output sandboxing | LLM01 | Requires framework-level support |
| DNS answer check for MCP URLs | SEC-03 | Needs a custom `fetch` with a DNS lookup that checks and pins each address. The host name check stays the only check now. |

---

## Audit History

| Date | Scope | Findings | Fixed |
|------|-------|----------|-------|
| 2026-03-06 | Full project (first audit) | 14 (1C, 3H, 5M, 2L, 3I) | 8 of 14 |
| 2026-11-24 | `/api` routes before the Kiro provider | 1 (SEC-13: cross-site requests reach the proxies, including the MCP command start) | 1 of 1 |
| 2026-11-27 | Chat proxies and body limits (SEC-22) | 6 (no validation before the MCP start and the SSE headers; no abort when the browser leaves; uncapped error text; no limit on the logout body and the plain proxies; the limit counted characters) | 6 of 6 |
| 2026-11-27 | MCP command allowlist removed (SEC-23) | 3 (the check lowercased the command and the spawn did not; the command was not trimmed for the spawn; argument and URL errors showed their values) | 3 of 3 |
| 2026-11-27 | Import of MCP servers from other tools (SEC-24) | 16 in two reviews (a URL query or user info in an argument, also after `--flag=`, reached the scan; `-e` values, header values, and a password with a raw `/`, `?`, or `#` were not masked; `Not now` stored key text; broken entries merged into one row; the scan had the host path of a command and of path arguments; a file that grew during the read; Cancel and an unmounted panel during the read; the "Already added" check missed a `~/` path; the read body counted characters on this base; and 2 nits) | 12 of 16 fixed, 1 documented (the "same server" compare uses masked values), 3 left as nits |
| 2026-11-28 | Provider choice file and provider gate (SEC-25) | 0 (new route: same-origin guard, 1 KB body, fixed path, no keys in the file) | — |
| 2026-11-30 | Proxy error logs (#260) | 1 (the chat proxies logged the whole error object, so an `APICallError` showed the request body with the system prompt) | 1 of 1 |
| 2026-12-01 | Kiro permission answer log (SEC-17, #244) | 1 (each answer wrote the same line, with no option kind and no tool name; the new kind and name pass a fixed list and a strict pattern) | 1 of 1 |
| 2026-11-30 | CORS helper after SEC-13 (SEC-05, #255) | 1 (`setCORSHeaders` and the `OPTIONS` branches had no effect, because the guard rejects cross-site requests first; removed) | 1 of 1 |
| 2026-12-05 | `ask_user` tool and its answer route (SEC-26) | 0 (new route: same-origin guard, 8 KB body, server-made id, listed choices only, one answer, every question ends) | — |
| 2026-12-06 | Full project (second audit) | 5 (a request path `//` and a body upload that the browser stopped each made an unhandled rejection that stopped the dev server; a `Host` header with a bad port did the same on the Bedrock and Mantle routes; `mcp-status` sent the `JSON.parse` error text, which quotes the body with MCP env values, and had no small limit; SEC-03 let `0.0.0.0`, `127.0.0.2`, `[::ffff:127.0.0.1]`, and private IPv6 hosts through; a failed `kiro-cli` start sent its host path to the browser) | 5 of 5 |
| 2026-12-06 | Standalone server (SEC-27) | 0 (new server: Host allowlist on every request, loopback only, no automatic port change, one server at a time, static paths stay in `dist/`) | — |
| 2026-12-06 | SQLite storage routes and served files (SEC-28) | 0 (new routes: same-origin guard and Host check, a body limit and a parser for each op, no path from the browser, files as attachments with a sandbox CSP, 0700 folders and 0600 files) | — |
| 2026-12-10 | Splash routes and upstream (SEC-29) | 0 (new routes: same-origin guard and provider gate, fixed host, port read once, key per request, fixed error texts) | — |
| 2026-12-16 | Full project (third audit) | 9 (an `/api` path with `..` passed the provider gate, SEC-30; a search result link took any URL scheme; tool output could close its `<tool_result>` block; a Kiro CLI path error showed the host path; log text kept C1 control characters; files on non-user messages; JSON errors with no `Cache-Control`; `mcpServers` entries not checked as objects; a large declared body read before the 413) | 9 of 9 |
| 2026-12-01 | `npm audit` after the advisories of 2026-12-01 (#272) | 5 (cross-spawn critical; minimatch, ws, zod 3 inside `@lmstudio/sdk`, and the SDK high) | 5 of 5: cross-spawn, minimatch, and ws updated; `@lmstudio/sdk` removed, with zod 3 and ws, because no zod 3 fix exists. The model list now uses LM Studio's REST API |
| 2026-12-16 | MCP URL check (SEC-03) | 4 (a trailing dot as in `localhost.`, `*.localhost` names, IPv4-compatible IPv6 such as `[::127.0.0.1]`, and carrier-grade NAT `100.64.0.0/10` went past the check) | 4 of 4; the DNS answer check is deferred |
| 2026-12-24 | Built-in FetchV2 server (SEC-31) | 0 (fixed version, the checks of each MCP server, private addresses refused, a switch) | — |

---

## File Structure

```
server/
├── app.ts                  # createLocalApi: the same-origin guard first, then the provider gate, then every /api route (SEC-13)
├── main.ts                 # Standalone server: loopback only, Host check first, no automatic port change (SEC-27)
├── host-check.ts           # Standalone server: the Host allowlist, 421 for another Host (SEC-27)
├── static.ts               # Standalone server: dist/ files, security headers, GET and HEAD, paths stay in dist/ (SEC-27)
├── server-lock.ts          # Standalone server: ~/.local-llm-ui/server.lock, 0600, linked in place, stale lock replaced (SEC-27)
├── plain-proxy.ts          # /api/ollama and /api/lmstudio to a fixed upstream, 16 KB body limit (SEC-07)
├── security.ts             # Shared: same-origin guard, body limits, chat request checks, error cap, token cap
├── mcp-manager.ts          # MCP: command shape and argument checks, env allowlist, SSRF, timeout, validation
├── mcp-command.ts          # MCP: find the program of a stdio server on PATH (SEC-23)
├── mcp-import.ts           # MCP import: the fixed list of other tools' files, scan (no values) and read (selected servers) (SEC-24)
├── mcp-import-proxy.ts     # MCP import: POST /api/mcp/import/scan and /read, body limits, no path from the browser (SEC-24)
├── private-files.ts        # The app's own folders: ensurePrivateDir and ensurePrivateDirSync (0700, owner check, SEC-21), errorCode
├── storage/                # SQLite storage: /api/storage/<op>, files with attachment headers, events; 0700 and 0600 (SEC-28)
├── provider-settings.ts    # Provider choice: ~/.local-llm-ui/providers.json, 0600, atomic write, no keys (SEC-25)
├── providers-proxy.ts      # Provider choice: GET and POST /api/providers, and the gate of the provider routes (SEC-25); 400 for a changed /api path (SEC-30)
├── ask-user.ts             # The ask_user tool and POST /api/ask-user/answer: server id, listed choices, one answer, time limit (SEC-26)
├── kiro-proxy.ts           # Kiro routes (uses security.ts)
├── acp/                    # Generic ACP layer: agent process, process groups, permissions (no harness names)
├── kiro/                   # Kiro harness: kiro-cli commands, sign-in, chat route, approvals
├── aisdk-proxy.ts          # Groq/Cerebras (uses security.ts)
├── anthropic-aisdk-proxy.ts # Anthropic (uses security.ts)
├── bedrock-aisdk-proxy.ts  # Bedrock AI SDK (uses security.ts)
├── bedrock-proxy.ts        # Legacy Bedrock (uses security.ts)
├── lmstudio-aisdk-proxy.ts # LM Studio chat (uses security.ts)
├── lmstudio-proxy.ts       # LM Studio model list from its REST API (reads no body)
├── splash.ts               # Splash: fixed host, port read once, model list route, error texts (SEC-29)
├── splash-aisdk-proxy.ts   # Splash chat (uses security.ts, SEC-29)
├── mantle-proxy.ts         # Bedrock Mantle (uses security.ts)
├── openrouter-aisdk-proxy.ts # OpenRouter (uses security.ts)
├── chat-stream.ts          # The shared chat stream of the AI SDK proxies: MCP and web search tools, error parts
├── web-search.ts           # Web search tool: the keys come in request headers, never stored on the server
└── ollama-aisdk-proxy.ts   # Ollama (uses security.ts)
```
