# Design 0002: Local SQLite storage (v2.0)

**Status:** Implemented in 2.0.0
**Base:** `main` at v1.10.0 (`ff27b85`)
**Scope:** Roadmap item 2.
- Move chats, messages, attached files, and saved prompts from IndexedDB in the browser to SQLite (`better-sqlite3`) behind the local server.
- Import the IndexedDB data one time.
- API keys and preferences stay in `localStorage` (no change, SEC rule).

**Release:** 2.0.0. The v1.10 changelog already says that 2.0 moves the chats and imports them from `http://localhost:5173`.

---

## 1. What the code does today (v1.10.0)

| Piece | Where | How it uses IndexedDB |
|---|---|---|
| Schema | `src/db/schema.ts` (Dexie v1–4), `src/db/types.ts` | Tables: `conversations`, `messages`, `savedPrompts`, `attachments` (ArrayBuffer bytes). |
| Conversations and messages | `src/services/conversationService.ts` (516 lines, 54 `db.` calls) | `create`, `get`, `rename`, `setKiroSession`, `setKiroSessionOptions`, `setKiroPicks`, `setTitleFromKiro`, `delete`, `addMessage(input, files)` (next sequence in a transaction, 500 MB file cap, metadata-only fallback), `getAttachments`, `setMessageFeedback`, `getMessages`, `getLatestMessage`, `getLatestMessageForProvider`, `deleteMessagesFromSequence`, `fork`, `clearAll`. |
| Saved prompts | `src/services/promptsService.ts` | `savePrompt` (same-content check), `deletePrompt`, `importFiles` (parses in the browser, then `bulkAdd`). |
| Kiro import and sync | `src/services/kiroImport.ts`, `src/services/kiroSyncs.ts` | `findConversationByKiroSession`, `importKiroSession`, `appendKiroTurns`, `backfillKiroTurns` (each a multi-table transaction), plus one read in `kiroSyncs`. |
| Live queries (`dexie-react-hooks`) | `useConversations`, `useConversation` (messages + attachment bytes, the result carries its id), `useSavedPrompts`, `useKiroSessions` (`kiro.sessionId` unique keys), `useSessionOptions`, `AppShell` (`activeTitle`), `ChatContainer` (`chatIsKiro`) | These re-render after every write, including writes from other tabs. |
| Tests | 34 test files import `fake-indexeddb/auto` or `@/db` | |

**Ids:** `crypto.randomUUID()`. **Dates:** `Date` objects. **Files:** at most 4.5 MB each, 7.5 MB in one message, 25 files in one message (`src/utils/attachments.ts`), and a 500 MB total cap.

---

## 2. Decisions

