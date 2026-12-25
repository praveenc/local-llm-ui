# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### 2026-12

#### Added

- The model can now read web pages. The app comes with the FetchV2 MCP server 2.2.0, and it is on by default, also after an update. It needs [uv](https://docs.astral.sh/uv/). Without uv, the MCP button says how to get it. To turn it off, use **Let the model read web pages** in **Preferences → MCP Servers** ([#334])
- You can now write a prompt in the app: click **New prompt** in the Saved Prompts dialog. Before, you could only import a file, or save text from the chat input or from a message ([#330])

#### Changed

- Web search with Exa as the primary provider: the model now describes the page that it wants in a sentence, and tells Exa the goal of the search. Exa now returns 8 results in place of 5, and sets the length of each excerpt. Each search costs the same credit as before ([#333])
- The model now knows today's date when web search is on, with all three providers. Before, it could search for old dates ([#333])

#### Fixed

- The **Import** button in the Saved Prompts dialog now has an icon with an arrow that points into a box. Before, the arrow pointed out, as in an export icon ([#330])
- A step that you open above an answer now stays open when the app saves the reply. Before, it closed if you opened it right after the answer ended ([#333])

## [2.1.3] - 2026-12-19

PR numbers link to GitHub.

Version 2.1.3 fixes two problems in replies with tool calls. The text of separate steps no longer runs together while a reply streams. A tool call with input that does not fit the tool now shows a short reason, not the raw error.

**Upgrade notes.**

- No manual step is necessary.
- Replies that you saved with 2.x already show their steps apart after a reload. Replies from before 2.0 keep the joined text.

### 2026-12

#### Fixed

- In a reply with tool calls, the text of each step now starts in a new paragraph. Before, the last sentence of one step and the first sentence of the next step ran together while the reply streamed, for example "clear guidance.I've attempted" ([#320])
- When a model sends tool input that does not fit the tool, the tool row now gives a short reason, for example "The model sent the questions in a format that the app cannot use." The raw error is behind **Error details**. Before, the row showed the raw AI SDK error, cut off in the middle of the model's input ([#321])

## [2.1.2] - 2026-12-19

PR numbers link to GitHub.

Version 2.1.2 fixes one problem in 2.1.1. The app refused to start on every chat database from a newer app version, also on a database that it can use. Now the app refuses only an incompatible database.

**Upgrade notes.**

- No manual step is necessary. The app writes a schema marker into the chat database the next time a migration runs.
- If 2.1.1 refused your database and you changed it by hand, you can keep it as it is. The app opens it.

### 2026-12

#### Fixed

- The app now opens a chat database from a newer app version when the database is compatible. Before, `npm run dev` and `npm start` stopped with "The chat database is from a newer version of Local LLM UI (schema 2)" for a database from an unreleased branch that only added a table. You had to run SQL by hand. Now each migration records the lowest app schema that can use the database. The app refuses only an incompatible database, and the error gives the reason ([#314])

## [2.1.1] - 2026-12-17

PR numbers link to GitHub.

Version 2.1.1 fixes the findings of a code audit of the whole app: security, stored chats, the providers, Kiro, MCP tools, and the UI. It adds no new features. The project now has a website.

**Upgrade notes.**

- Run `npm install`. Vite 8.3.8 fixes advisory GHSA-p4f5-76q4-ffq7, which affects a dev server that you open on the network.
- The app now refuses a chat database from a newer app version. If you go back to an older version, restore a copy from `~/.local-llm-ui/data/backups/`.
- `npm start -- --open=false` is now an error. Use `--no-open`.
- Report a security problem with **Security → Report a vulnerability** on GitHub. See [SECURITY.md](SECURITY.md).

### 2026-12

#### Added

- A website for the project at [praveenc.github.io/local-llm-ui](https://praveenc.github.io/local-llm-ui/). It shows a sample chat in the app, the providers, the features, and the install steps, in light and dark. It loads no file from another site. The **Pages** workflow publishes it from `site/` ([#298], [#300])

#### Changed

- The README names the same providers as the website, with OpenRouter first. It no longer names Groq and Bedrock Mantle. Both providers still work, and [Connect a provider](providers.md) still tells how to set them up ([#301])
- The default **Max Tokens** is 6,144. Before, it was 4,096, and long replies stopped too early ([#302])
- In **Quote and Ask**, **Send to Compose** is now **Send to Chat**. It is the primary button, at the right end. **Send to Fork** is next to it ([#302])
- The app now refuses to open a chat database from a newer app version, and says so. Before, an older app opened it with no error ([#305])
- `npm start -- --open=false` now gives an error. Use `--no-open`. Before, the browser opened ([#305])
- OpenRouter models now show a context window and a price from the tokenlens catalog when it has them. Before, they showed the default context window and no price ([#308])
- The page buttons of lists now use the same button styles as the rest of the app ([#310])

#### Fixed

- The chat input removes the attached files and images when you send the message. Before, they stayed in the input until the reply was complete ([#302])
- A request path with `..` segments, such as `/api/anthropic/chat/../../x`, no longer goes to a provider that you turned off. Before, these paths went past the provider gate ([#303])
- Web search results show as links only when their URL is `http` or `https`. Before, a `javascript:` or `data:` URL from a tool showed as a link that you could click ([#303])
- When `LOCAL_LLM_UI_KIRO_CLI` names a file that cannot run, the Kiro error no longer shows the full host path ([#303])
- A chat request with files on a system or assistant message now gets a 400. Before, the server dropped the files and sent an empty message to the provider ([#303])
- A remote MCP URL with `localhost.`, a `*.localhost` name, `[::127.0.0.1]`, or an address in `100.64.0.0/10` is now refused. Before, these hosts passed the check for local addresses ([#304])
- When Ctrl+C or a closed terminal stops the dev server, the local MCP server processes now stop too. Before, they could keep running ([#304])
- An MCP server that always sends a next page of tools now gives an error after 100 pages. Before, the tool listing did not end ([#304])
- A Gemini CLI MCP server with `"httpUrl": null` and a `url` now imports as SSE. Before, it imported as HTTP ([#304])
- The MCP **Check** no longer closes a server that a chat uses while the check runs ([#304])
- The app now starts when `~/.local-llm-ui/data/files/` has a broken link, and a link to another folder no longer makes the app delete files in that folder ([#305])
- Two database backups in the same second no longer fail, and the backup of version 10 is no longer deleted before the backup of version 9 ([#305])
- A Kiro title now replaces the automatic title when the first message has only files ([#305])
- After an import that skips a message, the chat shows the correct message count ([#305])
- Attached files over the size limit now give a "too large" error. Before, the error said "not valid" ([#305])
- A download that stops early no longer leaves the file open on the server ([#305])
- Ollama: the **Off** thinking effort no longer turns thinking on for qwen, deepseek, or r1 models. Each chat turn no longer asks Ollama for the model details again ([#306])
- Bedrock Mantle: the last line of a reply is no longer lost, and the usage now shows the latency. An unknown route gives 404, not a "key required" error ([#306])
- Amazon Bedrock: credential, IAM, and validation errors in a chat now show the clear text, not the raw AWS text. Amazon Nova models now show the family Amazon Nova, not Amazon Titan ([#306])
- A reply with only `<think>` text now shows the no-answer notice. Text at the end of a tool step is no longer lost ([#306])
- OpenRouter: a model list time-out now gives a clear message. A provider error that contains a number such as 4030 no longer shows "blocked (403)" ([#306])
- Web search: a provider that answers with a page that is not JSON now passes the search to the next provider. Before, the search gave no results. Exa results with no highlights now show the page text. The credit message names the dashboard of the correct provider ([#306])
- The model lists of Bedrock Mantle, OpenRouter, LM Studio, and Splash now answer a time-out with a "did not answer in time" message, not a "not connected" or server error ([#306])
- A usage report with no token counts no longer shows 0 tokens ([#306])
- The Kiro session list no longer shows the sessions of the previous account for up to 60 seconds after a sign-out or an account change ([#307])
- An imported Kiro session shows the model that the session uses now. Before, it could show the model from before a change ([#307])
- **Sign out** of Kiro works right after a cancelled or failed sign-in. Before, it said that a sign-in was still running ([#307])
- The server now waits for Kiro CLI to stop when it shuts down ([#307])
- Two quick sends in a new chat now make one chat. Before, they made two chats ([#308])
- **Stop** during the Kiro session check no longer stores or sends the message ([#308])
- An API key with a space or a line break at its end now works in chats. Before, it listed the models but each chat failed ([#308])
- When the model asks two questions at once, the reply now waits until you answer each question. Before, the first answer ended the wait ([#308])
- A failed write of the Kiro session options no longer ends a good reply with an error ([#308])
- A bad Anthropic key now shows a message in the model picker. Before, the picker showed 4 stand-in models that could not reply ([#308])
- OpenRouter `:free` models now show **Free**. Before, they showed a paid price or no price ([#308])
- Models that tokenlens does not know, for example gemma2 and mistral:7b, now use the context window of the app's own table. Before, they showed 128K ([#308])
- A latency of 119.6 s now shows as "2 min 0 s". Before, it showed "1 min 60 s" ([#308])
- An empty **Max tool steps** value now gives the default of 10 steps. Before, it gave 2 ([#308])
- Stored preferences of `null`, or an unknown visual mode, now follow the theme of the OS ([#308])
- A theme or an API key that you save in another tab now applies at once. Before, it applied after a reload ([#308])
- Closing the dialog during a Kiro sign-in now stops the sign-in on the server ([#308])
- **Regenerate** in one chat now works while a resend in another chat waits for its stopped reply ([#308])
- After the first MCP import in an empty **MCP Servers** tab, the import result now stays on screen ([#309])
- In the question panel, ↑ and ↓ now move between checkboxes, and the clock stops at 0:00. Screen readers hear "1 minute" at 60 seconds and "No time" at 0:00. Clearing **Other** no longer moves the focus to its text field ([#309])
- The Splash logo in the model picker and the Cerebras logo now show in dark mode. Before, they were black on a dark background ([#309])
- The MCP tools button now closes its popover while a server check runs. Before, the button was disabled during the check ([#309])
- Cmd/Ctrl+K and `/` now do nothing while a dialog or a popover has the focus. Before, they opened the model picker behind the dialog or moved the focus out of it ([#309])
- A file that you add while a message is sending now stays attached. Before, the send removed it ([#309])
- **Saved Prompts** now says "No prompts match" when the search or the category finds nothing ([#309])
- **Save Prompt** now stays open while it saves ([#309])
- A search in the Kiro sessions list now says that no session matches. Before, the list was blank ([#309])
- In **Preferences**, **Time to answer a question** is now off while **Let the model ask questions** is off ([#309])
- After a failed load, code highlighting now loads again on the next code block. Before, code stayed plain text until a page reload ([#309])
- The MCP documentation link now opens the MCP docs. Before, it opened the MCP Inspector page ([#309])
- The **Saved prompts** popover and the `/` menu now open above the chat input, as the other popovers of the chat input do ([#309])
- In dark mode, small shadows (outline buttons and fields) now use the dark shadow. The Cosmic Night dark theme no longer uses its blue light-mode shadows ([#310])
- Vite is now 8.3.8, which fixes advisory GHSA-p4f5-76q4-ffq7. Before, a dev server that you opened on the network permitted remote code execution ([#311])
- The website now has valid HTML, a main landmark, and labelled navigation, and it lists all 10 providers. With reduced motion, its sample chat shows the final state at once ([#311])
- `make e2e` now works after `make clean`. Before, the browser scenarios started the standalone server with no built app ([#311])

## [2.1.0] - 2026-12-10

PR numbers link to GitHub.

Version 2.1.0 adds Splash, a local inference engine for Apple silicon Macs, as the tenth provider. Splash replies stream with their reasoning, and they can use web search, MCP tools, the thinking effort, images, and PDFs. Splash is local, so the cost of its replies shows **Free**.

**Upgrade notes.**

- Splash needs an Apple silicon Mac, M3 or later. See [Splash](providers.md#splash).
- If you already have `~/.local-llm-ui/providers.json`, Splash is turned off. Turn it on in **Preferences → Providers**.
- The browser copy of your chats from version 1.x still stays as it is. Version 2.0.0 said that 2.1 deletes it. A later version deletes it.

### 2026-12

#### Added

- **Splash** is the tenth provider. Splash is a local inference engine for Apple silicon Macs (M3 or later). Start it with `splash serve --model <model>`. The app connects to port `8000`. Set `SPLASH_PORT` to use another port. If Splash runs with `--api-key`, enter the **Splash API key** in **Preferences → Providers**. Splash is a local provider, so the cost of its replies shows **Free**, as for Ollama and LM Studio. On the first start, **Choose your providers** turns it on with Ollama and LM Studio. If you already have `~/.local-llm-ui/providers.json`, Splash is turned off. Turn it on in **Preferences → Providers**. ([#293])

## [2.0.0] - 2026-12-06

PR numbers link to GitHub.

Version 2.0.0 stores your chats on your computer, not in the browser. Chats, messages, attached files, and saved prompts are now in a SQLite file under `~/.local-llm-ui/data/`, which the local server keeps. They stay after you clear the browser data, and every browser on this computer shows them. On the first start, a one-time screen, **Moving your chats**, copies your chats from the browser.

**Upgrade notes.**

- Run `npm install`. Version 2.0 adds the package `better-sqlite3`. `npm install` gets a prebuilt binary for your computer. When none exists, it builds from source, and the build needs Python and a C++ toolchain. See [npm install cannot build better-sqlite3](troubleshooting.md#npm-install-cannot-build-better-sqlite3).
- The first start after the upgrade imports your chats from `http://localhost:5173`. Open the app at this address, so that the import finds them.
- The browser copy of your chats stays as it is until version 2.1.
- API keys and preferences stay in the browser. Another browser shows your chats, but not your API keys: enter the keys again in that browser.
- Version 1.x cannot read the new storage. A chat that you make in 2.0 does not show in 1.x.

### 2026-12

#### Added

- A one-time import screen, **Moving your chats**. On the first start of 2.0, it copies your chats, messages, attached files, and saved prompts from the browser into the new storage, and shows the progress. If the import fails, it shows the reason, **Retry**, and **Download a backup** ([#290])

#### Changed

- Chats, messages, attached files, and saved prompts are now stored in a SQLite file under `~/.local-llm-ui/data/`. Before, they were in the browser. They stay after you clear the browser data, and every browser on this computer shows them ([#290])

## [1.10.0] - 2026-12-06

PR numbers link to GitHub.

Version 1.10.0 gives the model the tool work of earlier replies, and adds a local server that runs without the dev server. The model now sees the tool calls and tool results of earlier replies in the chat, so it can use an earlier web search or tool result. A reply keeps its order of text and tool steps after a reload. `npm start` runs the built app as a local server on `http://localhost:5173`.

**Upgrade notes.**

- Chats, saved prompts, and preferences do not change, and there is no database change. Old chats open as before. Version 1.9.2 can still open the chats that 1.10.0 saves.
- A chat with tool calls sends more tokens in each request, because the model gets the tool results of the last 2 user turns in full. Older turns send the short results.
- `npm run build` also builds the server in `dist-server/`. Run `npm start` after it. Do not run `npm start` and `npm run dev` at the same time. Both use port 5173, so the second one stops with a message.
- Keep the address `http://localhost:5173`. Your chats and API keys belong to this exact address in the browser. Another port or host name shows an empty app.
- Version 2.0 moves the chats from the browser into a SQLite file under `~/.local-llm-ui/`. It imports them from `http://localhost:5173`, so keep this address until then.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Added

- Run the app with `npm start` after `npm run build`. It is a local server that does not need the dev server. It keeps the address `http://localhost:5173`, so your chats and keys stay. It listens only on your computer, and it refuses a request for another host name. Options: `--port N` and `--no-open`. Do not run it together with `npm run dev` ([#288])

#### Changed

- A reply keeps its order of text and tool steps after a reload. Before, a reopened chat showed all thinking and tool calls first, then all text. A chat from before this version shows as before ([#287])
- `npm run preview` now runs the provider proxies too, so chats work there. Before, it served only the static files ([#288])

#### Fixed

- The model now sees the tool calls and tool results of earlier replies in the chat. Before, it saw only the reply text, so it could not use an earlier web search or tool result. When the request does not have the tool of an earlier step (tools are off, an MCP server is off, or the provider is Bedrock Mantle), that step goes as text. Older chats send the short results that they stored ([#287])

## [1.9.2] - 2026-12-06

PR numbers link to GitHub.

Version 1.9.2 closes the rest of the project audit. Phones get a chat list that closes after a pick, and toasts that no longer cover the header buttons. Failed deletes, failed model lists, and database failures now show an error. Typing and streamed replies re-render less, and the product code is about 770 lines smaller.

**Upgrade notes.**

- Chats, saved prompts, and preferences do not change, and there is no database change. Old chats keep their token totals, but the app no longer updates them.
- A bad Groq or Cerebras API key now shows the provider's error in the model picker. Before, the picker showed a list of old models.
- The MCP server form refuses a URL that is not http or https. The server already refused these URLs.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Fixed

- On a narrow screen, the chat list closes after you pick a chat, start a new chat, or open **Preferences**. Before, the list stayed open over the chat, and the page kept a second, hidden sidebar mounted ([#285])
- A failed delete of a chat shows **Could not delete the chat**. A failed delete of a saved prompt shows **Could not delete the prompt**. The item stays. Before, a failed chat delete showed nothing, and a failed prompt delete closed the dialog as if it worked ([#285])
- Screen readers read the **Max Tokens** and **Max Tool Steps** sliders by their labels. Before, the sliders had no name ([#285])
- The keyboard focus outline uses the solid ring color. Before, it was half transparent and too faint on light themes ([#285])
- A remote MCP server URL must use http or https. The form shows **Only http and https URLs work** for another scheme. Before, the form accepted the URL, and the server refused it later ([#285])
- Groq, Cerebras, and OpenRouter show the provider's message when the model list fails, for example a bad API key. Before, Groq and Cerebras showed a stand-in list of old models, and OpenRouter showed only "Cannot connect to OpenRouter" ([#285])
- Bedrock Mantle keeps the status from the provider. Before, a 400, 404, 429, or 5xx from Mantle became a 500 ([#285])
- **Regenerate**, **Edit**, and **Retry** show a database failure in the chat. A new chat that the database refuses shows **Could not create the chat. Try again.** Before, these failures showed nothing ([#285])
- A Kiro send does not run `kiro-cli --version` and `whoami` while Kiro is already running. Before, each send could wait about 0.4 seconds for them ([#285])
- On a phone, a toast such as **Reply ready** shows below the header. Before, it covered **Open navigation** and **New chat** for a few seconds after each reply ([#285])
- The plain Ollama and LM Studio proxies no longer take the AI SDK routes. Before, a request to an unknown `/api/ollama-aisdk/` or `/api/lmstudio-aisdk/` path went to the model server with a broken path ([#285])

#### Changed

- Typing and a streamed reply no longer re-render all tool and thinking rows, or attach the file drop listeners again. A write to the chat list no longer re-renders the open chat ([#285])
- The app no longer writes the token totals and model list of a chat. No view reads them. Old chats can still have the fields ([#285])

## [1.9.1] - 2026-12-06

PR numbers link to GitHub.

Version 1.9.1 fixes the bugs of an audit of the whole project. The dev server no longer stops after a bad request from any website. Remote MCP server URLs to local and private addresses get the SSRF error. Kiro, the chat, and the context meter get fixes that you can see.

**Upgrade notes.**

- Chats, saved prompts, and preferences do not change, and there is no database change.
- A remote MCP server with a URL to `0.0.0.0`, a `127.x.x.x` address, or a private IPv6 address no longer starts. Use a public URL, or run the server as a local (stdio) server.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Fixed

- The dev server no longer stops when a request comes in for the path `//`, or when the browser stops a chat while it still sends a large body. Before, both made an error that nothing caught, and `npm run dev` ended. Any website that you opened could send the first request ([#283])
- A remote MCP server URL to `0.0.0.0`, to a `127.x.x.x` address other than `127.0.0.1`, to an IPv4-mapped IPv6 address such as `[::ffff:127.0.0.1]`, or to a private IPv6 address now gets the error "[MCP Security] …". Before, these got past the SSRF check ([#283])
- The MCP **Check** route answers 400 "Invalid JSON body" for a bad body. Before, it answered 500, and the error text could show a part of the body, with values from the server's `env` ([#283])
- Ollama chats show "Cannot connect to Ollama. Please ensure Ollama is running on port 11434." when Ollama is not running. Before, the chat showed only "fetch failed" ([#283])
- A Kiro sign-out or status check that cannot start `kiro-cli` shows the error code, for example "could not run (EACCES)", not the full path of the program on your computer ([#283])
- The Mantle and OpenRouter model lists stop after 10 seconds when the provider does not answer. Before, the request could wait with no end ([#283])
- A Kiro question about a command that is longer than 2000 characters says that the command shown is cut. Before, the note never showed, so you could approve a command that you did not see in full ([#283])
- After you sign in to Kiro or sign out in the app, **Folder for new Kiro chats** keeps your folder. Before, it showed the default folder until the next status check ([#283])
- The toast for questions in a chat that is not on screen says **Waiting for your answer**. Before, it said "Kiro is waiting for your answer" also for the `ask_user` questions of other providers ([#283])
- A message that you wrote with `<think>…</think>` in it keeps that text after a reload. Before, the app moved the tag text into a thinking block and did not send it again ([#283])
- Bedrock Mantle models such as `openai.gpt-oss-120b` and `mistral.ministral-3-8b` get the default context window of 128K tokens and no price. Before, they got the 16K window and the price of GPT-3.5 Turbo or Mistral Medium, so the context meter showed "full" too early ([#283])
- Screen readers say which rating of a reply you chose (**Helpful** or **Not helpful** is pressed), and the search field in **Saved Prompts** has a name ([#283])

## [1.9.0] - 2026-12-06

PR numbers link to GitHub.

Version 1.9.0 adds **Instructions**: a system prompt that you write one time and that the model gets in every chat. The box is in **Preferences → Chat**. It starts with default instructions: ask clarifying questions before detailed answers, no preamble, and no em or en dashes.

**Upgrade notes.**

- The default instructions apply also to an existing install. Every chat except Kiro sends them as the system prompt. To change them, or to send none, edit or empty the box in **Preferences → Chat → Instructions**.
- Chats, saved prompts, and other preferences do not change, and there is no database change.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Added

- You can give the model your own instructions for every chat. Type them in **Preferences → Chat → Instructions**. The default instructions tell the model to ask clarifying questions before detailed answers, to give no preamble, and to use no em or en dashes. You and current users get these default instructions. Change them, click **Reset to default** to put them back, or make the box empty to send none. The box takes at most 4000 characters. A change applies to the next message in all chats. Kiro does not get these instructions, because Kiro uses the instructions of its own agent ([#281])

## [1.8.0] - 2026-12-06

PR numbers link to GitHub.

Version 1.8.0 adds questions from the model. In the middle of a reply, the model can ask you 1 to 4 multiple-choice questions in a panel above the chat input. You answer with the mouse or the keyboard, and the model goes on with the same reply. A new **Chat** tab in Preferences has the setting and the time to answer.

**Upgrade notes.**

- **Let the model ask questions** is on by default, also for an existing install. Turn it off in **Preferences → Chat**.
- Chats, saved prompts, and preferences do not change, and there is no database change.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Added

- The model can ask you questions in the middle of a reply. The setting **Preferences → Chat → Let the model ask questions** is on by default. The model then asks 1 to 4 multiple-choice questions in a panel above the chat input, one question at a time, and you can also type your own answer. You can answer with the keyboard only. After **Submit**, the model goes on with the same reply. The reply keeps one line with your answers, also when you open the chat again. The panel shows the time left to answer. If you do not answer in time, the model goes on without your answer; set the time in **Preferences → Chat → Time to answer a question** (default 10 minutes). It works with all providers except Bedrock Mantle and Kiro ([#279])

## [1.7.5] - 2026-12-01

PR numbers link to GitHub.

Version 1.7.5 is a fix release. Web search errors now say what is wrong and what to do. The app reads the error codes of Brave Search, Exa, and Tavily, and gives the wait time or the reset date. Toasts show when all providers fail, and when a fallback hides a rate limit, no quota, or a bad key.

**Upgrade notes.**

- Chats, saved prompts, and preferences do not change, and there is no database change.
- No new packages. `npm install` is not necessary.

### 2026-12

#### Fixed

- Web search errors say what is wrong and what to do. Before, a failed provider showed only an HTTP status, for example `HTTP 402 (NO_MORE_CREDITS: No more credits)`. Now the app reads the error codes of Brave Search, Exa, and Tavily. It tells a rate limit, no credit or quota left, a spending limit, and a bad key apart, and gives the reset date or the wait time. A toast shows when all providers fail. A toast also shows when a fallback answered after a rate limit, no quota, or a bad key, because the search worked and the problem was not visible before ([#275])

## [1.7.4] - 2026-12-01

PR numbers link to GitHub.

Version 1.7.4 is a security fix release. `npm audit` reports 0 vulnerabilities again, after new advisories of 2026-12-01 for cross-spawn (critical), minimatch, ws, and zod 3. The app no longer uses the LM Studio SDK, because it needs zod 3, which has no fix. The LM Studio model list now comes from LM Studio's REST API.

**Upgrade notes.**

- Run `npm install` after you pull this version, so that the fixed packages install and `@lmstudio/sdk` is removed.
- Chats, saved prompts, and preferences do not change, and there is no database change.
- The id of an LM Studio model is now LM Studio's model key. For most models it is the same as before. A chat that used a model with a different key does not find its model: select the model again ([#273]).
- The model picker shows all downloaded LM Studio models only when LM Studio has its REST API (`/api/v1/models`). Without it, the picker shows only the loaded models ([#273]).

### 2026-12

#### Fixed

- `npm audit` reports 0 vulnerabilities. Advisories from 2026-12-01 covered cross-spawn (critical), minimatch, ws, and zod 3 (high). cross-spawn, minimatch, and ws are updated. zod 3 has no fix, so the app no longer uses `@lmstudio/sdk`, which needed it ([#273])

#### Changed

- The LM Studio model list comes from LM Studio's REST API (`/api/v1/models`), not from the LM Studio SDK. The picker still shows all downloaded LLMs with the same names. The model id is now LM Studio's model key. For most models the key is the same as the old id. A chat that used a model whose key is different (for example `qwen3.8-27b-uncensored-mlx` instead of `orcarouter/Qwen3.8-27B-Uncensored-MLX`) does not find its model: select the model again. An LM Studio with no REST API shows only the loaded models ([#273])

## [1.7.3] - 2026-12-01

PR numbers link to GitHub.

Version 1.7.3 is a fix and clean-up release from an audit of the project. The server logs no longer show the request of a failed model call, and the docs give a way to set the AWS Region that works. The other changes do not change what you see: the chat proxies share one stream module, unused code is gone, and the code is about 1,200 lines shorter, and each pull request now runs a **Check** workflow (lint, Prettier, tests, build) ([#264], [#266], [#267], [#268], [#270]).

**Upgrade notes.**

- No action is necessary. Chats, saved prompts, and preferences do not change, and there is no database change.
- To use an AWS Region other than `us-west-2`, set `AWS_REGION` in the shell that runs `npm run dev`. A `.env` file has no effect on the server, and the app no longer reads `VITE_AWS_REGION` ([#265]).
- `npm run test:ui`, `npm run test:coverage`, and `make test-ui` are gone. They needed packages that the project does not install ([#267]).

### 2026-12

#### Fixed

- A failed request to a model provider writes only the error name, the message, and the status code to the terminal that runs `npm run dev`. Before, the log line had the whole error object, and for an Anthropic error that included the system prompt of the chat ([#269])

### 2026-11

#### Fixed

- The docs now give a way to set the AWS Region that works: set `AWS_REGION` in the shell that runs `npm run dev`. Before, the docs and `.env.example` said to put `AWS_REGION` and AWS keys in a `.env` file, but the dev server never read that file, and Bedrock used `us-west-2` with no message. `.env.example` is gone ([#265])

## [1.7.2] - 2026-12-01

PR numbers link to GitHub.

Version 1.7.2 is a fix release for Kiro chats. The steps of a Kiro reply now say what they do: a tool load, a skill load, a read with its file name, and an answer that you chose. The server log says which tool and which answer each Kiro question got. The Kiro guide and the security notes say which Kiro calls ask, from a check of kiro-cli 3.8.0.

**Upgrade notes.**

- No action is necessary. Chats, saved prompts, and preferences do not change, and there is no database change.
- A Kiro step that said **Always allowed** or **Always denied** now says **You chose Always allow** or **You chose Always deny**. Chats from before this version show the new words too ([#247]).
- The terminal line of each answer to a Kiro question now has the option kind and Kiro's tool name. The security rule SEC-17 changes for this ([#248]).

### 2026-11

#### Fixed

- A Kiro step that loads an MCP tool says **Load tool** and the tool name, and its tooltip names the MCP server. A step that loads a skill says **Use skill** and the skill name. A different Kiro step with no name says **Tool**. The line above the answer counts these steps as tool loads and skill loads, and while a load runs, the line says **Load tool** or **Use skill** and the name. Before, these steps said **other** and showed a raw id, for example `tool::<server>::<tool>`, so a load looked like a second copy of the tool call ([#247])
- A Kiro step that reads or writes a file shows only the file name, also in its tooltip. Before, the step cut the end of the long path, so the file name did not show, and the step showed the home folder and Kiro's session ids ([#247])
- After you click **Always allow** or **Always deny** on a Kiro question, the step says **You chose Always allow** or **You chose Always deny**. The tooltip and the opened step say "Kiro keeps this rule. It may not cover other commands or tools." Before, the step said **Always allowed** or **Always denied**, which looked like a setting of the app ([#247])
- Each answer to a Kiro question writes the option kind and Kiro's tool name in the terminal that runs `npm run dev`, for example `[kiro] permission answer: answered (allow_always, run_command)`. An MCP tool shows Kiro's tool id, for example `mcp_aws_knowledge_mcp_server_aws___search_documentation`, and a skill load shows `disclose_context`. The line never shows the command, a path, or an id. Before, each answer wrote the same line, `[kiro] permission answer: answered`, and you could not tell the lines apart ([#248])

## [1.7.1] - 2026-12-01

PR numbers link to GitHub.

Version 1.7.1 is a fix release. A review of the state machines of the app ([#213]) found races and lost updates, and this release fixes them. The fixes cover the stored chat history (duplicate or deleted messages after **Retry**, **Regenerate**, **Edit**, or **Stop**, and a lost chat name), Preferences in two tabs, Kiro sessions and sign-in, MCP servers and tool calls, and the local model proxies. They also fix the reply display: list numbers, line breaks, and the **Retry** button.

**Upgrade notes.**

- No action is necessary. Chats, saved prompts, and preferences do not change, and there is no database change.
- Each line break in a reply or in your own message now shows as a new line. A model that wraps its text at a fixed width shows short lines ([#240]).
- An MCP tool call that gets no answer now ends after 5 minutes with an error ([#225]).
- A question that has no reply (after **Stop** before any text, or after a reload) shows "Response stopped" or "No reply" and a **Retry** button, except in a Kiro chat ([#239]).
- The Preferences dialog now saves a change while the default provider is not ready. It still refuses a new default provider that is not ready ([#228]).
- A message to a chat that another tab deleted is not sent. The chat shows "This chat was deleted in another tab." ([#229]).

### 2026-11

#### Changed

- The Preferences dialog saves a change of the theme, the display density, an MCP server, or an API key while the default provider is not ready, for example when Kiro is the default and you are signed out. The dialog still refuses a new default provider that is not ready, and the removal of the API key of the default provider. Before, the dialog showed **Not saved** for each change, and the change was lost when you closed the dialog ([#228])

#### Fixed

- **Regenerate**, **Retry**, and **Edit** store the question one time in an imported Kiro chat, and after you click **Stop** while a reply waits for the reply before it. Before, the app deleted from the wrong stored message, and after a reload the question showed two times ([#214])
- **Regenerate** right after **Stop** stores only the new turn. Before, the reply that you stopped could be stored before the new turn ([#214])
- **Send to Fork** copies only the messages that are stored, and a later **Regenerate** in the fork keeps the copied messages. Before, the fork could get a turn that the chat did not show ([#214])
- Two messages that a chat saves at the same time get two different positions. Before, they could get the same position, and a later resend could delete the wrong message ([#215])
- A chat that you delete while its reply runs leaves no stored messages, and the delete waits for a stopped reply that still saves. Before, the reply was stored with no chat ([#215])
- A chat that you renamed keeps its name after you edit its first message or regenerate its first reply. A title from Kiro stays too. Before, the app set the automatic title again ([#216])
- The Preferences dialog keeps a change that you saved in another tab while the dialog was open: an API key, a setting, or a provider that you turned on. Before, the dialog wrote its old values back, and a switch could turn the other provider off again ([#217])
- **Not saved** goes away when you undo the change that caused it. Before, the message stayed ([#217])
- A Kiro session that you open from the **Kiro sessions** list while a message to it is about to send no longer breaks that message. The open says that Kiro is busy, and the message goes on. Before, the open closed the session, and the message failed with a wrong model error ([#223])
- A Kiro message that you send right after **Stop** gets its answer when Kiro does not stop in time. Before, the message failed with "Kiro does not offer the model … any more" ([#223])
- Kiro does not start the prompt when you close the tab or click **Stop** while the app checks Kiro CLI. Before, Kiro ran the whole prompt with no reader: tools ran and credits were spent ([#223])
- The app lets go of the Kiro session after each message, also after an error, a model that Kiro no longer offers, or a **Stop** before the reply. Before, the terminal could not continue the session until Kiro CLI stopped after 10 minutes without use ([#223])
- A Kiro reply always runs on the model that its message asked for. When a second tab changes the model of the same chat at the same time, the first tab gets "Kiro is still answering in this chat". Before, the reply of the first tab could run on the model of the second tab ([#223])
- After you sign in to Kiro or sign out, the Kiro row and the chats use the new state at once. Before, a status check that started before the change could show the old state, and the server kept it for up to 30 s ([#224])
- After you change the Kiro account, the model picker shows the models of the new account. Before, it could show the models of the previous account for up to 1 hour ([#224])
- The **Kiro sessions** list shows a session that Kiro reported just before. Before, a list that you opened while an older list loaded did not show the new session ([#224])
- A change to the settings of an MCP server, or a slow tool list in a second chat, does not stop a tool call that runs. The old server stops when the chat ends. Before, the app closed the server during the call, and the call failed with "Connection closed" ([#225])
- A restart of the dev server stops the MCP servers that the app started. Before, each restart left one more copy of each local MCP server process ([#225])
- An MCP tool call that gets no answer ends after 5 minutes with the error "The tool did not answer in 5 minutes." Before, the tool showed **Running…** until you clicked **Stop** ([#225])
- An MCP server that you turn on while a reply streams stays on when the reply ends. Before, the app stopped that server at the end of the reply, and the next chat started it again ([#225])
- A message that you send while a chat still loads goes to the model with the earlier messages of the chat. If the app cannot read the earlier messages, it shows an error and sends nothing. Before, the model got only the new message and answered with no context ([#226])
- A model that you pick while the model lists load stays selected. Before, the default model of the new chat replaced your pick when the slow list finished ([#227])
- A new or changed API key loads again only the model list of its own provider. Before, the lists of all providers (Ollama, LM Studio, Amazon Bedrock, and Kiro) showed **Checking…** and loaded again, and this could start Kiro CLI ([#227])
- Two browser tabs that change two different MCP servers, or the thinking effort of two different providers, keep both changes. A server that you remove stays removed. Before, the tab that saved last wrote the whole list and removed the change of the other tab ([#228])
- A stopped reply shows each tool that still ran as failed. Before, the tool row showed **Running…** until you left the chat when the app could not save the reply so far ([#229])
- A reply that the app stores in full shows as complete when you click **Stop** at its end, and its rating saves. Before, the chat showed **Response stopped**, the **Reply ready** toast did not show, and a rating after a quick new message showed "Could not save feedback" ([#229])
- A Kiro reply that you stop shows no **Reply failed** toast. Before, a failed read of the chat after the **Stop** also showed that toast ([#229])
- A message to a chat that another tab deleted does not go to the model. The chat shows "This chat was deleted in another tab." Before, the request went to the provider and used tokens, and the app stored nothing and showed no sign ([#229])
- When you open another chat while a new chat, a fork, or a Kiro session import is not ready yet, the app keeps the chat that you opened. The new chat replies in the background and shows in the sidebar. Before, the view went back to the new, forked, or imported chat when it was ready ([#230])
- After **Stop**, a second click on **Regenerate**, **Retry**, **Edit**, or **Send to Fork** during the short wait for the stopped reply does nothing. If you open another chat during the wait, that chat does not change, and the resend continues in the background. Before, a second click could resend again and delete the new question, and the other chat could show the history of the first chat ([#230])
- **Response stopped** shows after your new question when you stop a reply before the first text comes. Before, it showed under the previous answer, as if that answer was stopped ([#231])
- A screen reader says "Response stopped" after you stop a reply, and it says nothing about the other chat when you open a different chat during a reply. Before, it said "Response complete" in both cases ([#231])
- In a dialog with unsaved changes, for example **Quote and Ask**, the notice "You have unsaved changes." shows again only after you push **Esc** again. Before, it came back when you deleted your text and typed again ([#231])
- When you turn Kiro off during a sign-in, the app stops the sign-in and does not make Kiro the default. When you sign in from a terminal during a sign-in in the app, the sign-in of the app ends. An old sign-in error does not show again after a later sign-out. Before, the sign-in continued with no **Cancel**, its end made Kiro the default while Kiro was off, and a new **Sign in** could not start until it ended ([#232])
- **Try again** and then **Continue** after a Kiro sign-in error start a new sign-in. The server waits at most 3 seconds for the old sign-in to stop. Before, the two buttons did nothing until the old sign-in ended ([#232])
- When Kiro CLI answers after the app stops waiting, the app closes the Kiro session that it does not use, and it keeps the model and the options that Kiro CLI uses. Before, the session stayed loaded in Kiro CLI, a terminal said that another program had it, and the app showed the old model ([#233])
- Kiro starts after you delete the `~/.local-llm-ui/kiro` folder while the app runs. The app makes the folder again at each start of Kiro CLI. Before, Kiro did not start until you restarted the dev server ([#233])
- The provider choice stays in effect after one short error while the server reads `providers.json`. Before, the server kept the error until a save or a restart, showed the first-run screen again, and let every provider through ([#234])
- **Stop** cancels the Ollama model check that runs before a reply with a thinking effort, and the check ends after 10 seconds. Before, a slow Ollama kept the request open, and **Stop** had no effect ([#234])
- The model list waits 5 seconds before it checks an unreachable LM Studio again, and two requests at the same time share one connection. Before, each refresh ran a new check, and one request could get "Internal server error" instead of "not connected" ([#234])
- A failed OpenRouter model list fetch does not erase a list that is still fresh. Before, a PDF went to the free parser for 60 seconds, and not to the PDF input of the model ([#234])
- Local models (Ollama, LM Studio) show the text of a step before its tool call, and each step starts as answer text. Before, a partial `<think>` tag at the end of a step showed after the tool call, and an unclosed `<think>` made the whole next step show as reasoning ([#234])
- A numbered list in a reply shows the full number for items 10 and up. Before, the first digit of "10." and of larger numbers was cut off. A numbered list has more room for its numbers, and the text moves about 11 px to the right. A list that starts at 100 or more and has fewer than 100 items can still lose the first digit of its numbers ([#239])
- When you stop a reply before any text comes, the chat shows "Response stopped" and a **Retry** button under your question. After a reload, a chat that ends with a question shows "No reply" and **Retry**. Before, the chat showed no button to send the question again, so you had to edit or copy the question ([#239])
- A single line break in a reply, in your own message (Shift+Enter), in a quote, in the thinking text, and in a saved prompt now shows as a new line. Before, the chat showed a single line break as a space, so "one number per line" showed as "1 2 3 4 5", and a message that you typed with Shift+Enter showed on one line. Tables, code blocks, and lines that end with two spaces show as before ([#240])

## [1.7.0] - 2026-11-29

PR numbers link to GitHub.

Version 1.7.0 brings saved prompts into the chat. Type `/` in the message box or click the new **Saved prompts** button to use a prompt, save one of your messages with **Save as prompt**, and import prompts from Markdown or text files. It also shows web search as an icon only, stops duplicate prompts, and spaces the buttons of four dialogs.

**Upgrade notes.**

- No action is necessary. Your saved prompts, chats, and preferences do not change.
- The **+** menu item **Save as prompt** is now **Save text as prompt**. The web search button no longer says **Search** when it is on: it shows a filled circle in the theme color.
- Below a chat input width of 448 px (phones), the right-side toolbar buttons of a chat that is not a Kiro chat move to a second row, because the **Saved prompts** button adds one control.

### 2026-11

#### Added

- Saved prompts in the chat. Type `/` at the start of the message box to open a list of your saved prompts above the chat input. Type more of a name or a category to filter the list. Push the Up and Down arrow keys to select a prompt, and Enter or Tab to put it in the message box, in place of the `/` text. Push Esc to close the list and keep the text ([#171])
- **Saved prompts** button in the chat input toolbar, next to web search and MCP tools. It opens a list of your saved prompts with a search field. Click a prompt to put it after the text in the chat input. **Manage prompts** at the bottom opens the Saved Prompts dialog ([#171])
- **Save as prompt** under each of your messages, next to **Copy** and **Edit**. It is also there in a Kiro chat. The item in the **+** menu of the chat input is now **Save text as prompt** ([#171])
- **Import** in the Saved Prompts dialog. Select one or more Markdown (`.md`, `.markdown`) or text (`.txt`) files, and each file becomes a prompt in the `imported` category. The name is the `title` of the file's front matter, or else the file name. The front matter is not part of the prompt. A file that is only one fenced code block gives the text in the block. The app skips a file of another type, a file larger than 256 KB, a file with no text, and a file with the text of a saved prompt, and the message names each skipped file and the reason. The files stay in the browser: the app does not send them to the server ([#171])

#### Changed

- The web search button shows only the globe icon, as the MCP button. When search is on, the button has a filled circle in the theme color, and its tooltip says **Web search enabled**. Before, the button said **Search**, and the toolbar had less space ([#171])

#### Fixed

- The buttons at the bottom of the View prompt, Save Prompt, Delete prompt, and Delete conversation dialogs touched on a wide screen. They now have space between them. In the View prompt dialog, **Copy** shows its name and is on the left, and **Insert into chat** is the only filled button. The footer button of the View prompt and Saved Prompts dialogs is now **Done**, because the X button is already **Close** ([#172])
- A saved prompt that you insert more than one time is not added again to the chat input. Before, each insert added the same text again ([#171])
- You cannot save the same text as two prompts. The Save Prompt dialog names the saved prompt that has the text, and **Save** is off. Before, each save added a copy ([#171])

## [1.6.0] - 2026-11-29

PR numbers link to GitHub.

Version 1.6.0 lets you choose the providers that the app uses, edit one of your messages and send it again, and show only the free OpenRouter models. It also shows chat errors as cards that look like the toasts, right above the chat input, keeps the instructions for coding agents in one `AGENTS.md`, and fixes the focus ring of fields and buttons in all themes.

**Upgrade notes.**

- The dev server now keeps your choice of providers in `~/.local-llm-ui/providers.json`. The first time that you open the app after the upgrade, the app turns on all providers and writes this file. It does not show the first-run screen, and your API keys, chats, and preferences do not change.
- A provider that a later version adds starts off. Turn it on in **Preferences → Providers**.
- For contributors: `docs/CLAUDE.md` and `.kiro/steering/CLAUDE.md` are gone. The instructions for coding agents are in `AGENTS.md` at the root, and the architecture is in `docs/ARCHITECTURE.md`.

### 2026-11

#### Added

- Edit one of your messages and send it again. Put the pointer on the message, and click the pencil icon under it. **Copy message** is there too. **Send** deletes all the messages below it, and the selected model answers the edited message. Before you send, the editor says how many messages it deletes, because you cannot undo this. The files of the message stay with it. You cannot edit a message in a Kiro chat, because Kiro keeps its own copy of the chat ([#169])
- **Free models only** for OpenRouter. Turn it on under OpenRouter in **Preferences → Providers**, after you add the key. The model picker then lists only OpenRouter's free models: the models whose id ends in `:free`, and **Free Models Router** (`openrouter/free`). The switch applies at once. When you turn it on, a paid OpenRouter model that is selected is dropped, so your next message does not cost money. The model picker also shows a **Free** tag on each free OpenRouter model, and you can type `free` in its search to find them ([#167])
- Choose the providers that the app uses. On the first start, the app shows **Choose your providers**, with Ollama and LM Studio on. Later, use the switch of each provider in **Preferences → Providers**. A provider that is off moves to **Turned off**. It is not in the model picker, the "Connect a model to start" list, or the **Default provider** list. The app does not ask it for models, and the server refuses its routes. The app keeps its API key and your default provider, so they apply again when you turn it on. The dev server stores the choice in `~/.local-llm-ui/providers.json`, so it applies in every browser on the computer. The file has no API keys. If you used an earlier version in this browser, all providers stay on and the app does not show the first-run screen ([#165])

#### Changed

- **Request failed** and **File error** now look like the other toasts, and they show right above the chat input. Before, they were a red box across the top of the chat, and the toasts covered them. Both have **Dismiss**, except the line for a file that the selected model cannot read. That line stays until you remove the file or change the model ([#165])
- The instructions for coding agents are now in one file, `AGENTS.md` at the root of the repository. Claude Code reads it through `CLAUDE.md`, which imports it. Kiro, Codex, Cursor, and Copilot read it directly. It has the commands, the rules, and the checks to do before a change is done. The detailed architecture moved to `docs/ARCHITECTURE.md`. A test checks that each path, command, and SEC rule that `AGENTS.md` names exists. Before, `docs/CLAUDE.md` and `.kiro/steering/CLAUDE.md` were two copies that did not agree (#135) ([#166])
- Text fields and selects show focus with a softer glow, at 15% instead of 50% of the theme's focus color. Their solid 1 px border in the focus color stays and gives the 3:1 contrast that a focus indicator needs ([#162])

#### Fixed

- In Rosé Pine, the focus ring of fields and buttons now has the theme's own color: teal (Pine) in Rosé Pine Dawn, and Rose in the dark variant. Before, it was purple (Iris). In Dawn, the focused border of a field is now easier to see: 3.77:1 against the unfocused border, before 2.34:1 ([#168])
- The keyboard focus ring of buttons and the color theme picker is now solid. Before, it was drawn at half opacity, and in most themes it was below the 3:1 contrast that a focus indicator needs ([#160])
- The chat input shows focus with a solid 1 px line in the theme's focus color and a soft glow, the same as the other fields. Before, the line was at half opacity, below 3:1 in all light themes and in Cosmic Night dark ([#161], [#162])

## [1.5.0] - 2026-11-28

PR numbers link to GitHub.

Version 1.5.0 sends attached files to every provider that can read them and keeps them with the chat, imports MCP servers from other tools, lets a local MCP server be any program, and fixes the issues that a review of the code found.

**Upgrade notes.**

- The browser database moves to schema version 4. It adds the `attachments` table for the bytes of attached files. A chat from 1.4.0 opens with its messages. Keep this in mind before a downgrade to 1.4.0.
- The API keys of Anthropic, OpenRouter, Groq, and Cerebras now live only in the preferences. The first time that the page loads, the app moves a key that is only in its old browser storage entry into the preferences, and removes the old entry.

### 2026-11

#### Added

- Attached files now go to every provider that can read them. Anthropic reads images and PDFs. OpenRouter reads PDFs, and images on models that read images. Ollama and LM Studio read images on models that read images. Groq and Cerebras read text files. Text and code files, for example `.md`, `.csv`, `.json`, or source code, go to all these providers as text in the message. Bedrock Mantle and Kiro take no files. Before, only Amazon Bedrock got the files, and the other providers dropped them with no message (#100) ([#151])
- The chat input refuses a file that the selected model cannot read, or that goes over a limit, and says why, for example "Groq models read text files only. report.pdf is a PDF.". The limits for each message are 4.5 MB a file, 20 images, 5 other files, and 7.5 MB in total. When you change to a model that cannot read the files in the chat input, the send button is off, and a line names the files. **Add photos or files** shows only for a model that reads files ([#151])
- Attached files stay with the chat. The app keeps each file in your browser, so the file is still there after a reload, and the model gets it again on later turns, after **Regenerate**, and in a fork from **Send to Fork**. When the files are too large to send again in one request, the app sends the oldest ones as a line with their name, and a line under the reply says, for example, **1 earlier file was not sent again**. The app keeps at most 500 MB of data. When it cannot keep a file, it saves the message without that file, and the file says **File not kept**. Before, the app kept only the file names, so the files were gone after a reload, and **Regenerate** and **Send to Fork** sent the message without them (#102) ([#143])
- Your message shows its files above the text. An image shows as a thumbnail that opens full size in a new tab. Each other file shows its name, its type, and its size. Before, the transcript did not show the files (#101) ([#143])
- **Import** for MCP servers: **Preferences → MCP Servers** reads the MCP config files of Kiro, Pi, Claude Code, Cursor, Claude Desktop, Gemini CLI, Devin Desktop, and Windsurf. When the files have servers that the app does not have, the tab shows a line, for example "3 servers in Kiro and Pi are not in this app", with **Import** and **Not now**. **Import** lists the servers by tool, with **Select all** and **Import N servers**. A server that two tools have shows once, with "Found in Kiro and Pi". A server that the app has shows **Already added**. A server that the app cannot start shows **Cannot run** and the reason. A row with `${…}` in an environment value, a URL, or a header has a note that says to type the real value after the import. The app adds the servers off. **Not now** hides the line until a new server shows up in the files, and then the line counts only the new servers. The app reads only these files, and the list shows no secret value: the app sends the values of a server to the browser only when you import it ([#145])

#### Changed

- Each chat proxy now checks the chat request before it does anything else. A body that is not valid JSON, or that has a wrong field (for example no model, a model id with control characters, a `tool` role, or no message with text), gets a short `400` JSON error. The server checks the request before it reads an API key, starts the MCP servers of the request, or opens the stream. Before, most proxies used the fields as they came, so a bad body could start MCP servers or end in a raw stream error. OpenRouter keeps its strict model id rule (#125, #126) ([#138])
- `POST /api/kiro/logout` accepts a body of at most 1 KB, and the plain proxies `/api/ollama` and `/api/lmstudio` accept at most 16 KB. A larger body gets `413`. The body limits now count bytes, not characters (#111, #112) ([#138])
- The **Anthropic** group of the model picker now shows the models that your key can use, with Anthropic's names, for example **Claude Opus 5.5**. The app gets the list from the Anthropic Models API through `GET /api/aisdk/models?provider=anthropic`. If the list does not load, the picker shows Claude Fable 5.2, Claude Opus 5.5, Claude Sonnet 5.5, and Claude Haiku 5.5. Before, the app showed a fixed list of older models, for example Claude Sonnet 4.5 (#107) ([#139])
- Each model list call of `/api/aisdk/models` (Anthropic, Groq, and Cerebras) stops after 10 seconds, and its error text is at most 500 characters, with no API key in it ([#139])
- A local MCP server can now start any program. In **Command**, type a program name that is on `PATH`, for example `github-mcp-server`, or a full path that starts with `/` or `~/`. Before, only `node`, `npx`, `python`, `python3`, `uv`, `uvx`, `docker`, `deno`, `bun`, and `bunx` could start, and a path was refused. A relative path such as `./server` or `bin/server` is still refused, with "Use a program name or a full path that starts with / or ~/". The placeholder and the help text of the field say what to type. A name that the app cannot find says "Command not found: x", and a path that does not go to a program says "x is not a program" ([#140])
- The value fields of **Environment Variables** in **Preferences → MCP Servers** are now password fields, as the header values already were. Before, the values of environment variables, for example an API key, showed as text ([#145])
- The form of **Preferences → MCP Servers** now also refuses an argument with shell characters, for example `;` or `|`, and says "Argument 2 contains characters that the app does not allow". Before, the form accepted it, and the server refused it later, when the app started the server ([#145])

#### Removed

- The Kiro agents (`.kiro/agents/`) and Kiro hooks (`.kiro/hooks/`), and `skills-lock.json`, which pinned the `ai-elements` skill for the agents. `.kiro/` keeps only the steering files in `.kiro/steering/`. `.agents/` is now in `.gitignore`, as `.claude/` and `.pi/` are ([#154])
- The agent folders of Claude Code (`.claude/`) and Pi (`.pi/`). They held old copies of the agents in `.kiro/agents/`, with model ids that no longer exist. Both folders are now in `.gitignore`, so the local settings of these tools stay out of Git ([#152])
- UI code that the app does not use: the `MessageBranch` parts and `MessageToolbar` of the message component, `ModelSelectorDialog`, `ModelSelectorShortcut`, and `ModelSelectorLogoGroup` of the model picker, `PromptInputSpeechButton` with its speech code and `PromptInputCommandSeparator` of the chat input, `PaginationEllipsis`, `TableFooter`, `TableCaption`, the button group component (`src/components/ui/button-group.tsx`), and the unused file `src/components/ui/index.ts`. Nothing changes on screen. `MessageAttachment` and `MessageAttachments` stay for the attachment work (#122, #123) ([#141])
- The direct dependency `@radix-ui/react-use-controllable-state`. Nothing in the app imports it. The Radix packages still install it for their own use (#121) ([#141])

#### Fixed

- A reply that you stop, or that fails, is now saved with the part that came, with **Stopped** or **Failed** under it. It stays after a reload, the model gets it with your next message, and a rating of it saves. A tool that still ran is saved as failed. Before, the reply showed until you left the chat or reloaded the page, and then it was gone (#134) ([#158])
- An empty argument field of a local MCP server now says "Argument 1 is empty. Type a value or remove the field.", and **Check** stays off until you fix it. The app does not start a server with an empty argument. The first two fields now show "for example -y" and "for example package-name" in grey. Before, the grey `-y` looked like a value, so an empty field went to `npx` as the package to run, and the check showed only "npm error could not determine executable to run" (#155) ([#156])
- On a narrow window (390 px), the controls under the chat input fit on one row. The model name shortens with "…", and **Thinking** shows only the level. When more controls show, for example web search, they take a second row, and the send button stays on the first. Before, the controls took three rows (#147) ([#157])
- On a narrow window, the tabs of **Preferences** are in two rows, so each name is fully visible. Before, "Web Search" and "MCP Servers" were cut off (#148) ([#157])
- On a narrow window, each saved prompt in **Saved Prompts** shows its name, its category and date, and its buttons on three lines, and the search field and the category filter are one above the other. Before, **Delete** was off screen until you scrolled the table sideways (#149) ([#157])
- On a narrow window, the **Add Local Server** and **Add Remote Server** buttons of an empty **MCP Servers** tab stay inside their box (#150) ([#157])
- When you open a Kiro session from the sidebar, the app ends the import at Kiro's answer. Before, an update that Kiro sent right after its answer, in the same read, could be added to the imported chat (#142) ([#153])
- Amazon Bedrock gets the name of each document. Before, every document reached the model as `document-1`, `document-2`, so the model could not tell the files apart ([#151])
- An SVG, HEIC, BMP, or TIFF image is refused with a reason. Before, the app sent it to Bedrock as a text document ([#151])
- A message with only files stores no text. Before, the app stored "Please analyze the attached file(s)." as your message. A chat that starts with only files keeps its title until the first message with text ([#151])
- **Regenerate** and **Retry** check that the selected model can send the message before they remove the reply. Before, an only-files message with a model that takes no files, or with a file type that the app no longer sends, lost its turn and sent nothing ([#151])
- For a PDF on OpenRouter, the app always asks for the model's own PDF reader or OpenRouter's free parser. With no choice, OpenRouter uses its paid OCR for some models ([#151])
- The pager of **Saved Prompts** works with the keyboard. Tab goes to **Previous**, to each page number, and to **Next**, with a visible focus ring, and Enter or Space opens the page. A line above the pager says, for example, **Page 2 of 5**, and screen readers hear the current page. At the first and the last page, **Previous** or **Next** is dimmed but keeps the focus. On a touch screen, each button is 44 px. A page change scrolls the list to the top. Before, the page numbers were links with no target, so the keyboard could not reach them (#105) ([#136])
- When you delete the last prompt on the last page of **Saved Prompts**, the list shows the page before it. Before, the list said **No saved prompts** although the other pages had prompts ([#136])
- **Saved Prompts** reads the prompts once, and the category filter comes from the same read. Before, the app read all the prompts a second time only to make the category list (#118) ([#136])
- When you open a different chat, the chat shows only the messages of that chat. An empty chat is empty. Before, an empty chat kept the messages of the chat that you had open before, and a switch to a different chat could show the old messages until the new ones loaded (#98, #99) ([#137])
- A rating (thumbs up or thumbs down) that the app cannot save goes back to its earlier value, and only the error toast shows. When you click several times quickly, the last click wins. Before, a rating that failed stayed on screen, and a rating of a reply that had no saved message said **Feedback saved** (#103, #130) ([#137])
- **Stop** right after **Send to Fork** in **Quote and Ask** now stops the reply of the fork. Before, Stop could go to the original chat, and the reply of the fork continued (#128) ([#137])
- After **Stop** in a Kiro chat, the next message waits, at most 5 seconds, until the stopped reply is saved. Then Kiro gets the correct messages. Before, a message right after Stop could send messages that Kiro already had ([#137])
- After **Regenerate**, the stored totals of the chat (the message count, the tokens, the providers, and the models) come from the messages that are left. Before, they kept the values of the deleted reply (#114) ([#137])
- **Stop**, a reload, or a closed page now also stops the model call on the provider. Before, the server kept the provider call running until the reply ended, so a stopped reply could still use tokens and cost money (#117) ([#138])
- An error in the chat is now at most 500 characters, also the error that comes before a reply starts. Before, a long provider error showed in full. The Bedrock Mantle error for a wrong Region no longer repeats the Region value (#109) ([#138])
- A Bedrock Mantle reply now ends once. Before, the stream sent its end marker twice (#110) ([#138])
- The model list no longer reads the saved preferences from browser storage on each render and each fetch. It uses the preferences that the app already has (#108, #119) ([#139])
- The Ollama and LM Studio model lists always use the app's `/api` routes. Before, a build that was not the development build called `localhost` directly for these two lists only (#113) ([#139])
- The command of a local MCP server is the same in the check and in the start. The app removes spaces around it once and keeps its case. Before, the check changed `NODE` to `node`, and the start then failed ([#140])
- Each provider API key is now in one place: the preferences in your browser. The app moves a key that is only in the older storage of an earlier version into the preferences when the page loads, and then removes the older copy. When the two copies differ, the key in **Preferences** stays. If the browser storage is blocked, the page still loads. Before, the app kept a second copy of the Anthropic, OpenRouter, Groq, and Cerebras keys, and of the Bedrock Mantle key in memory, so a key that you removed in **Preferences** could still be sent with a model list request (#129) ([#144])
- MCP errors no longer show values that can hold a secret. An argument error names the argument number, for example "Argument 2 contains characters that the app does not allow", and an error for a URL that does not parse says "The URL is not valid". Before, these errors showed the whole argument or URL ([#140])

## [1.4.0] - 2026-11-27

PR numbers link to GitHub.

### 2026-11

#### Added

- **Check** button on each server in **Preferences → MCP Servers**: it starts that server, also a server that is off, and shows **Connected · N tools** with the tool names, or the error ([#93])

#### Fixed

- A Kiro tool question now shows the whole command, up to 2,000 characters, as code that keeps its line breaks, wraps on a narrow screen, and scrolls after about 10 lines. Before, the question cut the command at 80 characters and showed backticks as text, so the end of a long command was hidden. When Kiro sends a longer command, a line under it says that only the start shows. While the question is open, the line above the answer says **Waiting for your answer**, so the question shows only once ([#94])
- When `~/.local-llm-ui` or the Kiro work folder is a symlink, for example from a dotfiles manager, the app no longer changes the mode of the linked folder. It still checks that you own it. A folder that the app makes, or a real folder, still gets mode 0700, and the settings file stays 0600 ([#95])
- The Preferences footer now says **Saved** when the folder for new Kiro chats saves, as it does for the other settings ([#95])
- An agent that you make in the terminal now shows in the **Agent** list of a new chat, and in **Default agent**, the next time that you open the list. Before, the list could be up to 1 hour old. The app asks Kiro again at most once a minute ([#96])
- An agent or option pick in a Kiro chat that you have not sent yet now stays after a reload. A pick of a value that Kiro no longer lists is dropped ([#96])
- Content Collection is one value for all Kiro chats of a Kiro CLI process. A new Kiro chat no longer sets it back to the value of an older chat, and the **Options** menu says "Applies to all Kiro chats until Kiro CLI stops." under it ([#96])
- A turn that you make in the terminal now shows in the Kiro chat of the app before your next message. Before each message, and when you open the chat, the app asks Kiro whether the session changed, and adds the new turns first, in Kiro's order. Before, a message that you sent right after a terminal turn could leave that turn out of the chat for good, a reply could be imported twice, and an open showed a terminal turn only after up to 2 minutes, or never for a session outside the window of the **Kiro sessions** menu. The chat says **Checking the Kiro session…** when the check takes more than a moment ([#97])
- A Kiro chat from before 1.3.0 now counts its turns the first time that you open it, so the turns that you make in the terminal after that show in the chat ([#97])
- When Kiro refuses a message, for example with "This session is loaded in another program", the chat now keeps its turn count, so the next open still adds the turns that you made in the terminal ([#97])
- MCP servers that fail say why: the popover and **Check** show, for example, "The server stopped before it answered (exit code 1): npm error code E401 …" or "Command not found: uvx", not "Attempted to send a request from a closed client". A server whose process stops starts again at the next check or chat, a timeout ends the process, and two requests start one process. The app checks the servers when the page loads, when Preferences closes, and when the MCP popover opens, not after each change in the form, and it sends only complete servers. The status route `POST /api/bedrock-aisdk/mcp-status` accepts `closeOthers: true`, and closes servers that are off or that left the list ([#93])
- Clearer **Add MCP server** form: a new server opens with an empty name and the cursor in **Name**, the command placeholder names `uvx`, and help text under **Arguments** and **Environment Variables** says to type one value in each field, with no quotes. The app does not use a shell, so a value that starts and ends with a quote shows a warning ([#92])

## [1.3.0] - 2026-11-26

PR numbers link to GitHub.

### 2026-11

#### Added

- Totals of the whole chat in the context popover: the tokens, the cost, and the Kiro credits of all the replies, from all models, together. Credits have their own line. When some replies have no price, the cost shows the known sum and "N replies have no price data". The context ring now shows for each chat with replies, also with no model selected or after a model change. Its percentage shows only when the last reply came from the selected model; otherwise the chip shows a chart icon and the popover says that the context use shows after the next reply ([#89])
- Toast when a reply ends: **Reply ready** or **Reply failed**. A toast shows also in the open chat. **Kiro is waiting for your answer** shows when a Kiro tool question opens in a chat that you do not look at. Each toast shows the chat title. A toast for a chat that you do not look at also has an **Open** button. A reply that you stop shows no toast. In the sidebar, a chat with a running reply says **Replying…**, and a Kiro chat with a question says **Waiting for your answer**. Each chat can now have its own running reply ([#88])
- Kiro defaults in **Preferences → Providers**: **Folder for new Kiro chats** sets the folder in which new Kiro chats run (the default is `~/.local-llm-ui/kiro`), and **Default agent** sets the agent that new Kiro chats start with. The app keeps the folder on the server, checks it (it must exist, you must own it, and it cannot be your home folder, a system folder, or a settings folder such as `~/.ssh`), and never takes a folder from the chat request. A chat that you already started keeps its folder and its agent. The new route is `POST /api/kiro/settings` ([#87])
- Kiro agent and options in the chat input: the **Agent** button lists the Kiro agents with their descriptions and a search box, and the **Options** menu shows the other Kiro options, for example Autopilot, with Kiro's names and help text. A change applies to the next message, and the values stay with the Kiro session. Select **Supervised** under **Autopilot** to turn Autopilot off for a chat: a file write then asks twice, for the write and for **Review changes**. The chat request has a new `sessionOptions` field, and the server sends only values that Kiro lists ([#86])
- Kiro account credits: the Kiro row in **Preferences → Providers** and the context popover of a Kiro chat show your plan and your credits, for example `Kiro Power · 1,250 of 10,000 credits used · resets 1 Dec`. The app asks Kiro for them with a new `POST /api/kiro/usage` route and keeps them for 5 minutes ([#84])
- Kiro sessions in the sidebar: a **Kiro sessions** section lists the sessions that you made in the terminal, with date groups, the folder name, a Last 7 days, Last 30 days, or All menu, and **Search chats**. A click imports the session with its messages, thinking, tool steps, and credits, and you can continue it in the app or in the terminal. Turn it on in the Kiro row in **Preferences → Providers** ([#83])
- Kiro tool approvals: when Kiro asks to run a shell command or write a file, the step above the answer opens and shows Kiro's own buttons (**Allow**, **Always allow**, **Deny**, **Always deny**, or **Accept changes** and **Reject changes**). The step then says your answer. A denied tool says **Denied** and the summary says "1 denied". **Stop**, a reload, and a 10-minute wait end an open question as **Not answered**. Kiro chats use Kiro's default Autopilot, as in the terminal: reads run without a question, and shell commands and file writes ask ([#82])
- A generic ACP layer in `server/acp/` and a Kiro harness in `server/kiro/`, so that another ACP harness can use the same layer later ([#81])
- Chat with Kiro: a **Kiro** group in the model picker with Kiro's models and credit rates, replies with thinking and tool steps, credits and the context percentage under each reply, a Max thinking level for Kiro models that have it, and Kiro's chat title. Each chat is a Kiro session ([#80])
- One shared Kiro CLI process for all Kiro chats. It starts at the first Kiro request and stops after 10 minutes without use. When the dev server stops, when you push Ctrl+C, or when Kiro CLI crashes, the app stops all the processes that Kiro CLI started, also your MCP servers ([#79])
- Sign in to Kiro from **Preferences → Providers** with AWS Builder ID or IAM Identity Center. The app opens the sign-in page in a new tab and shows the code to compare. **Sign out** is in the same row ([#78])
- Kiro row in **Preferences → Providers**: when Kiro CLI 3 is installed, it shows the account, the sign-in method, and the version, or what to do when Kiro CLI is signed out or too old. **Check again** reads the state again ([#77])

#### Fixed

- The browser console no longer logs "No queryFn was passed" for the Kiro status in development. The model list only reads the status, and it now uses the same query definition as the Kiro status hook, so it never starts a status fetch of its own ([#90])
- A reply no longer moves into the new chat when you click **New chat** or a different chat while it streams. The reply keeps running, and the app saves it in its own chat. You can start a new chat during a reply, and **Stop** stops only the reply of the open chat. **Delete** on a chat with a running reply stops the reply first ([#88])
- The Kiro account credits could show for the wrong account when you changed the account while the app read them. Each read now keeps its own account, and its result is kept only when that account is still the current one ([#87])
- The model picker now lists the group of the selected model's provider first, so a selected Kiro model no longer sits below 92 Amazon Bedrock models. With no model selected, your default provider shows first. The other groups keep their order, also during a search ([#85])
- A web page on a different site could send requests to the `/api` routes: a form post could start a chat with your AWS credentials or API keys, or start an MCP server command. The routes now accept requests only from the app's own pages, and a request with a body must be JSON ([#76])

## [1.2.0] - 2026-11-24

PR numbers link to GitHub.

### 2026-11

#### Added

- Neutral color theme, now the default; Cosmic Night, Cobaltz, and Rosé Pine stay in the theme menu ([#59])
- First-run checklist: when no model is ready, the empty chat lists each provider's status and how to fix it, with a button that opens Preferences ([#59])
- A working local model is picked on first run, with a note saying so; a paid provider is never picked automatically ([#59])
- Model picker groups models by provider and shows each provider's status ([#59])
- Each provider is probed on its own, so fast providers list their models while a slow one shows "Checking..." ([#59])
- Retry and Change model buttons in the chat error alert ([#59])
- Keyboard: `/` focuses the chat input; Cmd+K (Ctrl+K) opens the model picker ([#59])
- Product mark in the sidebar and a favicon; the header shows the open conversation's title ([#59])
- Quote and Ask stays open on Esc or a click outside while it holds unsaved edits, with a "You have unsaved changes." line and a Discard button ([#60])
- Copying a message, code, or an error shows a "Copied" or "Copy failed" toast ([#61])
- System appearance, now the default: the app follows the OS light or dark setting and switches when it changes; the theme menu and Preferences offer System, Light, and Dark ([#62])
- A show and hide button on API key fields, so a pasted key can be checked ([#62])
- Each reply shows its tokens, time, and cost next to the rating buttons, also after a reload ([#63])
- The context indicator says "Near the limit" at 70% and "Almost full" at 90%; its card shows the tokens read from the prompt cache, the reasoning tokens, and the cost of the chat ([#63])
- One line above an answer says what the model did, for example "Thought 6 s · 2 searches · 7 sources · 1 fetch call"; while the reply streams it shows the step that runs now, and a click lists each step ([#65])
- Search and tool steps are saved with the reply, so they stay when you open the chat again ([#65])
- A new chat puts the chat input in the middle of the window, under "What can I help with?"; it moves to the bottom after the first message ([#67])
- Search chats: a filter at the top of the conversation list ([#67])
- A New chat button in the header ([#67])
- A line in the chat shows when the next reply comes from another model ([#67])
- Each chat in the conversation list shows the time of its last message, and a closed date group shows how many chats it has ([#71])
- The conversation list remembers which date groups are open, also after a reload ([#71])
- Rename the open chat from the header: click the title, or the pencil button next to it. Enter or a click outside saves, Esc cancels ([#73])
- UI and UX rules for contributors in `.kiro/steering/ui-ux-guidelines.md` ([#69])

#### Changed

- The conversation list groups chats by the calendar: Today, Yesterday, Previous 7 days, Previous 30 days, and then one group for each month. The group headings are larger and stay at the top of the list while you scroll ([#71])
- Text meets 4.5:1 contrast in every theme ([#59])
- Every theme colours links, the open conversation, and the send button with its own primary colour; status dots show ready, needs a fix, or checking. Neutral takes one teal accent ([#59], [#64])
- The chat input has a border and no shadow or gradient; disabled tools say why they are off ([#59])
- Glass and shimmer effects are gone; with reduced motion on, spinners turn slowly and movement stops, while colour and opacity fades still run ([#59])
- Below 1024 px the sidebar folds into a sheet; touch targets are 44 px below 768 px ([#59])
- Preferences has a fixed height, so the tabs stay in place ([#59])
- Images in replies are no longer loaded, so a reply cannot send chat text to another site; each shows as "[Image blocked]" with its description ([#60])
- Conversation titles in the sidebar are cut at the row width, not at 25 characters ([#60])
- The context usage card opens by click, tap, Enter, or Space, so it also works on touch screens ([#61])
- The header theme button switches to the opposite of what is shown; when that matches the OS, the app goes back to following the OS ([#62])
- The app uses the Inter and JetBrains Mono fonts on every system; they are bundled with the app ([#62])
- Scrollbars are the default width; the thumb keeps the theme's colour at 3:1 contrast ([#62])
- Claude prices are current (copied 2026-11-24) and cover Claude 4.6 to 5.5, the Haiku 5.5 long-prompt price, cache prices, and the Bedrock regional price; a model without a price shows "No price data", not $0.00, and local models show "Free" ([#63])
- Claude 4.6 and later models have a 1M-token context window in the context indicator, on every provider ([#63])
- Replies are easier to read: 15 px text with a 1.65 line height, paragraphs and lists at most 70 characters wide, list bullets outside the text, and headings, code, and tables sized from the reply text; the chat column is 768 px wide ([#64])
- Calmer surfaces: the user's messages, the avatar, inline code, and code blocks no longer take the theme tint; the chat input is closer to the page colour; Neutral body text is 15:1 instead of 18:1; dark themes use thinner font smoothing on macOS ([#64])
- README: the Neutral theme, the System appearance, and the bundled fonts ([#64])
- README: screenshots of the current UI, and the features and labels of this release ([#74])
- The Thinking chip and the tool cards are replaced by the work line; a search step lists the sites of its results, and an MCP step shows the text of its output, not JSON ([#65])
- The web search button says "Search" when it is on ([#65])
- The `motion` package is removed; nothing uses it any more ([#65])
- The model chip in the chat input shows a short name with the inference profile, for example "Claude Haiku 5.5 · Global"; the full name and the provider are in its tooltip ([#67])
- The sticky model badge above the chat, the model line under the product name, and the chat icon on each conversation are removed ([#67])
- Clear chat is removed from the chat input (it did the same as New chat); Save prompt moved into the + menu as "Save as prompt" ([#67])
- The chat input is as wide as the reply column (768 px) ([#67])
- Preferences saves each setting when you change it; typed values (API keys, avatar initials, MCP server fields) save when you stop typing, leave the field, push Enter, or close the dialog. The footer shows "Saved", and one Done button replaces Save and Cancel. Theme changes in Preferences show at once ([#68])
- If a change would remove the API key of the default provider, Preferences does not save it and shows "Not saved" until you select a different default provider ([#68])
- Message action icons (rating, copy, regenerate) are 16 px instead of 12 px ([#68])
- A long reply updates the screen at most once per frame while it streams ([#62])
- Web search is on in each new chat when a search key is set; the globe button turns it off for one chat, and **Search the web by default** in Preferences → Web Search turns the default off. Without a key, the globe button does not show ([#72])
- Ollama models that cannot use tools get no web search or MCP tools; the globe and MCP buttons say "This model cannot use tools" ([#72])
- The chat input is more comfortable: it shows three lines of text in a new chat and two lines in a chat with messages, with 12 px around the text and the toolbar and 4 px between the buttons. It grows to 40% of the window, at most 320 px, before it scrolls. When the chat input is narrower than 768 px, the Thinking button shows only its level ([#70])

#### Fixed

- The conversation list showed only the 50 newest chats, and Search chats did not find older ones; it now shows all chats ([#71])
- A rename moved the chat to Today; it now keeps the date of its last message ([#73])
- Icon buttons and the chat input have accessible names, and screen readers announce when a reply starts and ends ([#59])
- Scrollbar thumbs have 3:1 contrast in every theme and show no light track when macOS shows scroll bars always ([#59])
- Renaming a conversation with a Japanese, Chinese, or Korean input method no longer saves early when Enter confirms a candidate ([#59])
- Conversations in the sidebar open with Tab and Enter, and each options button is named after its conversation ([#60])
- Closing a dialog or sheet returns keyboard focus to what opened it; deleting a conversation moves focus to the next row ([#60])
- Skipped attachments are named with the reason, and the valid files in the same batch are still added ([#61])
- A file dropped outside the chat input no longer opens in the browser and loses the unsent message ([#61])
- Typing a header or variable name in the MCP server form no longer loses focus after each letter; fields, rows, and errors are labelled for screen readers ([#61])
- Pressing Enter in the Save Prompt name field saves the prompt, and an empty name shows its error on the field ([#61])
- The scroll-to-bottom button is named and keeps keyboard focus in the chat when it disappears ([#61])
- In dark mode, form controls, autofill, and the page background before it loads are dark too ([#62])
- Theme previews keep their colours in Windows High Contrast, and the selected theme is outlined ([#62])
- The model picker's search no longer runs under its close button ([#62])
- The app sends a Content Security Policy, a referrer policy, and frame protection, so other sites cannot embed it ([#62])
- The context indicator showed too much: it added up every reply, and each model call in a tool loop sends the whole chat again. It now shows the size of the last model call ([#63])
- Token usage and the context indicator came back empty after a reload or a model change; they now come from the usage stored with each reply ([#63])
- A tool that failed looked like it was still running; it now shows as failed with its error, and a tool that has no result when the reply ends is marked failed ([#65])
- MCP tools said "Searching..." while they ran; they now say "Running…" ([#65])
- A model search with a dot, for example "Haiku 5.5", found nothing ([#67])
- The scroll-to-bottom button covered the text of the chat; it now sits in a strip between the chat and the chat input ([#68])
- On narrow screens the chat input covered the end of the chat when its toolbar took more than one row; the chat now ends above the measured height of the input ([#68])
- A web search that failed on every provider, for example with a rejected key, was not counted as failed in the line above the answer; it now says, for example, "2 searches · 2 failed", also after a reload ([#72])
- The empty Saved Prompts list said to click a bookmark button that is gone; it now says to click + and then Save as prompt ([#70])
- A local (stdio) MCP server that needed more than 1 second to start could fail with "the initialize handshake is not accepted"; the app now waits for the `server/discover` answer, up to the 15 second connection timeout ([#66])
- The microphone button no longer pulses when reduced motion is on ([#68])

## [1.1.0] - 2026-11-12

PR numbers link to GitHub.

### 2026-11

#### Added

- Thumbs up and thumbs down ratings are stored with the message, so they stay after a reload; a second click removes the rating ([#55])
- Thinking effort menu for xAI Grok 4.6 and 4.7 on Bedrock, with Low, Medium, High, and XHigh ([#55])
- LM Studio chat goes through the AI SDK, so web search, MCP tools, and the tool loop work with LM Studio models ([#53])
- Content density setting: Compact uses less space in the chat and the sidebar ([#52])
- Avatar initials next to the user's messages ([#52])
- Save a prompt from the chat input with the bookmark button; insert a saved prompt into the chat input from the Saved Prompts dialog ([#50])
- Theme menu in the header: Cosmic Night, Cobaltz, and Rosé Pine, each in light and dark; code blocks follow the theme ([#44], [#46])
- Web search providers: Brave Search and Exa next to Tavily, with a primary provider and fallback order ([#43])
- Thinking effort selector (Off, Minimal, Low, Medium, High, XHigh) for Bedrock, Mantle, Anthropic, OpenRouter, Groq, and Ollama, with a default per provider in Preferences ([#42])
- Max tool steps setting for replies that use tools; the last step always writes an answer ([#42], [#43])
- Preferences redesigned: Providers, Web Search, MCP Servers, and Display tabs ([#41])
- Quote and Ask: select text in a reply, then send a question to the chat input or to a fork of the conversation ([#39])

#### Changed

- The app no longer sends `temperature` or `top_p`; newer models reject them, and all models use their own defaults ([#38], [#48])
- README rewritten for new users ([#47])
- New chats start with the model last picked in the chat input ([#40])
- `<think>` tag splitting for Ollama and LM Studio is one shared module ([#53])

#### Fixed

- Tool call cards are smaller, and MCP tool cards show the URL or path that the call used ([#56])
- Toasts show at the top center; before, they covered the buttons at the right of the chat input ([#55])
- Stream errors from the Anthropic, Ollama, and LM Studio proxies now show in the chat; before, the reply stopped with no message ([#49])
- A Bedrock error after the stream started no longer stops the dev server ([#45])
- LM Studio model list fallback now runs; Mantle region list has all 12 regions ([#49])

#### Removed

- The copy of the `ai-elements` agent skill in Git (129 files); `npx skills install` restores it from `skills-lock.json` ([#57])
- Optimize Prompt chain (no screen opened it), the `/api/bedrock/chat` handler, and `@aws-sdk/client-bedrock-runtime` ([#49])
- `APIService`, `checkConnection()` in all services, the LM Studio model loading endpoints, Cloudscape leftovers, and unused modules and packages ([#49])
- Style guide app (`src/styleguide-shadcn/`), unused shadcn primitives, and the beads tracker files ([#51])
- Dependency upgrades: AI SDK 7, React 19.3, Vite 8, TypeScript 6, Vitest 5 ([#37])

### 2026-03 and 2026-04

#### Added

- OpenRouter provider ([#36])
- TanStack Query for provider and model state ([#35])
- MCP servers: stdio, HTTP, and SSE transports, configured in Preferences; MCP tools status in the chat input ([#28], [#29])
- Active model badge above the conversation ([#27])
- Claude Code project setup: agents, hooks, and steering ([#32])

#### Fixed

- Security hardening for MCP servers: command allowlist, safe environment, SSRF checks, body size limits, CORS, token cap ([#30])
- Groq model list from the Groq API ([#31])
- Code block copy and download buttons ([#33]); Safari file upload button ([#34])

### 2025-12 and 2026-01

#### Added

- Anthropic provider through the AI SDK ([#26])
- Web search with Tavily ([#25])
- Groq and Cerebras providers through the AI SDK ([#16])
- Saved prompts with Dexie persistence ([#19])
- Amazon Bedrock and Bedrock Mantle providers; file upload for Bedrock documents and images
- Conversation history in IndexedDB with fork and regenerate

#### Changed

- Ollama chat through the AI SDK provider ([#24])
- Chat UI rebuilt on AI Elements (message, prompt input, reasoning, context) ([#23])
- Cloudscape Design System replaced by shadcn/ui with Radix UI and Tailwind CSS 4 ([#21])

#### Fixed

- Chat input overflow ([#22])

## [1.0.0] - 2025-01-31

### Added

- Initial release of Local LLM UI
- Support for Ollama AI provider
- Support for LM Studio AI provider
- Real-time streaming chat responses
- Model selection and configuration
- Adjustable parameters (temperature, top-p, max tokens)
- New chat functionality (clear current conversation)
- Modern UI built with AWS Cloudscape Design System
- Responsive design for desktop and mobile
- Dark/Light mode support through Cloudscape
- Connection status indicators
- Model settings sidebar
- Help panel with connection information

### Features

- **Provider Support**: Ollama (port 11434) and LM Studio (port 1234)
- **Model Configuration**: Temperature, Top-P, and Max Tokens controls
- **Chat Management**: Create new chats and clear current conversation
- **Real-time Streaming**: See AI responses as they're generated
- **Beautiful UI**: Professional interface using Cloudscape Design System

### Technical

- Built with React 19, TypeScript, and Vite
- Uses AWS Cloudscape Design System for UI components
- Vite proxy for local AI service connections
- TypeScript for type safety
- ESLint for code quality

[#334]: https://github.com/praveenc/local-llm-ui/pull/334
[#333]: https://github.com/praveenc/local-llm-ui/pull/333
[#330]: https://github.com/praveenc/local-llm-ui/pull/330
[#321]: https://github.com/praveenc/local-llm-ui/pull/321
[#320]: https://github.com/praveenc/local-llm-ui/pull/320
[#314]: https://github.com/praveenc/local-llm-ui/pull/314
[#311]: https://github.com/praveenc/local-llm-ui/pull/311
[#310]: https://github.com/praveenc/local-llm-ui/pull/310
[#309]: https://github.com/praveenc/local-llm-ui/pull/309
[#308]: https://github.com/praveenc/local-llm-ui/pull/308
[#307]: https://github.com/praveenc/local-llm-ui/pull/307
[#306]: https://github.com/praveenc/local-llm-ui/pull/306
[#305]: https://github.com/praveenc/local-llm-ui/pull/305
[#304]: https://github.com/praveenc/local-llm-ui/pull/304
[#303]: https://github.com/praveenc/local-llm-ui/pull/303
[#302]: https://github.com/praveenc/local-llm-ui/pull/302
[#301]: https://github.com/praveenc/local-llm-ui/pull/301
[#300]: https://github.com/praveenc/local-llm-ui/pull/300
[#298]: https://github.com/praveenc/local-llm-ui/pull/298
[#293]: https://github.com/praveenc/local-llm-ui/pull/293
[#290]: https://github.com/praveenc/local-llm-ui/pull/290
[#288]: https://github.com/praveenc/local-llm-ui/pull/288
[#287]: https://github.com/praveenc/local-llm-ui/pull/287
[#285]: https://github.com/praveenc/local-llm-ui/pull/285
[#283]: https://github.com/praveenc/local-llm-ui/pull/283
[#281]: https://github.com/praveenc/local-llm-ui/pull/281
[#279]: https://github.com/praveenc/local-llm-ui/pull/279
[#275]: https://github.com/praveenc/local-llm-ui/pull/275
[#273]: https://github.com/praveenc/local-llm-ui/pull/273
[#270]: https://github.com/praveenc/local-llm-ui/pull/270
[#269]: https://github.com/praveenc/local-llm-ui/pull/269
[#268]: https://github.com/praveenc/local-llm-ui/pull/268
[#267]: https://github.com/praveenc/local-llm-ui/pull/267
[#266]: https://github.com/praveenc/local-llm-ui/pull/266
[#265]: https://github.com/praveenc/local-llm-ui/pull/265
[#264]: https://github.com/praveenc/local-llm-ui/pull/264
[#248]: https://github.com/praveenc/local-llm-ui/pull/248
[#247]: https://github.com/praveenc/local-llm-ui/pull/247
[#240]: https://github.com/praveenc/local-llm-ui/pull/240
[#239]: https://github.com/praveenc/local-llm-ui/pull/239
[#234]: https://github.com/praveenc/local-llm-ui/pull/234
[#233]: https://github.com/praveenc/local-llm-ui/pull/233
[#232]: https://github.com/praveenc/local-llm-ui/pull/232
[#231]: https://github.com/praveenc/local-llm-ui/pull/231
[#230]: https://github.com/praveenc/local-llm-ui/pull/230
[#229]: https://github.com/praveenc/local-llm-ui/pull/229
[#228]: https://github.com/praveenc/local-llm-ui/pull/228
[#227]: https://github.com/praveenc/local-llm-ui/pull/227
[#226]: https://github.com/praveenc/local-llm-ui/pull/226
[#225]: https://github.com/praveenc/local-llm-ui/pull/225
[#224]: https://github.com/praveenc/local-llm-ui/pull/224
[#223]: https://github.com/praveenc/local-llm-ui/pull/223
[#217]: https://github.com/praveenc/local-llm-ui/pull/217
[#216]: https://github.com/praveenc/local-llm-ui/pull/216
[#215]: https://github.com/praveenc/local-llm-ui/pull/215
[#214]: https://github.com/praveenc/local-llm-ui/pull/214
[#213]: https://github.com/praveenc/local-llm-ui/issues/213
[#172]: https://github.com/praveenc/local-llm-ui/pull/172
[#171]: https://github.com/praveenc/local-llm-ui/pull/171
[#169]: https://github.com/praveenc/local-llm-ui/pull/169
[#168]: https://github.com/praveenc/local-llm-ui/pull/168
[#167]: https://github.com/praveenc/local-llm-ui/pull/167
[#166]: https://github.com/praveenc/local-llm-ui/pull/166
[#165]: https://github.com/praveenc/local-llm-ui/pull/165
[#162]: https://github.com/praveenc/local-llm-ui/pull/162
[#161]: https://github.com/praveenc/local-llm-ui/pull/161
[#160]: https://github.com/praveenc/local-llm-ui/pull/160
[#158]: https://github.com/praveenc/local-llm-ui/pull/158
[#157]: https://github.com/praveenc/local-llm-ui/pull/157
[#156]: https://github.com/praveenc/local-llm-ui/pull/156
[#154]: https://github.com/praveenc/local-llm-ui/pull/154
[#153]: https://github.com/praveenc/local-llm-ui/pull/153
[#152]: https://github.com/praveenc/local-llm-ui/pull/152
[#151]: https://github.com/praveenc/local-llm-ui/pull/151
[#145]: https://github.com/praveenc/local-llm-ui/pull/145
[#144]: https://github.com/praveenc/local-llm-ui/pull/144
[#143]: https://github.com/praveenc/local-llm-ui/pull/143
[#141]: https://github.com/praveenc/local-llm-ui/pull/141
[#140]: https://github.com/praveenc/local-llm-ui/pull/140
[#139]: https://github.com/praveenc/local-llm-ui/pull/139
[#138]: https://github.com/praveenc/local-llm-ui/pull/138
[#137]: https://github.com/praveenc/local-llm-ui/pull/137
[#136]: https://github.com/praveenc/local-llm-ui/pull/136
[#97]: https://github.com/praveenc/local-llm-ui/pull/97
[#96]: https://github.com/praveenc/local-llm-ui/pull/96
[#95]: https://github.com/praveenc/local-llm-ui/pull/95
[#94]: https://github.com/praveenc/local-llm-ui/pull/94
[#93]: https://github.com/praveenc/local-llm-ui/pull/93
[#92]: https://github.com/praveenc/local-llm-ui/pull/92
[#90]: https://github.com/praveenc/local-llm-ui/pull/90
[#89]: https://github.com/praveenc/local-llm-ui/pull/89
[#88]: https://github.com/praveenc/local-llm-ui/pull/88
[#87]: https://github.com/praveenc/local-llm-ui/pull/87
[#86]: https://github.com/praveenc/local-llm-ui/pull/86
[#85]: https://github.com/praveenc/local-llm-ui/pull/85
[#84]: https://github.com/praveenc/local-llm-ui/pull/84
[#83]: https://github.com/praveenc/local-llm-ui/pull/83
[#82]: https://github.com/praveenc/local-llm-ui/pull/82
[#81]: https://github.com/praveenc/local-llm-ui/pull/81
[#80]: https://github.com/praveenc/local-llm-ui/pull/80
[#79]: https://github.com/praveenc/local-llm-ui/pull/79
[#78]: https://github.com/praveenc/local-llm-ui/pull/78
[#77]: https://github.com/praveenc/local-llm-ui/pull/77
[#76]: https://github.com/praveenc/local-llm-ui/pull/76
[#74]: https://github.com/praveenc/local-llm-ui/pull/74
[#73]: https://github.com/praveenc/local-llm-ui/pull/73
[#72]: https://github.com/praveenc/local-llm-ui/pull/72
[#71]: https://github.com/praveenc/local-llm-ui/pull/71
[#70]: https://github.com/praveenc/local-llm-ui/pull/70
[#69]: https://github.com/praveenc/local-llm-ui/pull/69
[#68]: https://github.com/praveenc/local-llm-ui/pull/68
[#67]: https://github.com/praveenc/local-llm-ui/pull/67
[#66]: https://github.com/praveenc/local-llm-ui/pull/66
[#65]: https://github.com/praveenc/local-llm-ui/pull/65
[#64]: https://github.com/praveenc/local-llm-ui/pull/64
[#63]: https://github.com/praveenc/local-llm-ui/pull/63
[#62]: https://github.com/praveenc/local-llm-ui/pull/62
[#61]: https://github.com/praveenc/local-llm-ui/pull/61
[#60]: https://github.com/praveenc/local-llm-ui/pull/60
[#59]: https://github.com/praveenc/local-llm-ui/pull/59
[#57]: https://github.com/praveenc/local-llm-ui/pull/57
[#56]: https://github.com/praveenc/local-llm-ui/pull/56
[#55]: https://github.com/praveenc/local-llm-ui/pull/55
[#53]: https://github.com/praveenc/local-llm-ui/pull/53
[#52]: https://github.com/praveenc/local-llm-ui/pull/52
[#51]: https://github.com/praveenc/local-llm-ui/pull/51
[#50]: https://github.com/praveenc/local-llm-ui/pull/50
[#49]: https://github.com/praveenc/local-llm-ui/pull/49
[#48]: https://github.com/praveenc/local-llm-ui/pull/48
[#47]: https://github.com/praveenc/local-llm-ui/pull/47
[#46]: https://github.com/praveenc/local-llm-ui/pull/46
[#45]: https://github.com/praveenc/local-llm-ui/pull/45
[#44]: https://github.com/praveenc/local-llm-ui/pull/44
[#43]: https://github.com/praveenc/local-llm-ui/pull/43
[#42]: https://github.com/praveenc/local-llm-ui/pull/42
[#41]: https://github.com/praveenc/local-llm-ui/pull/41
[#40]: https://github.com/praveenc/local-llm-ui/pull/40
[#39]: https://github.com/praveenc/local-llm-ui/pull/39
[#38]: https://github.com/praveenc/local-llm-ui/pull/38
[#37]: https://github.com/praveenc/local-llm-ui/pull/37
[#36]: https://github.com/praveenc/local-llm-ui/pull/36
[#35]: https://github.com/praveenc/local-llm-ui/pull/35
[#34]: https://github.com/praveenc/local-llm-ui/pull/34
[#33]: https://github.com/praveenc/local-llm-ui/pull/33
[#32]: https://github.com/praveenc/local-llm-ui/pull/32
[#31]: https://github.com/praveenc/local-llm-ui/pull/31
[#30]: https://github.com/praveenc/local-llm-ui/pull/30
[#29]: https://github.com/praveenc/local-llm-ui/pull/29
[#28]: https://github.com/praveenc/local-llm-ui/pull/28
[#27]: https://github.com/praveenc/local-llm-ui/pull/27
[#26]: https://github.com/praveenc/local-llm-ui/pull/26
[#25]: https://github.com/praveenc/local-llm-ui/pull/25
[#24]: https://github.com/praveenc/local-llm-ui/pull/24
[#23]: https://github.com/praveenc/local-llm-ui/pull/23
[#22]: https://github.com/praveenc/local-llm-ui/pull/22
[#21]: https://github.com/praveenc/local-llm-ui/pull/21
[#19]: https://github.com/praveenc/local-llm-ui/pull/19
[#16]: https://github.com/praveenc/local-llm-ui/pull/16
[Unreleased]: https://github.com/praveenc/local-llm-ui/compare/v2.1.3...HEAD
[2.1.3]: https://github.com/praveenc/local-llm-ui/compare/v2.1.2...v2.1.3
[2.1.2]: https://github.com/praveenc/local-llm-ui/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/praveenc/local-llm-ui/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/praveenc/local-llm-ui/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/praveenc/local-llm-ui/compare/v1.10.0...v2.0.0
[1.10.0]: https://github.com/praveenc/local-llm-ui/compare/v1.9.2...v1.10.0
[1.9.2]: https://github.com/praveenc/local-llm-ui/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/praveenc/local-llm-ui/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/praveenc/local-llm-ui/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/praveenc/local-llm-ui/compare/v1.7.5...v1.8.0
[1.7.5]: https://github.com/praveenc/local-llm-ui/compare/v1.7.4...v1.7.5
[1.7.4]: https://github.com/praveenc/local-llm-ui/compare/v1.7.3...v1.7.4
[1.7.3]: https://github.com/praveenc/local-llm-ui/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/praveenc/local-llm-ui/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/praveenc/local-llm-ui/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/praveenc/local-llm-ui/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/praveenc/local-llm-ui/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/praveenc/local-llm-ui/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/praveenc/local-llm-ui/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/praveenc/local-llm-ui/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/praveenc/local-llm-ui/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/praveenc/local-llm-ui/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/praveenc/local-llm-ui/releases/tag/v1.0.0
