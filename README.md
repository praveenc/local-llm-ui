# Local LLM UI

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://reactjs.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff.svg)](https://vitejs.dev/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

Local LLM UI is a chat app for large language models. It runs on your computer and connects to local models (Ollama, LM Studio), cloud models (Amazon Bedrock, Anthropic, Groq, and more), and the Kiro agent from one window.

<p align="center">
  <img
    src="docs/assets/install-demo.svg"
    alt="Terminal session: clone local-llm-ui, install dependencies, and start the dev server at http://localhost:5173"
    width="640"
  />
</p>

![An empty chat with the chat input in the middle and the conversation list grouped by date in the sidebar.](.github/images/home.png)

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Connect a provider](#connect-a-provider)
- [Use the app](#use-the-app)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)

## Features

**Models and providers**

- Chat with models from Ollama, LM Studio, Amazon Bedrock, Bedrock Mantle, Anthropic, OpenRouter, Groq, and Cerebras.
- Chat with Kiro through the Kiro CLI on your computer, with Kiro's own models.
- Pick the Kiro agent for each chat, and set the Kiro options, for example turn Autopilot off.
- Choose the folder that new Kiro chats work in, and the agent that new Kiro chats start with.
- Find a model in one searchable list, grouped by provider.
- Start each new chat with the model that you used last.
- See a checklist of the providers when no model is ready. Each row tells you what is missing.

**Answers**

- See replies as they stream.
- Start a new chat while a reply is still running. The reply stays in its own chat, and a toast tells you when it is ready. A reply that ends in the open chat also shows a toast.
- See what the model did before it answered (thinking, web searches, tool calls) in one line above the answer. Click the line to see each step.
- Set the thinking effort, from Off to XHigh (Max for some Kiro models).
- See the tokens, time, and cost of each reply, or the Kiro credits.
- See how full the context window is, with a warning before it fills.

**Tools**

- Let the model search the web with Brave Search, Exa, or Tavily. When a search key is set, web search is on in each new chat.
- Connect external tools with [Model Context Protocol](https://modelcontextprotocol.io/) (MCP) servers. Import the servers that you already set up in Kiro, Pi, Claude Code, and other tools.
- Attach images, PDFs, and text files to the models that can read them. The chat keeps them after a reload.

**Your workflow**

- Keep all chats in your browser (IndexedDB). No account is necessary.
- Find a chat in the conversation list. The list groups the chats by date and shows the time of each chat. The app remembers which groups are open.
- Open a Kiro session that you made in the terminal, and continue it in the app or in the terminal.
- Rename a chat from the header.
- Select text in a reply and ask about it with **Quote and Ask**.
- Save prompts that you use frequently.
- Use the keyboard: `/` puts the cursor in the chat input, and Cmd+K (macOS) or Ctrl+K opens the model picker.
- Pick a color theme (Neutral, Cosmic Night, Cobaltz, or Rosé Pine), each with a light and a dark variant. The app can follow the light or dark setting of your system.

## Quick start

### Requirements

- [Node.js](https://nodejs.org/) 22.12 or later. npm comes with Node.js.
- One model provider. For a free local start, install [Ollama](https://ollama.com).

### Install and start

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
4. Click the model picker in the chat input and select a model.
5. Type a message and push **Enter**.

> [!NOTE]
> Always start the app with `npm run dev`. The provider proxies run inside the Vite development server. `npm run preview` serves only the static files, so chats do not work there.

## Connect a provider

You need at least one provider. Local providers need no API key. Cloud providers need an API key or AWS credentials.

| Provider | Type | What you need |
|---|---|---|
| [Ollama](https://ollama.com) | Local | Ollama on port `11434` and one model |
| [LM Studio](https://lmstudio.ai) | Local | The LM Studio server on port `1234` |
| [Amazon Bedrock](https://aws.amazon.com/bedrock/) | Cloud | AWS credentials on the computer that runs the app |
| Bedrock Mantle | Cloud | A Bedrock API key and an AWS Region |
| [Anthropic](https://console.anthropic.com) | Cloud | An API key |
| [OpenRouter](https://openrouter.ai/settings/keys) | Cloud | An API key |
| [Groq](https://console.groq.com/keys) | Cloud | An API key |
| [Cerebras](https://cloud.cerebras.ai) | Cloud | An API key |
| [Kiro](https://kiro.dev/docs/cli/) | Agent | Kiro CLI 3 on the computer that runs the app, and a Kiro sign-in |

### Ollama

1. Install Ollama from [ollama.com](https://ollama.com).
2. Download a model:

   ```bash
   ollama pull qwen3:8b
   ```

3. Make sure that the model shows in the list:

   ```bash
   ollama list
   ```

### LM Studio

1. Install LM Studio from [lmstudio.ai](https://lmstudio.ai).
2. Download a model in LM Studio.
3. Open the **Developer** tab and click **Start Server**. Make sure that the server uses port `1234`.
4. Optional: In the server settings, turn on **JIT Loading**. LM Studio then loads a model when you select it.

### Amazon Bedrock

The app uses the standard AWS credential chain. Use one of these methods:

- An AWS profile: `export AWS_PROFILE=my-profile`
- The AWS CLI: `aws configure`
- Environment variables: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`

The default Region is `us-west-2`. To use a different Region, set `AWS_REGION`. You can also copy `.env.example` to `.env` and set the values there.

The AWS identity needs these IAM permissions:

- `bedrock:ListInferenceProfiles`
- `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`

If the Bedrock console asks you to request model access, do that for the models that you want to use.

> [!IMPORTANT]
> The app reads AWS credentials on the computer that runs `npm run dev`. If you open the app through a tunnel or from a different computer, set the credentials on the host, not on your desktop.

### Kiro

[Kiro CLI](https://kiro.dev/docs/cli/) 3 gives access to Kiro's agents and models from your computer. The app uses the `kiro-cli` that you use in the terminal. Kiro CLI 2 is not supported.

1. Install Kiro CLI 3. See [the Kiro CLI documentation](https://kiro.dev/docs/cli/).
2. Open **Preferences → Providers**. The **Kiro** row shows **Not signed in**.
3. Click **Sign in**. Select **AWS Builder ID** or **IAM Identity Center**, and click **Continue**. For IAM Identity Center, also type your start URL and the Region.
4. The sign-in page opens in a new browser tab. Make sure that the page shows the same code as the Kiro row, then approve the sign-in.
5. The Kiro row shows **Signed in**, with the account, the sign-in method, and the Kiro CLI version.

The sign-in stops when you click **Cancel**, when you close or reload the page, or after 10 minutes. You can also sign in in a terminal with `kiro-cli login`, then click **Check again**.

If you select Kiro as the default provider while you are signed out, the app opens the sign-in form. Kiro becomes the default provider when that sign-in is complete.

To sign out, click **Sign out** in the Kiro row. This also signs out Kiro CLI in your terminals and in other apps on the same computer.

The app shows the Kiro row only when it finds `kiro-cli`. It looks in these places, in this order:

1. The path in the `LOCAL_LLM_UI_KIRO_CLI` environment variable, for example `LOCAL_LLM_UI_KIRO_CLI=/opt/kiro/kiro-cli npm run dev`.
2. `~/.local/bin/kiro-cli`, the usual install folder.
3. Each folder in `PATH`.

The app runs Kiro CLI on the computer that runs `npm run dev`, as it does with AWS credentials. When you open the app through a tunnel, the sign-in page opens on your desktop, and Kiro CLI on the host gets the sign-in.

#### Chat with Kiro

When you are signed in, the model picker has a **Kiro** group with Kiro's models, for example **Claude Opus 5.5** and **GPT 5.6 Sol**. Put the pointer on a model to see its description and its credit rate, for example **2× credits**.

Kiro is an agent, not only a model. Each chat with Kiro is a Kiro session, the same as a session in the terminal:

- Kiro keeps the history of the session. The app sends only your new message. When a chat has messages that Kiro has not seen (for example replies from a different model), the app sends them once, before your message.
- Kiro works in a folder on your computer. New chats use `~/.local-llm-ui/kiro` unless you choose a different folder. Its tools can read and change files and run commands there. See [Choose the folder and the default agent](#choose-the-folder-and-the-default-agent).
- Kiro asks before it runs some tools. The question shows in the step above the answer. See [Answer Kiro's questions](#answer-kiros-questions).
- Kiro uses its own tools and MCP servers. For a Kiro model, the chat input does not show web search, MCP tools, inference settings, or **Add photos or files**.
- The chat input shows **Agent** and **Options** for Kiro. See [Choose the agent and the options](#choose-the-agent-and-the-options).
- **Regenerate** does not show on Kiro replies, because Kiro cannot remove a reply from its session.
- **Stop** stops the reply and ends an open question. A tool call that has already started can continue to its end.
- When a chat still has its automatic title, Kiro's short title replaces it.

The **Kiro** row in **Preferences → Providers** also shows your Kiro plan and your credits, for example `Kiro Power · 1,250 of 10,000 credits used · resets 1 Dec`. If you use more credits than the limit, the line also shows how many are over, for example `· 250 over the limit`. The app asks Kiro for these numbers and keeps them for 5 minutes. If Kiro does not give them, the line does not show.

The first Kiro reply after a start takes a few seconds more: the app starts Kiro CLI, and Kiro CLI starts your MCP servers. The reply shows **Starting Kiro…** until then. Kiro CLI stops after 10 minutes without use.

**Delete** removes a chat from the app only. The Kiro session stays on disk, and `kiro-cli --resume-picker` can still open it.

Kiro sessions that you made in the terminal can show in the sidebar. See [Kiro sessions](#kiro-sessions). After each reply, the app lets go of the session, so that you can continue it in the terminal. If a terminal holds the session, Kiro refuses the message, and the chat shows Kiro's own text, for example "This session is loaded in another program". Close the session in the terminal, then click **Retry**.

#### Choose the folder and the default agent

When you are signed in, the Kiro row in **Preferences → Providers** has two settings for new chats. Each setting saves when you change it.

**Folder for new Kiro chats**

Kiro's tools read files and run commands in this folder. Kiro asks before it runs a command or writes a file.

1. Click the field and type the full path of a folder, for example `~/projects/demo`. A path that starts with `~/` is a folder in your home folder.
2. Stop typing, push **Enter**, or click outside the field. The setting saves, and the row says **Saved**.
3. To go back to `~/.local-llm-ui/kiro`, click **Use the default**.

The rules for the folder:

- The folder must exist. The app does not make it.
- You must own the folder, and you must be able to write to it.
- The folder cannot be your home folder itself. Choose a folder inside it.
- The folder cannot be a system folder, for example `/etc`, `/usr`, or `/var`, or a folder inside one.
- The folder cannot be inside `~/.kiro`, `~/.aws`, `~/.ssh`, `~/.config`, or `~/.local-llm-ui`, and it cannot hold one of them.
- If a rule fails, the row says **Not saved.** and the reason. The app keeps the folder that it had.

The app keeps the setting in `~/.local-llm-ui/kiro-settings.json` on the computer that runs `npm run dev`, not in your browser. If you delete the folder later, new Kiro chats show a message and ask you to choose a different folder.

The folder is where Kiro starts. It is not a sandbox: Kiro's tools can reach other files, and reads run without a question (see [Answer Kiro's questions](#answer-kiros-questions)).

The folder applies to new chats only. A chat that you already started, and a session that you open from the sidebar, keep the folder of their own Kiro session.

**Default agent**

Click **Default agent**, search the list if you want, and select an agent. The first entry, **Kiro's default**, means that you have no preference.

- A new Kiro chat then starts with this agent. The **Agent** button in the chat input shows it before you send the first message. You can pick a different agent for that chat.
- A chat that you already started, and a session that you open from the sidebar, keep their own agent.
- An agent can have its own rules that run some tools without a question. When you pick an agent, you accept its rules.
- If Kiro no longer lists the agent, the row says "This agent is no longer in Kiro's list." New chats then use Kiro's default.
- An agent that you make in the terminal shows the next time that you open the list.

The app keeps the default agent in your browser.

#### Choose the agent and the options

For a Kiro model, the right side of the chat input shows two controls. A control shows only when Kiro lists it.

- **Agent** shows the agent that the chat uses. Click it to see a list with the name and the description of each agent, and **Current** on the agent that the chat uses. Type in **Search agents** to filter the list. Kiro's default agent is the first one. The list also has the agents that you made for Kiro in the terminal. In a new chat, an agent that you make in the terminal shows the next time that you open the list. The app asks Kiro again at most once a minute. A chat that you already started keeps the list of its own Kiro session. When the name is long, the button cuts it, and the tooltip shows the full name.
- **Options** (the sliders button) opens a menu with the other options of the session. Each option has Kiro's name, Kiro's help text, and its values. **Current** shows on the value that the chat uses. Kiro 3.6 lists these options: Memory reflection, Autopilot, Session messaging, and Content Collection. The options depend on your Kiro CLI version.

The model picker and the thinking button keep their own places. They are not in the **Options** menu.

How a change works:

- A change applies to the next message in the chat. The app sends the change with the message, and Kiro takes it before it answers.
- A new chat starts with Kiro's own values, except Content Collection (see below).
- The agent and the options stay with the Kiro session. After a reload, the chat shows the same values. A session that you open from the sidebar shows its own values.
- A pick that you have not sent yet also stays with the chat after a reload.
- Content Collection is one value for all Kiro chats. A change applies to all Kiro chats until Kiro CLI stops, and the **Options** menu says so under the option. A new chat does not set it back.
- If you change an option in the terminal, the app does not change it back. After the next reply, the chat shows the value that Kiro reports.
- If Kiro does not take a value, the reply fails and the chat shows a short message, for example "Kiro did not change Autopilot. Try again." The app sends only values that Kiro lists.

To turn Autopilot off for a chat, open **Options** and select **Supervised** under **Autopilot**. Supervised is Kiro's name for Autopilot off. See [Answer Kiro's questions](#answer-kiros-questions) for what changes.

An agent can have its own rules that run some tools without a question. This is the same as in the terminal. When you pick an agent, you accept its rules.

#### Answer Kiro's questions

Kiro works as it does in the terminal. Its default agent runs Autopilot, so these rules apply:

- Kiro reads files without a question.
- Kiro asks before it runs a shell command.
- Kiro asks before it writes a file.

When Kiro asks, the step above the answer opens by itself, and the line above the answer says **Waiting for your answer**. If you are in a different chat, a toast tells you that Kiro waits, and **Open** takes you to the question. The question is under the tool line. It says what Kiro wants, for example "Kiro wants to run", and shows the whole command as code. A long command scrolls in its box. If Kiro sends a command that is longer than 2,000 characters, a line under the box says that only the start shows. Under the question are Kiro's own buttons, in Kiro's order. A shell command or a file write shows **Allow**, **Always allow**, **Deny**, and **Always deny**. Click one button to answer. Kiro waits for your answer, and the reply continues after it.

After your answer, the step says what you chose: **Allowed**, **Always allowed**, **Denied**, or **Always denied**. When you deny a tool, the step does not say **Failed**, and the line above the answer says, for example, `1 denied`. A tool that fails for a different reason still says **Failed**.

Some points to know:

- Kiro keeps the **Always** rules, not the app. A rule holds for that Kiro session only. A new chat starts a new session and asks again. A rule can be narrow: **Always allow** for `echo hi` does not cover every command.
- With Autopilot off, a file write asks twice. First Kiro asks for the write. Then it asks **Review changes**, with **Accept changes** and **Reject changes**. Both questions show in the step of the write. To turn Autopilot off for a chat, see [Choose the agent and the options](#choose-the-agent-and-the-options).
- **Stop** ends an open question. The step says **Not answered**, and Kiro counts it as one **Deny**. A reload or a closed page ends the question in the same way, and the app does not save that reply.
- A question that has no answer for 10 minutes also ends. Kiro then gets a **Deny**, and the step says **Not answered**.
- Kiro asks one question at a time in a session.
- If the app cannot send your answer, the step says why, and the buttons work again.

Each answer shows in the chat after a reload.

### Providers with an API key

Anthropic, OpenRouter, Groq, Cerebras, and Bedrock Mantle use an API key:

1. Get a key from the provider (see the links in the table above).
2. In the app, open **Preferences → Providers**.
3. Click **Add key** next to the provider and paste the key.
4. For Bedrock Mantle, also select the Region.

The app keeps the keys in your browser, with your other preferences. Each key is in one place only, so a key that you change or remove in **Preferences** changes everywhere.

For Anthropic, the model picker shows the models that your key can use, with Anthropic's names. The app gets this list from Anthropic. If the app cannot get the list, the picker shows Claude Fable 5.2, Claude Opus 5.5, Claude Sonnet 5.5, and Claude Haiku 5.5.

## Use the app

### Chat input

In a new chat, the chat input is in the middle of the window, below the question **What can I help with?**. After you send the first message, it moves to the bottom.

The chat input has two groups of controls below the text box:

- **Left:** the **+** menu (add photos or files, save the text as a prompt), the model picker, and the thinking effort.
- **Right:** web search (when a search key is set), MCP tools, and inference settings. After the first reply, this group also shows the context usage. For a Kiro model, this group shows **Agent** and **Options** instead of web search, MCP tools, and inference settings. On a narrow window, the word **Agent** is hidden and the button shows only the agent name.

To start a new chat, click **New chat** (the pencil button in the header) or **New Conversation** in the sidebar. You can do this while a reply is running. See [Run more than one chat](#run-more-than-one-chat).

The send button is at the end. While the open chat has a running reply, the send button changes to a stop button. When web search is on, its button says **Search**. When one or more MCP servers are connected, the MCP button shows the number of tools in the theme color.

### Model picker

The model picker groups the models by provider. Type in the search box to filter the list. The group of the selected model's provider shows first. With no model selected, your default provider shows first. If a provider is not available, the picker shows a short hint that tells you how to connect it.

For Amazon Bedrock, the picker shows a short name with the inference profile at the end, for example **Claude Haiku 5.5 · Global**. Put the pointer on the model in the chat input to see its full name and its provider.

When the next reply in a chat comes from a different model, a line in the chat shows the change, for example **Switched to Claude Sonnet 5.5 · US**. Put the pointer on the usage text under a reply to see the model that wrote it.

The app remembers the model that you used last. New chats start with this model, also after a page reload. If the model is not available, the app uses the last model of your default provider. To change the default provider, open **Preferences → Providers**.

### Thinking effort

For models that can think before they answer, a **Thinking** button shows next to the model picker. When the chat input is narrow, the button shows only the level, for example **XHigh**. Click it and select a level:

| Level | What the app sends |
|---|---|
| Default | Nothing. The model uses its own setting. |
| Off | Thinking off. If the model cannot turn thinking off, the app uses its lowest level. |
| Minimal, Low, Medium, High, XHigh | That level. If the model does not have the level, the app uses the nearest level that it has. |
| Max | Only for Kiro models that have it. |

The **Thinking** button shows for these models:

| Provider | Models |
|---|---|
| Amazon Bedrock | Claude 4 and later, OpenAI GPT-5 and later, Amazon Nova 2, xAI Grok 4.6 and later |
| Bedrock Mantle | gpt-oss, Kimi K2 Thinking, Kimi K2.5, DeepSeek V3.x, GLM, Qwen3 32B, Qwen3 Next, Nemotron 3 |
| Anthropic | Claude 4 and later |
| OpenRouter | Claude 4 and later, OpenAI reasoning models |
| Groq | gpt-oss |
| Ollama | Models that Ollama lists with the "thinking" capability (Ollama 0.6 or later) |
| Kiro | Models that Kiro lists with effort levels or a thinking switch. The menu shows only the levels of the model. |

Some models have fewer levels:

- **On/off models** (Qwen3 on Ollama; DeepSeek, GLM, Qwen3, Kimi K2.5, and Nemotron on Mantle): **Off** turns thinking off. All other levels turn it on.
- **gpt-oss** (Ollama and Mantle) and **Kimi K2 Thinking** cannot turn thinking off. For these models, **Off** sends Low.
- **Grok** (Bedrock) always reasons and has only Low, Medium, High, and XHigh. The menu does not show Off or Minimal for it. A provider default of Off or Minimal sends Low.

To set the start level for each provider, open **Preferences → Providers**, select the provider, and set **Default thinking**.

![The Providers tab of Preferences with Ollama selected and its Default thinking menu open.](.github/images/preferences-providers.png)

### What the model did

When a model thinks or uses tools, one line above its answer says what it did, for example `Thought 6 s · 2 searches · 7 sources · 1 fetch call`. While the reply streams, the line shows the step that runs now, for example `Searching "riemann zeros"`. If a tool fails, the line says how many failed.

Click the line to see each step:

- **Thinking:** the thinking text of the model.
- **Web search:** the query, the number of results, the provider, and the sites of the results. Click the search to see each result.
- **MCP tool:** the tool name and its main argument, for example the URL that it fetched. Click the tool to see its output.

The app saves the steps with the chat, so they stay when you open the chat again. It keeps the title, link, and a short part of the text of up to 10 results for each search, and the first 8,000 characters of other tool output. The thinking time is an estimate.

OpenAI models do not return their thinking text. For these models, only the output token count shows that they thought.

### Inference settings

Click the settings button in the chat input to set these values:

- **Max Tokens:** the maximum length of the reply.
- **Max Tool Steps:** the maximum number of model calls in one reply when tools are on. See [Max tool steps](#max-tool-steps).

> [!NOTE]
> The app does not send `temperature` or `top_p` to any model. Each model uses its own default sampling settings. Newer models (for example, Claude Opus 4.7 and later) reject these settings with the error "`temperature` is deprecated for this model". To keep the behavior the same for all models, the app also does not send them to older models.

### Web search

The globe button in the chat input lets the model search the web. Web search and MCP tools work with all providers, also the local ones (Ollama and LM Studio), if the model supports tool calls. If Ollama reports that a model cannot use tools, the app sends no tools to it, and the globe and MCP buttons say **This model cannot use tools**.

You need an API key for one or more of these providers:

| Provider | Free plan | Credit card | Get a key |
|---|---|---|---|
| Brave Search | $5 credit each month, about 1,000 searches | Necessary | [api-dashboard.search.brave.com](https://api-dashboard.search.brave.com/app/keys) |
| Exa | $10 credit each month, about 1,400 searches | Not necessary | [dashboard.exa.ai](https://dashboard.exa.ai/api-keys) |
| Tavily | 1,000 searches each month | Not necessary | [app.tavily.com](https://app.tavily.com) |

Free plans can change. Look at the pricing page of each provider for the current limits.

1. Open **Preferences → Web Search**.
2. Click **Add key** next to a provider and paste the key.
3. Under **Primary provider**, select the provider that the app tries first.
4. Keep **Use the next provider when one fails** on. If the primary provider has no quota, is rate limited, or does not respond, the app tries the next provider that has a key.

![The Web Search tab of Preferences with keys for Brave Search and Exa, and Brave Search as the primary provider.](.github/images/preferences-web-search.png)

The globe button shows only when a provider has a key. Web search is then on in each new chat, and the button says **Search**. To turn web search off for one chat, click the button. The next new chat, or a chat that you open from the sidebar, starts with web search on again. To start each chat with web search off, turn off **Search the web by default** in **Preferences → Web Search**.

Each search and each tool call shows as a step under the line above the answer. See [What the model did](#what-the-model-did).

The model decides how many searches it makes. For a wide question, it often splits the question into several searches, one for each part. To limit this, lower **Max Tool Steps** or ask for one search in your message.

### Max tool steps

With web search or MCP tools on, the model can call tools several times before it answers. Each model call is one step. The last step always writes the answer. Thus the model can use tools in one step less than the limit.

The limit is 2 to 25 steps. The default is 10. If a reply stops before it gives an answer, increase the limit. The app keeps your value after a page reload.

### MCP servers

MCP servers give the model access to external tools. The app supports local servers (stdio) and remote servers (HTTP and SSE).

To add a server:

1. Open **Preferences → MCP Servers**.
2. Click **Local** for a stdio server or **Remote** for an HTTP or SSE server. If you have no servers yet, the buttons are **Add Local Server** and **Add Remote Server**.
3. Fill in the form. A new server opens with the cursor in **Name**. A local server needs these fields:
   - **Command**: the program that starts the server. Type a program name that is on `PATH`, for example `npx`, `uvx`, or `github-mcp-server`. Or type a full path that starts with `/` or `~/`, for example `~/.local/bin/my-server`. A path that starts with `~/` is in your home folder. The app does not accept a relative path such as `./server` or `bin/server`.
   - **Arguments**: one argument in each field, with no quotes. For `npx -y @modelcontextprotocol/server-filesystem ~/notes`, type `-y`, then `@modelcontextprotocol/server-filesystem`, then the full path of the folder. The app does not use a shell, so it does not remove quotes, and it does not expand `~` or `$HOME`. The grey text in an empty field is only an example. Type a value in each field, or remove the field: the app does not start a server with an empty argument.
   - **Environment Variables**: one variable in each row. Type the full value, with no quotes and no `$VAR`. The value field is a password field, so the value does not show on screen.

   A remote server needs a URL and, if necessary, headers. A field whose value starts and ends with a quote shows a warning, because the quotes go to the server as part of the value.

![The MCP Servers tab of Preferences with a local server and the form of a remote HTTP server.](.github/images/preferences-mcp-servers.png)

The MCP button in the chat input shows the connected servers and their tools. A server that cannot start shows the reason, with the last lines of its error output.

The app starts a local server to check it at these times only: when the page loads, when you close Preferences, and when you open the MCP popover. It does not start a server while you type in the form. To check one server, open it in **Preferences → MCP Servers** and click **Check** at the end of its form. The result shows under the button, for example **Connected · 7 tools**, or the error. **Check** also works for a server that is off.

For safety, the app starts a local server with no shell. It blocks shell characters in arguments, blocks private network addresses for remote servers, and does not share your environment variables with servers. A local server can be any program, and it runs with your user rights on the computer that runs `npm run dev`. Add only servers that you trust. Anyone who can open the app can add a server and start it, so share the app only through a tunnel that asks for a sign-in. For more data, see [docs/SECURITY-LEARNINGS.md](docs/SECURITY-LEARNINGS.md).

#### Import servers from other tools

If you already set up MCP servers in other tools, you do not need to type them again. The **MCP Servers** tab reads the MCP config files of these tools, on the computer that runs `npm run dev`:

| Tool | File |
|---|---|
| Kiro | `~/.kiro/settings/mcp.json` |
| Pi | `~/.pi/agent/mcp.json` |
| Claude Code | `~/.claude.json` (only the servers of the file's own `mcpServers` list, not the lists of single projects) |
| Cursor | `~/.cursor/mcp.json` |
| Claude Desktop | `~/.config/Claude/claude_desktop_config.json` on Linux, `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS |
| Gemini CLI | `~/.gemini/settings.json` |
| Devin Desktop | `~/.config/devin/mcp_config.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |

To import servers:

1. Open **Preferences → MCP Servers**. When the files have servers that are not in the app, the tab shows a line, for example "3 servers in Kiro and Pi are not in this app". If you have no servers yet, the line shows in the empty box.
2. Click **Import**. The tab shows the servers, grouped by tool.
3. Select the servers that you want, or click **Select all**. A server that two tools have, with the same command and arguments or the same URL, shows once, with the text "Found in Kiro and Pi".
4. Click **Import N servers**. The app reads the values of the selected servers from the files and adds the servers to the tab.

Some rows have no checkbox:

- **Already added** means that the app has this server. A server that is off counts too.
- **Cannot run** and a reason means that the app cannot start the server. For example, the command is a relative path, an argument has shell characters, or the command or an argument uses `${…}` or `$VAR`. The app does not expand them.

A row can also show a note, for example "1 value uses ${…}. The app passes it as text. Type the real value after the import." This note is for an environment value, a URL, or a header that has `${…}`. Open the server after the import and type the real value.

Some details to know:

- Imported servers are off. Turn on the ones that you want. A server that is off in the other tool is imported off too.
- If the name of a server is the same as the name of a server that the app has, the new name has the tool at the end, for example `github (Kiro)`.
- A file that is larger than 4 MB, or that is not valid JSON, shows "too large" or "could not read" under its tool. The app does not import from it.
- Click **Not now** to hide the line and its **Import** button. The line shows again when a new server shows up in the files. It then counts only the new servers, and **Import** lists all the servers, also the ones that you hid.

The app reads only the files in the table. You cannot type a different path. Before you click **Import N servers**, the app does not send a value of a server to the browser: the list shows the command, the arguments without the values of flags like `--token`, the URL without its query, and only the names of environment variables and headers. After the import, the values are in your browser preferences, like the values of a server that you type. For safety information, see [docs/SECURITY-LEARNINGS.md](docs/SECURITY-LEARNINGS.md).

### Quote and Ask

Use **Quote and Ask** to ask about one part of a reply:

1. Select text in a message. A **Quote and Ask** button shows above the selection.
2. Click the button and type your question.
3. Select where to send it:
   - **Send to Compose** puts the quote and your question in the chat input. You can edit the text before you send it.
   - **Send to Fork** makes a new chat with the messages up to the quoted message. Then it sends your question there. The original chat does not change.

The app sends the quote in a `<quote>` tag, before your question:

```text
<quote>
selected text
</quote>

your question
```

The chat shows the quote as an indented block. **Send to Fork** needs a selected model.

![A reply with selected text and the Quote and Ask button above the selection.](.github/images/chat-quote-and-ask.png)

### Rate a reply

Under each reply, click the thumbs up or thumbs down icon to rate it. The app stores the rating with the message in your browser, so it stays when you open the chat again. Click the same icon again to remove the rating.

### Documents and images

1. Select a model that can read files. See the table below.
2. Click **+** in the chat input, then click **Add photos or files**. You can also drop or paste files in the chat input.
3. Select one or more files.
4. Type your message, or leave it empty, and send it.

Each provider reads these files:

| Provider | Images | PDF | Word and Excel | Text and code files |
|---|---|---|---|---|
| Amazon Bedrock | Yes | Yes | Yes | Yes |
| Anthropic | Yes | Yes | No | Yes |
| OpenRouter | Models that read images | Yes | No | Yes |
| Ollama, LM Studio | Models that read images | No | No | Yes |
| Groq, Cerebras | No | No | No | Yes |
| Bedrock Mantle, Kiro | No | No | No | No |

- **Images** are PNG, JPEG, GIF, or WebP. Convert other images, for example SVG or HEIC, before you add them.
- **Word and Excel** files are DOC, DOCX, XLS, and XLSX.
- **Text and code files** are, for example, TXT, MD, CSV, HTML, JSON, YAML, and source code. For most providers, the app puts the text of the file into your message, so the model reads it as text.
- For a PDF on OpenRouter, the app asks OpenRouter to use the model's own PDF reader, or OpenRouter's free PDF parser when the model has none. It never starts OpenRouter's paid OCR.

The limits for each message are:

- 4.5 MB for each file.
- 20 images and 5 other files.
- 7.5 MB for all the files together.

When a file does not fit the selected model or a limit, the app does not add it. A line under the chat input says why, for example "Groq models read text files only. report.pdf is a PDF.". When **Add photos or files** is not in the **+** menu, the selected model reads no files.

If you change to a model that cannot read the files in the chat input, the send button is off, and a line names the files. Remove the files, or select a different model.

Your message shows its files above the text. An image shows as a thumbnail. Click the thumbnail to open the image full size in a new tab. Each other file shows its name, its type, and its size.

The app keeps the files with the chat in your browser:

- The files stay after a reload.
- The model gets the files of earlier messages again with each new message, as it gets the earlier text. **Regenerate** and **Send to Fork** also keep the files.
- When the files are too large to send again in one request, or the selected model cannot read them, the app sends those earlier files as a line with their name. A line under the reply says, for example, **1 earlier file was not sent again**.
- The app keeps at most 500 MB of data in your browser. When it cannot keep a file, it saves the message without that file, and the file shows **File not kept**.

### Context window

The context indicator in the chat input shows how full the context window of the selected model is. The value is the size of the chat after the last reply, because the model gets the whole chat again with each new message. The indicator shows when the chat has one or more replies, also after you open a saved chat.

- At 70%, the indicator changes color and says **Near the limit**.
- At 90%, it says **Almost full**. A reply can fail when the window is full. Start a new chat.

The indicator shows a percentage only when the last reply came from the selected model. If you select a different model, the indicator shows a chart icon and no percentage, and the popover says **Context use shows after the next reply from this model.** A different model counts the tokens of the chat in its own way, so the app does not guess. If no model is selected, the popover says **Select a model to see the context use.**

For a Kiro chat, the value is the percentage that Kiro reports. Kiro makes the session smaller by itself when it gets full. The popover also shows the plan and the credits of your Kiro account.

Click the indicator to see the totals of the whole chat, from all models: the input and output tokens, the tokens read from the prompt cache, the reasoning tokens, the cost, and the Kiro credits. See [Usage and cost](#usage-and-cost).

### Usage and cost

Under each reply, next to the rating buttons, the app shows the input and output tokens, the time, and the cost of that reply. For example: `1.2K in · 342 out · 2.1 s · $0.0029`. Put the pointer on it to see the exact numbers.

The context popover shows the totals of the whole chat. A chat can have replies from more than one model, for example from Kiro and from Amazon Bedrock. The popover adds up all of them:

- **This chat** shows the input and output tokens of all the replies that count tokens.
- **Cost** shows the sum of the cost of these replies.
- **Credits in this chat** shows the sum of the Kiro credits. The app does not add credits to tokens or to the cost.

The totals come from the replies that the app saves, so they are the same after a reload.

- With tools on, one reply can have several model calls. The tokens and the cost include all of them.
- Local models (Ollama and LM Studio) are free. When all the replies that count tokens come from local models, the popover shows **Free**.
- Kiro counts credits, not tokens. Under a Kiro reply the app shows the credits and the time, for example `0.05 credits · 2.9 s`. The context popover shows the credits of the chat and the credits of your Kiro account.
- If the app has no price for a model, it shows no cost under the reply. If no reply in the chat has a price, the popover shows **No price data**. If some replies have no price, the popover shows the sum of the other replies and, for example, **2 replies have no price data**. If the other replies are all from local models, the popover shows **No price data**, not $0.00.
- Claude prices come from the Anthropic pricing page. For the prices and how the app applies them, see [docs/ANTHROPIC_PRICING.md](docs/ANTHROPIC_PRICING.md). The cost is an estimate. Your provider's bill is the real cost.

### Run more than one chat

A reply belongs to the chat that you sent it from. You do not need to wait for a reply to end:

- Click **New chat**, or click a different chat, while a reply streams. The reply keeps running and the app saves it in its own chat. It does not show in the other chat.
- Send a message in the new chat. Each chat can have one running reply, so several chats can reply at the same time.
- In the sidebar, a chat with a running reply says **Replying…** next to a small spinner. The spinner stops moving when your system asks for reduced motion. A Kiro chat that waits for your answer to a tool question says **Waiting for your answer**.
- Go back to a chat with a running reply to see the reply as it streams. The send button is the stop button there. **Stop** stops only the reply of the open chat.
- Go back after the reply ended to see the saved reply.

A toast shows when a reply ends or fails, in any chat:

- **Reply ready**: the reply ended.
- **Reply failed**: the reply failed.

A third toast, **Kiro is waiting for your answer**, shows when Kiro asks a question about a tool in a chat that is not on screen. A chat is not on screen when you have a different chat open or the browser tab is hidden. In the open chat, the step above the answer already shows the question.

Each toast shows the title of the chat. A toast for a chat that is not on screen also has an **Open** button that opens that chat. A chat has one toast at a time, and a new event of the chat replaces it. The app shows no toast for a reply that you stop. If you miss a toast, the sidebar row still tells you the state.

When you delete a chat with a running reply, the app stops the reply first. A reload or a closed page stops all running replies.

When you stop a reply, or a reply fails, the app saves the part that came, with the word **Stopped** or **Failed** under it. The reply stays after a reload, the model gets it with your next message, and you can rate it or click **Regenerate**. A reply that failed before any text came is not saved. Click **Retry** to send the message again.

### Find a chat

The conversation list groups the chats by the date of their last message: **Today**, **Yesterday**, **Previous 7 days**, **Previous 30 days**, and then one group for each month, for example **October**. A month of an earlier year also shows the year, for example **October 2025**.

Click a group heading to open or close the group. The app remembers which groups are open, also after a page reload. At first, Today, Yesterday, and Previous 7 days are open, and the older groups are closed. A closed group shows how many chats it has. While you scroll, the heading of the group stays at the top of the list.

Each chat shows the time of its last message at the right: the time of day for Today and Yesterday, the day of the week for Previous 7 days, and the date for older chats. Put the pointer on the time to see the full date. Put the pointer on the chat to see the **...** button, with **Rename** and **Delete**.

Type in **Search chats** at the top of the conversation list. The list shows only the chats whose title contains the text, and opens all the groups that have a match. The search also filters the [Kiro sessions](#kiro-sessions). Push **Esc** to clear the search.

### Kiro sessions

If you use Kiro in the terminal, the sidebar can list your Kiro sessions. You can open one in the app and continue it there.

To turn the list on:

1. Open **Preferences → Providers** and sign in to Kiro.
2. In the Kiro row, click **Show** when the app asks "Show your Kiro sessions in the sidebar?". Click **Not now** to keep the list off.
3. To change the choice later, use the switch **Show Kiro sessions in the sidebar** in the same row.

The **Kiro sessions** section is below **Conversations**. It uses the same date groups, and each row also shows the name of the session's folder. Use the menu in the section header to select **Last 7 days** (the default), **Last 30 days**, or **All**. The app keeps your choice. The list updates when you come back to the window and each minute while the page is open. While the section is on, Kiro CLI keeps running for this reason.

The list comes from Kiro, not from files that the app reads. Kiro CLI also lists sessions that tools make for themselves, so some rows can have titles that you did not write. The list hides sessions that were never used. A session that is already in **Conversations** does not show in this section.

To open a session:

1. Click the session. The row says **Importing…** while Kiro sends the session.
2. The chat shows the messages, the thinking, the tool steps, and the credits of each reply. The session moves to **Conversations**. **Agent** and **Options** show the values of the session.
3. Type a message. The chat continues the same Kiro session in its own folder, and Kiro knows the earlier messages.

Some limits apply to an import:

- The app leaves out images, and says how many.
- For a very long session, the app leaves out the oldest turns, and says how many. The limit is 16 MB of imported text for each session. The app keeps the newest turns.
- The app cuts each tool output to 8,000 characters.

To continue a session in both places:

- Before each message that you send in the chat, and when you open the chat, the app asks Kiro whether the session changed. When you made new turns in the terminal, the app adds them at the end first, in Kiro's order, and then sends your message. While the app asks, the chat can say **Checking the Kiro session…**, and while it adds the turns, **Adding the new Kiro turns…**.
- The check when you open a chat runs only while the **Kiro sessions** section is on. The check before a message also runs when the section is off.
- A chat from before 1.3.0 counts its turns the first time that you open it. The app adds the turns that you make in the terminal after that, but not the turns from before that open.
- The terminal can use the session after the app's reply. If the terminal holds the session when you send a message in the app, the chat shows Kiro's text about the other program. Close the session in the terminal and click **Retry**.

**Delete** removes the chat from the app only. Kiro keeps the session and its files, and the session shows in the **Kiro sessions** section again.

### Rename a chat

The app makes the title of a chat from your first message. To change it:

1. Open the chat.
2. Click the title in the header. You can also click **Rename chat** (the pencil button next to it), or use **Rename** in the **...** menu of the chat in the sidebar.
3. Type the new title and push **Enter**. A click outside the field also saves it. Push **Esc** to keep the old title.

An empty title is not saved. A rename does not move the chat to a different date group. A new chat has no title to rename until you send the first message.

### Saved prompts

To save a prompt:

1. Type the prompt in the chat input.
2. Click **+** in the chat input, then click **Save as prompt**.
3. Give the prompt a name and, if you want, a category. Click **Save**.

To use a saved prompt:

1. Click **Saved Prompts** in the sidebar.
2. Find the prompt. You can search by name or content, and filter by category. The list shows 10 prompts on each page. To go to a different page, click **Previous**, **Next**, or a page number below the list. You can also push Tab to go to these buttons, and push Enter or Space.
3. Click the **Insert into chat** button in the row. The prompt text goes into the chat input. If the chat input already has text, the prompt goes after it.

### Themes and display

To change the theme, click the palette button in the header and select a theme. In the same menu, select the appearance:

- **System** (the default): the app uses the light or dark setting of your system, and changes when the system setting changes.
- **Light** or **Dark**: the app always uses that variant.

The sun and moon button next to the palette button changes to the other variant with one click.

You can also select the theme in **Preferences → Display**. The same tab has two more settings:

- **Content density**: **Comfortable** is the default. **Compact** uses less space between messages and in the sidebar.
- **Avatar initials**: one or two letters that show next to your messages. Leave the field empty for no avatar.

![The Display tab of Preferences with the Cobaltz theme selected.](.github/images/preferences-display.png)

| Theme | Light variant | Dark variant | Code colors (light / dark) |
|---|---|---|---|
| Neutral (default) | Light, teal accent | Dark, teal accent | GitHub Light / GitHub Dark |
| Cosmic Night | Light | Dark | One Light / One Dark Pro |
| [Cobaltz](https://github.com/praveenc/cobaltz) | Cobaltz Light, blue accent | Cobaltz, deep cobalt with a gold accent | Cobaltz Light / Cobaltz |
| [Rosé Pine](https://rosepinetheme.com/palette/) | Rosé Pine Dawn, pine accent | Rosé Pine, rose accent | Rosé Pine Dawn / Rosé Pine |

Replies use the Inter font and code uses JetBrains Mono. The app includes both fonts, so they look the same on all systems.

The app loads the syntax highlighter when the first code block shows, not when the page loads.

The app keeps all preferences in your browser. Preferences has no Save button. The footer says **Changes save automatically.** A setting saves when you change it, and the footer then shows **Saved**. A key or other typed text saves when you stop typing, when you go to a different field, or when you push **Enter**. Click **Done** or push **Esc** to close Preferences.

## Troubleshooting

### The model picker shows no models

1. Read the hint for each provider in the model picker. It tells you the cause.
2. Do the check for your provider:
   - **Ollama:** Make sure that Ollama runs and that `ollama list` shows one or more models.
   - **LM Studio:** Make sure that the LM Studio server runs on port `1234`.
   - **Amazon Bedrock:** Make sure that the AWS credentials are set on the computer that runs the app. Make sure that the IAM permissions are correct.
   - **Providers with an API key:** Look at the key in **Preferences → Providers**. A provider without a key cannot be the default provider. If you remove the key of the default provider, Preferences shows **Not saved** until you select a different default provider.

### "Cannot connect" error

1. Make sure that the provider runs on the correct port.
2. Make sure that a firewall does not block the port.
3. For cloud providers, make sure that the API key is correct.

### An MCP server shows an error

The MCP popover and **Check** show the reason, with the last lines of the server's error output. The terminal that runs `npm run dev` shows all of the output, with the server name at the start of each line.

- **`npm error code E401`, `EALLOWREMOTE`, or another npm error:** `npx` could not get the package. Do the same `npx` command in a terminal. If it fails there too, sign in to your npm registry again (`npm login`), or add the environment variable `npm_config_registry` with the value `https://registry.npmjs.org/` to the server.
- **Command not found:** install the program, or make sure that it is on the `PATH` of the terminal that runs `npm run dev`. You can also type the full path of the program, or set `PATH` in the environment variables of the server.
- **x is not a program:** the full path does not go to a file that can run. Make sure that the file exists, that it is not a folder, and that it is executable (`chmod +x`).
- **The server did not answer in 15 s:** the first start of `npx` or `uvx` can take a long time, because it downloads the package. Click **Check** again.
- **The server stopped before it answered:** read the last lines in the message. Often an argument or an environment variable is wrong. Remove quotes from the values.

### The reply stops before the answer

When tools are on, the model can use all its tool steps. Increase **Max Tool Steps** in the inference settings and send the message again.

### The thinking section does not show

1. Make sure that the model is a reasoning model.
2. Make sure that the thinking effort is not **Off**.
3. Remember that OpenAI models do not return their thinking text.

### Other problems

1. Open the browser console and look for errors.
2. Look at the terminal that runs `npm run dev` for server errors.
3. If the problem continues, [open an issue](https://github.com/praveenc/local-llm-ui/issues).

## Development

### Commands

| Command | Action |
|---|---|
| `npm run dev` | Start the development server on port 5173 |
| `npm run build` | Do a type check and make a production build |
| `npm run lint` / `npm run lint:fix` | Run ESLint / fix ESLint problems |
| `npm run format` | Format the code with Prettier |
| `npm run test` / `npm run test:run` | Run the tests in watch mode / one time |
| `make check` | Run lint and the tests with short output |
| `make fix` | Format the code and fix lint problems |

Husky runs ESLint and Prettier on the staged files before each commit. For the contribution rules, see [CONTRIBUTING.md](CONTRIBUTING.md).

### How it works

The React app runs in the browser. Vite middleware in `vite.config.ts` adds server proxies. The proxies keep AWS credentials and SDK calls on the server.

| Route | Target |
|---|---|
| `/api/ollama`, `/api/ollama-aisdk` | Ollama on `localhost:11434` |
| `/api/lmstudio`, `/api/lmstudio-sdk`, `/api/lmstudio-aisdk` | LM Studio on `localhost:1234` |
| `/api/bedrock`, `/api/bedrock-aisdk` | Amazon Bedrock through the AWS SDK |
| `/api/mantle` | Bedrock Mantle |
| `/api/anthropic` | Anthropic |
| `/api/openrouter` | OpenRouter |
| `/api/aisdk` | Groq and Cerebras |
| `/api/kiro` | Kiro CLI on the computer that runs the app: status, sign-in, models, chat, the folder for new chats, and account credits |

The routes accept requests only from the pages of the app. A request from a different website gets the error 403. A request with a body (`POST`, `PUT`, `PATCH`, or `DELETE`) that is not JSON gets the error 415. Scripts and `curl` can still call the routes: they do not send the headers of a browser, but a request with a body must send `Content-Type: application/json`.

### Project structure

```text
local-llm-ui/
├── src/
│   ├── components/
│   │   ├── ai-elements/   # Chat UI parts: message, prompt input, model picker, work row, context
│   │   ├── chat/          # Chat container, inference settings, Quote and Ask
│   │   ├── prompts/       # Saved prompts
│   │   ├── sidebar/       # Sidebar, preferences, MCP settings
│   │   └── ui/            # shadcn/ui components
│   ├── db/                # Dexie.js (IndexedDB) schema
│   ├── hooks/             # React hooks
│   ├── layout/            # App shell and layout
│   ├── services/          # Provider model lists, conversations, saved prompts
│   └── utils/             # Helper functions; some are shared with server/
├── server/                # Provider proxies, the ACP harness layer (acp/) and Kiro (kiro/), MCP manager, web search, security
├── docs/                  # Design and security notes
└── vite.config.ts         # Vite configuration and proxy middleware
```

### Technologies

- [React 19](https://react.dev/), [TypeScript 6](https://www.typescriptlang.org/), and [Vite 8](https://vitejs.dev/)
- [shadcn/ui](https://ui.shadcn.com/) with [Radix UI](https://www.radix-ui.com/) and [Tailwind CSS 4](https://tailwindcss.com/)
- [Vercel AI SDK](https://ai-sdk.dev/) for streaming and tool calls
- [AI SDK MCP client](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools) for MCP servers
- [Dexie.js](https://dexie.org/) for data in IndexedDB
- [TanStack Query](https://tanstack.com/query) for provider data
- [Streamdown](https://github.com/vercel/streamdown) and [Shiki](https://shiki.style/) for Markdown and code blocks

## License

This project uses the MIT License. See [LICENSE](LICENSE).