| ID | Decision | Reason |
|---|---|---|
| D2-1 | **The server owns the data.** It lives in `~/.local-llm-ui/data/app.db`, with files in `~/.local-llm-ui/data/files/<conversationId>/<attachmentId>`. Folders are 0700. The files `app.db`, `-wal`, and `-shm` are 0600: open the database with `process.umask(0o077)` and restore the umask after. | One copy, readable by future Agent mode, survives a browser data wipe, and is not tied to one browser origin. |
| D2-2 | **`better-sqlite3`** (latest 12.x). `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`. One connection in the server process. Every write op runs in **one `db.transaction()`**. | Single user, single process (the D1-10 lock). The sync API keeps transactions simple. |
| D2-3 | **Operation API, not a generic table API.** `POST /api/storage/<op>` for each operation. The op names and their argument and result parsers live in a shared file, `src/utils/storageApi.ts` (no DOM, no Node). The server runs each op in its own transaction. Exceptions: `GET /api/storage/files/<attachmentId>` (bytes) and `GET /api/storage/events` (SSE). | Multi-table transactions (`addMessage`, `fork`, Kiro import) must run on the server. A generic API would expose the database to any same-origin code. |
| D2-4 | **The service interfaces do not change.** `conversationService`, `promptsService`, and the exports of `kiroImport` and `kiroSyncs` keep their names, arguments, and result types (including `Date` fields and `StoredAttachment.data: ArrayBuffer`). Only their bodies change to `storageClient.call(op, args)`. | `useChat`, `replyStore`, and the components do not change. The diff stays reviewable. |
| D2-5 | **Live queries become TanStack Query + a change feed.**<br>• `useStorageQuery(key, fn)` (`staleTime: Infinity`, `gcTime` 5 min, `retry: false`).<br>• Each committed write publishes `{ v: 1, kind, conversationId? }` (`kind`: `conversations` \| `messages` \| `prompts`) on `GET /api/storage/events` (SSE, `: ping` every 15 s).<br>• Each tab opens one `EventSource` and invalidates by key prefix.<br>• The writing tab also invalidates at once, so it does not wait for the feed. | TanStack Query is already a dependency. The feed keeps the "other tab changed it" behavior. |
| D2-6 | **Hook semantics stay the same:**<br>• `undefined` means "not loaded yet";<br>• `useConversation` returns messages only with their attachments, and a result carries its conversation id, so an old chat never shows for a new id;<br>• `useSavedPrompts` keeps one stable empty list. | Many tests and render optimizations depend on these semantics (#238, the 1.9.2 render work). |
| D2-7 | **Attachment bytes are served over GET.** `useConversation` fetches each file once (`['storage','file',id]`, `staleTime: Infinity`) and fills `StoredAttachment.data`.<br>The file reply has:<br>• `Content-Type` from the stored media type;<br>• `X-Content-Type-Options: nosniff`;<br>• `Content-Security-Policy: sandbox; default-src 'none'`;<br>• `Cache-Control: private, max-age=31536000, immutable`;<br>• `Content-Disposition: attachment` for any type that is not an image on the allowlist.<br>Uploads go in the `messages.add` body as base64 (body limit 11 MB = 7.5 MB raw × 4/3 + JSON). | The UI code stays as it is. A stored HTML or SVG file must never run as a script on the app's origin. |
| D2-8 | **Schema** is section 3. Migrations use `PRAGMA user_version`, with one function per version in `server/storage/migrations.ts`, each in a transaction. When `user_version > 0` and a migration is due, take a copy with `VACUUM INTO` first to `data/backups/app-v<from>-<UTC stamp>.db`, and keep the 3 newest. `VACUUM INTO` is synchronous; `db.backup()` returns a promise.<br>Each migration has a `minCompatible` number: the lowest app schema that can still use the database after the step. `migrate()` writes it to `meta('min_compatible_schema')` in the same transaction.<br>A database with a newer `user_version` opens when the marker is not higher than the app schema. With no marker, a structure check must pass. Then the app runs no migration, makes no copy, and logs one warning. Otherwise the app refuses to start.<br>`v1` uses `IF NOT EXISTS`, so a database whose version went back migrates again. | Item 4 (auto-update) relies on safe migrations. A newer database that only adds a table must not block an older app, and an incompatible one must never be written. |
| D2-9 | **One-time IndexedDB import** (section 4):<br>• the browser reads Dexie and sends batches to `POST /api/storage/import.batch`;<br>• inserts are idempotent (`INSERT OR IGNORE` by id);<br>• the server checks the counts;<br>• the browser sets `localStorage['local-llm-ui-storage-import'] = { v: 1, doneAt, counts }`;<br>• IndexedDB stays as it is, read-only, until a later version. | No data loss, and the import can be repeated. A later version offers **Delete the old browser copy** and removes Dexie. 2.1.0 did not do this. |
| D2-10 | **Dependencies:**<br>• **add** `better-sqlite3` (and `@types/better-sqlite3` as a dev dependency);<br>• **remove** `dexie-react-hooks`;<br>• **keep** `dexie` (import only, until a later version) and `fake-indexeddb` (import tests);<br>• `allowScripts` gets `"better-sqlite3": true`;<br>• AGENTS.md: replace "There is no postinstall step" with the install-script note and what to do when no prebuilt binary exists (Python and a C++ toolchain, or `npm rebuild better-sqlite3`). | |
| D2-11 | **Tests use real SQLite in memory.** `src/test/storageHarness.ts` creates `createStorage({ memory: true })` and sets an **in-process transport** on `storageClient`. The transport calls the same op handlers with the same parsers, but skips HTTP. Change events go straight to the client bus.<br>The 34 test files move from `fake-indexeddb` + `db.*` seeding to the harness and the service methods.<br>Server route tests use a real HTTP server with a temporary home (the AGENTS.md pattern). | Tests run the real SQL, so there is no second fake database to keep in sync. |
| D2-12 | **Kiro:** `conversation.kiro` maps to `external_sessions` (kind `kiro`). `findConversationByKiroSession` uses the unique index. `useKiroSessions` asks `kiro.sessionIds`. | Ready for pi sessions later (kind `pi`). |
| D2-13 | **Errors:** a storage op failure is JSON `{ error, code }` with no SQL, no path, and no value. `code` is `not-found`, `conflict`, `too-large`, `invalid`, or `unavailable`. The client throws `StorageError(code, message)`. The existing toasts (1.9.2) show it. | SEC rules on error text. |
| D2-14 | **Ids:** `^[A-Za-z0-9_-]{1,128}$` for every id that crosses the wire. An import row with another id is skipped and counted, not fixed. | SEC-22 style input checks. UUIDs pass. |
| D2-15 | **Not in 2.0:** full-text search (FTS5), message branches (`parent_id` is in the schema but unused), JSON export of all chats, and deleting the IndexedDB copy. | Keep 2.0 to "same app, new storage". |

---

## 3. Schema (user_version 1)

Times are epoch milliseconds (INTEGER). JSON is TEXT and is checked by the parsers in `src/utils/storageApi.ts` on write.

```sql
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','archived')),
  message_count INTEGER NOT NULL DEFAULT 0,
  providers TEXT NOT NULL DEFAULT '[]',      -- JSON Provider[]
  models TEXT NOT NULL DEFAULT '[]',         -- JSON string[]
  title_edited INTEGER NOT NULL DEFAULT 0,
  title_from_kiro INTEGER NOT NULL DEFAULT 0,
  kiro_picks TEXT,                           -- JSON SessionOptionValues
  legacy TEXT,                               -- JSON: totalInputTokens/totalOutputTokens of old rows
  active_leaf_id TEXT                        -- unused in 2.0 (D2-15)
);
CREATE INDEX conversations_status_updated ON conversations(status, updated_at DESC);

CREATE TABLE external_sessions (
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('kiro','pi')),
  session_id TEXT NOT NULL,
  state TEXT NOT NULL,                       -- JSON: the rest of KiroConversationSession
  UNIQUE (kind, session_id)
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE,   -- unused in 2.0
  sequence INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  created_at INTEGER NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  content TEXT NOT NULL,                     -- D0-2 dual-write stays in 2.0
  tool_calls TEXT,                           -- JSON StoredToolCall[]
  parts TEXT,                                -- JSON StoredPart[] (NULL for rows from before 1.10)
  parts_version INTEGER,
  parameters TEXT, usage TEXT,               -- JSON
  reasoning_ms INTEGER,
  attachments TEXT,                          -- JSON MessageAttachment[] (metadata, as today)
  files_not_resent INTEGER,
  ended_as TEXT CHECK (ended_as IN ('stopped','failed')),
  feedback TEXT CHECK (feedback IN ('helpful','not-helpful')),
  UNIQUE (conversation_id, sequence)
);
CREATE INDEX messages_created ON messages(created_at);
CREATE INDEX messages_provider_created ON messages(provider, created_at);
CREATE INDEX messages_parent ON messages(parent_id);

CREATE TABLE files (                         -- the bytes are on disk (D2-1)
  id TEXT PRIMARY KEY,                       -- = MessageAttachment.id
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);
CREATE INDEX files_conversation ON files(conversation_id);
CREATE INDEX files_message ON files(message_id);

CREATE TABLE saved_prompts (/* one column for each field of SavedPrompt in src/db/types.ts;
  created_at and updated_at as INTEGER */);
CREATE INDEX saved_prompts_created ON saved_prompts(created_at DESC);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- import runs, app version
```

**Rules for files on disk:**
- Write a file to a temp name in the same folder, then `rename`, inside the op.
- The database row is written in the same `db.transaction()` after the file exists.
- If the transaction fails, remove the file.
- A delete removes the rows in the transaction, then the files after the commit. A file left behind is removed by `storage.sweep()` at startup (files with no row).
- The 500 MB cap: `SUM(size)` from `files` plus the new bytes. Above the cap, keep the metadata with `kept: false`, which is the same behavior as today.

---

## 4. IndexedDB import

1. **When:** after the first-run gate in `AppShell`, and before the chat UI renders.
   - Only if `localStorage['local-llm-ui-storage-import']` is missing.
   - Only if `indexedDB.databases()` lists `ChatConversationsDB`. If the browser has no `databases()`, open the database and count the rows.
   - No database or zero rows: set the flag with zero counts and continue with no screen.
2. **Lock:** `navigator.locks.request('local-llm-ui-storage-import', …)`, so only one tab imports. Other tabs show the same screen and wait for the lock, then for the flag.
3. **Screen** (`src/layout/StorageImport.tsx`, shadcn, all 8 themes):
   - title **Moving your chats**;
   - a progress bar with "N of M chats";
   - on failure, the error, **Retry**, and **Download a backup** (a JSON file built in the browser from Dexie: conversations, messages, saved prompts, and attachments in base64);
   - no **Skip**.
4. **Batches:**
   - conversations in pages of 50, each with its messages and the metadata of its files, plus up to 4 MB of file bytes;
   - a file that does not fit goes alone in `import.file`;
   - saved prompts go in one batch;
   - body limit 12 MB.
5. **Server:**
   - `INSERT OR IGNORE` by id;
   - rows are checked with the same parsers as the live ops;
   - a row that fails a check is counted under `skipped` with a reason code and nothing else;
   - `conversation.kiro` → `external_sessions`.
6. **Finish:** `import.finish` returns the server counts. The browser compares them with its own counts minus `skipped`. If they are equal, it sets the flag and continues. If not, it shows the failure screen.
7. Two origins (`localhost:5173` and `127.0.0.1:5173`) can each import. Ids make the merge safe.

---

## 5. Operation list (`src/utils/storageApi.ts`)

Each op has a name, an argument parser, a result type, and a body limit (default 64 KB).

| Op | Args → result | Notes |
|---|---|---|
| `conversations.listActive` | `{}` → `Conversation[]` | Newest `updatedAt` first. |
| `conversations.get` | `{ id }` → `Conversation \| null` | |
| `conversations.create` | `{ title? }` → `Conversation` | |
| `conversations.rename` | `{ id, title }` | |
| `conversations.delete` | `{ id }` | Files removed after the commit. |
| `conversations.setKiroSession` | `{ id, kiro \| null }` | Keeps the options for the same session (current logic). |
| `conversations.setKiroSessionOptions` | `{ id, sessionId, options }` | |
| `conversations.setKiroPicks` | `{ id, picks \| null }` | |
| `conversations.setTitleFromKiro` | `{ id, title }` | Current guard logic. |
| `conversations.fork` | the current args → `Conversation` | Copies the file rows **and** the files. |
| `conversations.clearAll` | `{}` | |
| `kiro.findBySession` | `{ sessionId }` → `Conversation \| null` | |
| `kiro.sessionIds` | `{}` → `string[]` | |
| `kiro.importSession` / `kiro.appendTurns` / `kiro.backfillTurns` | the current args of `kiroImport.ts` | One transaction each. |
| `messages.list` | `{ conversationId }` → `Message[]` | By sequence. |
| `messages.add` | `{ input, files? }` → `Message \| null` | Body limit 11 MB. `null` = the chat is gone (#178). |
| `messages.setFeedback` | `{ id, feedback \| null }` | |
| `messages.latest` | `{ conversationId? }` → `Message \| null` | |
| `messages.latestForProvider` | `{ provider }` → `Message \| null` | |
| `messages.deleteFromSequence` | `{ conversationId, fromSequence }` → `number` | |
| `files.list` | `{ conversationId }` → `FileMeta[]` | Bytes come from `GET /api/storage/files/<id>`. |
| `prompts.list` | `{}` → `SavedPrompt[]` | Newest first. |
| `prompts.save` | the current args → `SavedPrompt` | Same-content check on the server. |
| `prompts.delete` | `{ id }` | |
| `prompts.addMany` | `{ prompts }` → `{ added, skipped }` | `importFiles` parses in the browser, then calls this. |
| `import.status` | `{}` → `{ counts }` | |
| `import.batch` | rows → `{ inserted, skipped }` | Body limit 12 MB. |
| `import.file` | one file → `{ inserted }` | Body limit 7 MB. |
| `import.finish` | `{}` → `{ counts }` | |

**Wire dates:** epoch ms. `storageApi.ts` has `toWire*` and `fromWire*` codecs, so the services return `Date` objects as before.

---

## 6. Security (SEC-28)

- All op routes are `POST` and go behind the guard (SEC-13) and the host check (SEC-27). They are not in the provider gate.
- The guard order in `createLocalApi`: guard → provider gate → storage routes → the rest.
- Body limits are set for each op (section 5). Parse the body with the shared parsers before any database work (SEC-22).
- The server never takes a path. File paths come from `data/files/<conversationId>/<id>`, with ids that match D2-14.
- File GET headers are in D2-7. Only these types display inline: `image/png`, `image/jpeg`, `image/gif`, `image/webp`. Everything else, **SVG included**, is an attachment.
- Errors follow D2-13. Logs give only the op name, the code, and a count.
- Modes: folders 0700 and files 0600, including the WAL, SHM, backups, and files.
- `docs/SECURITY-LEARNINGS.md`: SEC-28 (storage routes and file serving), with Audit History and File Structure rows.

---

## 7. Work plan and parallel work

**Step 0 (one agent, serial, about 1 day).** Commit the contract on `feat/sqlite-storage`:
- `src/utils/storageApi.ts` (op names, types, parsers, limits, codecs) with unit tests;
- this design as `docs/design/0002-sqlite-storage.md`.

Then run three workstreams in parallel, in worktrees branched from that commit:

| WS | Branch | Owns |
|---|---|---|
| **S: server storage** | `ws/storage-server` | `server/storage/*` (`db.ts`, `migrations.ts`, `repository.ts`, `routes.ts`, `events.ts`, `files.ts`, `sweep`), mounting in `server/app.ts`, `package.json` dependency changes, server tests, SEC-28. |
| **C: client switch** | `ws/storage-client` | `src/services/storageClient.ts`, `src/hooks/useStorageQuery.ts`, the bodies of the 4 services, the 7 hooks and components that use `useLiveQuery`, `src/test/storageHarness.ts`, and the migration of the 34 test files. It uses the contract types and a stub transport until S lands. |
| **M: import** | `ws/storage-import` | `src/services/storageImport.ts`, `src/layout/StorageImport.tsx`, the `AppShell` gate, `e2e/storage-import.spec.ts`, and its unit tests. |

**Integration (one agent):**
1. Rebase S, then C, then M onto `feat/sqlite-storage`, as a linear history where each commit builds.
2. Remove `src/db/schema.ts` use outside the importer.
3. Remove `dexie-react-hooks`.
4. Update the docs and run `make verify`.

**Effort:** about 3–4 contributor-weeks in total, or about 2 weeks with the three in parallel.

**Risks**

| Risk | Mitigation |
|---|---|
| No prebuilt `better-sqlite3` binary (a new Node major, musl) | Engines stay `>=22.12`. CI runs Node 22. The README gets a troubleshooting row. Check the prebuild for the Node versions you support before release. |
| Render regressions after leaving live queries | D2-6, plus the existing render tests (`view-jumps-back`, `resend-sequence`). |
| Data loss in the import | D2-9 (IndexedDB is kept), the counts check, and the backup download. |
| A test migration that is too big for one PR | It is mechanical with the harness. Workstream C can split it into 2 commits (hooks and services, then components). |
