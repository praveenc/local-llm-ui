# Local LLM UI

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://reactjs.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff.svg)](https://vitejs.dev/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

Local LLM UI is a chat app for large language models. It runs on your computer and connects to local models (Ollama, LM Studio, Splash), cloud models (OpenRouter, Amazon Bedrock, Anthropic, and more), and the Kiro agent from one window.

Website: [praveenc.github.io/local-llm-ui](https://praveenc.github.io/local-llm-ui/)

![An empty chat with the chat input in the middle and the conversation list grouped by date in the sidebar.](.github/images/home.png)

## Contents

- [Features](#features)
- [Installation](#installation)
- [Upgrade to 2.0](#upgrade-to-20)
- [Documentation](#documentation)
- [Project structure](#project-structure)
- [Technologies](#technologies)
- [License](#license)

## Features

- **One app for many providers:** Chat with local models (Ollama, LM Studio, Splash), cloud models (OpenRouter, Amazon Bedrock, Anthropic, Cerebras), and the Kiro agent. Turn on only the providers that you use. Find each model in one searchable list. When no model is ready, a checklist of the providers tells you what is missing.
- **Kiro agent:** Chat with Kiro through the Kiro CLI on your computer. Pick the agent and the options for each chat, choose the folder for new Kiro chats, and continue the Kiro sessions that you started in the terminal.
- **Streaming answers:** See replies as they stream, and see what the model did before it answered (thinking, web searches, tool calls). Set the thinking effort from Off to XHigh.
- **Usage and cost:** See the tokens, time, and cost of each reply (or the Kiro credits), and how full the context window is.
- **Tools:** Let the model search the web with Brave Search, Exa, or Tavily, and connect [Model Context Protocol](https://modelcontextprotocol.io/) (MCP) servers. A built-in server lets the model read web pages (it needs [uv](https://docs.astral.sh/uv/)). Import the servers that you already set up in other tools. Let the model stop and ask you multiple-choice questions in the chat, then go on with your answers.
- **Instructions:** Write your own instructions once in **Preferences → Chat**. The model gets them in every chat.
- **Documents and images:** Attach images, PDFs, and text files to the models that can read them.
- **Private by default:** Keep all chats on your computer, in a SQLite database in `~/.local-llm-ui/data/`. No account is necessary.
- **Your workflow:** Search and rename chats, write prompts in the app or import them from Markdown or text files (type `/` in the chat input to use one), ask about selected text with **Quote and Ask**, use the keyboard (`/` puts the cursor in the chat input, and Cmd+K on macOS or Ctrl+K opens the model picker), and pick a color theme with a light and a dark variant. On a narrow screen, the chat list closes after you pick a chat, start a new chat, or open **Preferences**.

## Installation

### Requirements

- [Node.js](https://nodejs.org/) 22.12 or later. npm comes with Node.js.
- One model provider. For a free local start, install [Ollama](https://ollama.com).

### Install and start

<p align="center">
  <img
    src="docs/assets/install-demo.svg"
    alt="Terminal session: clone local-llm-ui, install dependencies, and start the dev server at http://localhost:5173"
    width="640"
  />
</p>

1. Get the code and install the dependencies:

   ```bash
   git clone https://github.com/praveenc/local-llm-ui.git
   cd local-llm-ui
   npm install
   ```

2. Start the app:

   ```bash
   npm run dev
   ```

3. Open `http://localhost:5173` in your browser.
4. On the first start, turn on the providers that you use and click **Continue**. To change them later, open **Preferences → Providers**. See [Turn providers on and off](docs/providers.md#turn-providers-on-and-off).
5. Click the model picker in the chat input and select a model.
6. Type a message and push **Enter**.

> [!NOTE]
> Start the app with `npm run dev` or with `npm start` (see below). Both run the provider proxies.

### Run without the dev server

`npm start` runs a small local server. It serves the built app and the same provider proxies, with no Vite development server.

1. Build the app one time, and again after each update:

   ```bash
   npm ci
   npm run build
   ```

2. Start the server:

   ```bash
   npm start
   ```

3. Open `http://localhost:5173`. The server opens it for you when you start it from a terminal.

Keep the address `http://localhost:5173`. The browser keeps your API keys and preferences for one exact address. On another port or host name, you must type them again. The chats are on the server, so each address shows them.

Do not run `npm start` and `npm run dev` at the same time. They use the same port. Only one `npm start` server runs at a time.

Options (put them after `--`, for example `npm start -- --no-open`):

- `--port N`: use port N (1024 to 65535). The app on that port does not show the API keys and preferences of port 5173.
- `--no-open`: do not open the browser.

The server listens only on your computer (`127.0.0.1` and `::1`). Other computers on the network cannot connect.

## Upgrade to 2.0

Version 2.0 moves your chats, their files, and your saved prompts from the browser (IndexedDB) to a SQLite database on your computer, in `~/.local-llm-ui/data/`. Your API keys and preferences stay in the browser.

1. Get the new version and install the dependencies again:

   ```bash
   git pull
   npm install
   ```

   `npm install` gets a prebuilt `better-sqlite3` binary for your computer. If it cannot, see [npm install cannot build better-sqlite3](docs/troubleshooting.md#npm-install-cannot-build-better-sqlite3).

2. Start the app and open the same address as before, for example `http://localhost:5173`.
3. The app shows **Moving your chats** one time, with the number of chats that it moved. Do not close the tab until the chats show.

The import keeps the browser copy of your chats, so a failed import loses nothing. If the import fails, see [The chat import failed](docs/troubleshooting.md#the-chat-import-failed).

The browser keeps chats for each address. If you used more than one address (for example `http://localhost:5173` and `http://127.0.0.1:5173`), open each one time. The app imports the chats of each address into the same database.

## Documentation

| What it covers | Guide |
|---|---|
| Set up Ollama, LM Studio, Splash, Amazon Bedrock, and the providers with an API key. | [Connect a provider](docs/providers.md) |
| Sign in to Kiro, choose the agent, the options, and the folder, answer Kiro's questions, and open Kiro sessions. | [Kiro](docs/kiro.md) |
| Use the chat input, model picker, thinking effort, inference settings, attachments, context window, usage and cost, and more than one chat at a time. | [Chat](docs/chat.md) |
| Turn on web search, let the model ask you questions, set the max tool steps, and add or import MCP servers. | [Tools](docs/tools.md) |
| Find and rename chats, save prompts, and change the theme and display. | [Your workspace](docs/workspace.md) |
| Fix missing models, connection errors, MCP server errors, and other problems. | [Troubleshooting](docs/troubleshooting.md) |
| Commands to build, lint, and test, and how the app works (the server proxies and their routes). | [Development](docs/development.md) |
| How the code works: the provider services, the server proxies, the stored data, and the main hooks. | [Architecture](docs/ARCHITECTURE.md) |
| Commands, rules, and the definition of done for coding agents and contributors. | [AGENTS.md](AGENTS.md) |

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project structure

```text
local-llm-ui/
├── src/
│   ├── components/
│   │   ├── ai-elements/   # Chat UI parts: message, prompt input, model picker, work row, context
│   │   ├── chat/          # Chat container, inference settings, Quote and Ask
│   │   ├── prompts/       # Saved prompts
│   │   ├── sidebar/       # Sidebar, preferences, MCP settings
│   │   └── ui/            # shadcn/ui components
│   ├── db/                # Stored types, and the old IndexedDB schema for the 2.0 import
│   ├── hooks/             # React hooks
│   ├── layout/            # App shell and layout
│   ├── services/          # Provider model lists, conversations, saved prompts
│   └── utils/             # Helper functions; some are shared with server/
├── server/                # Provider proxies (app.ts), the standalone server (main.ts), the ACP harness layer (acp/) and Kiro (kiro/), MCP manager, web search, security
├── bin/                   # The local-llm-ui command (runs the built server)
├── docs/                  # Guides, design notes, and security notes
└── vite.config.ts         # Vite configuration; mounts the /api routes of server/app.ts
```

## Technologies

- [React 19](https://react.dev/), [TypeScript 6](https://www.typescriptlang.org/), and [Vite 8](https://vitejs.dev/)
- [shadcn/ui](https://ui.shadcn.com/) with [Radix UI](https://www.radix-ui.com/) and [Tailwind CSS 4](https://tailwindcss.com/)
- [Vercel AI SDK](https://ai-sdk.dev/) for streaming and tool calls
- [AI SDK MCP client](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools) for MCP servers
- [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) for the chats on your computer, and [Dexie.js](https://dexie.org/) to import the old chats from IndexedDB
- [TanStack Query](https://tanstack.com/query) for provider data
- [Streamdown](https://github.com/vercel/streamdown) and [Shiki](https://shiki.style/) for Markdown and code blocks

## License

This project uses the MIT License. See [LICENSE](LICENSE).

---

<div align="center">
  <sub>Made with ❤️ for the AI community</sub>
</div>
