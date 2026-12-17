# Chat

This guide tells you how to use the chat input, the model picker, and the other controls of a chat.

[← Back to README](../README.md)

## Contents

- [Chat input](#chat-input)
- [Line breaks](#line-breaks)
- [Model picker](#model-picker)
- [Thinking effort](#thinking-effort)
- [What the model did](#what-the-model-did)
- [Inference settings](#inference-settings)
- [Instructions](#instructions)
- [Quote and Ask](#quote-and-ask)
- [Edit a message](#edit-a-message)
- [Rate a reply](#rate-a-reply)
- [Documents and images](#documents-and-images)
- [Context window](#context-window)
- [Usage and cost](#usage-and-cost)
- [Run more than one chat](#run-more-than-one-chat)
- [Where the app keeps your chats](#where-the-app-keeps-your-chats)

## Chat input

In a new chat, the chat input is in the middle of the window, below the question **What can I help with?**. After you send the first message, it moves to the bottom.

The chat input has two groups of controls below the text box:

- **Left:** the **+** menu (add photos or files, save the text as a prompt), the model picker, and the thinking effort.
- **Right:** **Saved prompts**, web search (when a search key is set), MCP tools, and inference settings. After the first reply, this group also shows the context usage. For a Kiro model, this group shows **Agent** and **Options** instead of web search, MCP tools, and inference settings. On a narrow window, the word **Agent** is hidden and the button shows only the agent name.

To start a new chat, click **New chat** (the pencil button in the header) or **New Conversation** in the sidebar. You can do this while a reply is running. See [Run more than one chat](#run-more-than-one-chat).

The send button is at the end. While the open chat has a running reply, the send button changes to a stop button. When web search is on, its globe button has a filled circle in the theme color, and its tooltip says **Web search enabled**. When one or more MCP servers are connected, the MCP button shows the number of tools in the theme color.

## Line breaks

Push **Shift+Enter** in the chat input to start a new line. The chat shows each line break as a new line, as GitHub comments do. This applies to replies, your messages, the quote of **Quote and Ask**, the thinking text, and the preview of a saved prompt. Before, a single line break showed as a space.

Tables, code blocks, and lines that end with two spaces show as before.

Known limit: a model that wraps its text at a fixed width, for example at 72 characters, sends a line break at each wrap point. The chat shows these wrap points as new lines.

## Model picker

The model picker groups the models by provider. Type in the search box to filter the list. The group of the selected model's provider shows first. With no model selected, your default provider shows first. If a provider is not available, the picker shows a short hint that tells you how to connect it.

For Amazon Bedrock, the picker shows a short name with the inference profile at the end, for example **Claude Haiku 5.5 · Global**. Put the pointer on the model in the chat input to see its full name and its provider.

When the next reply in a chat comes from a different model, a line in the chat shows the change, for example **Switched to Claude Sonnet 5.5 · US**. Put the pointer on the usage text under a reply to see the model that wrote it.

The app remembers the model that you used last. New chats start with this model, also after a page reload. If the model is not available, the app uses the last model of your default provider. To change the default provider, open **Preferences → Providers**.

## Thinking effort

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
| Splash | Models that Splash lists with reasoning effort levels |
| Kiro | Models that Kiro lists with effort levels or a thinking switch. The menu shows only the levels of the model. |

Some models have fewer levels:

- **On/off models** (Qwen3 on Ollama; DeepSeek, GLM, Qwen3, Kimi K2.5, and Nemotron on Mantle): **Off** turns thinking off. All other levels turn it on.
- **gpt-oss** (Ollama and Mantle) and **Kimi K2 Thinking** cannot turn thinking off. For these models, **Off** sends Low.
- **Grok** (Bedrock) always reasons and has only Low, Medium, High, and XHigh. The menu does not show Off or Minimal for it. A provider default of Off or Minimal sends Low.

To set the start level for each provider, open **Preferences → Providers**, select the provider, and set **Default thinking**.

![The Providers tab of Preferences with Ollama selected and its Default thinking menu open.](../.github/images/preferences-providers.png)

## What the model did

When a model thinks or uses tools, one line above its answer says what it did, for example `Thought 6 s · 2 searches · 7 sources · 1 fetch call`. While the reply streams, the line shows the step that runs now, for example `Searching "riemann zeros"`. If a tool fails, the line says how many failed.

Click the line to see each step:

- **Thinking:** the thinking text of the model.
- **Web search:** the query, the number of results, the provider, and the sites of the results. Click the search to see each result.
- **MCP tool:** the tool name and its main argument, for example the URL that it fetched. Click the tool to see its output.

The app saves the steps with the chat, so they stay when you open the chat again. It keeps the title, link, and a short part of the text of up to 10 results for each search, and the first 8,000 characters of other tool output. The thinking time is an estimate.

OpenAI models do not return their thinking text. For these models, only the output token count shows that they thought.

## Inference settings

Click the settings button in the chat input to set these values:

- **Max Tokens:** the maximum length of the reply. The default is 6,144.
- **Max Tool Steps:** the maximum number of model calls in one reply when tools are on. See [Max tool steps](tools.md#max-tool-steps).

Each slider has the same name as its label, so a screen reader can say which value you change.

> [!NOTE]
> The app does not send `temperature` or `top_p` to any model. Each model uses its own default sampling settings. Newer models (for example, Claude Opus 4.7 and later) reject these settings with the error "`temperature` is deprecated for this model". To keep the behavior the same for all models, the app also does not send them to older models.

## Instructions

Open **Preferences → Chat** and type your instructions in **Instructions**, under **Time to answer a question**. The model gets these instructions in every chat, as its system prompt.

- The default instructions are: "Ask clarifying questions before giving detailed answers. No preamble. No em or en dashes in the output." Change them or add to them as you like.
- Click **Reset to default** to put the default instructions back.
- To send no instructions, make the box empty.
- The limit is 4000 characters.
- A change applies to the next message in all chats. **Regenerate** also uses the current instructions.
- The app does not keep the instructions in the chat. They stay in your preferences in the browser.
- Kiro does not get these instructions. Kiro uses the instructions of its own agent.

## Quote and Ask

Use **Quote and Ask** to ask about one part of a reply:

1. Select text in a message. A **Quote and Ask** button shows above the selection.
2. Click the button and type your question.
3. Select where to send it:
   - **Send to Chat** puts the quote and your question in the chat input. You can edit the text before you send it. This is the default action. Press Ctrl/⌘ + Enter to use it.
   - **Send to Fork** makes a new chat with the messages up to the quoted message. Then it sends your question there. The original chat does not change.

The app sends the quote in a `<quote>` tag, before your question:

```text
<quote>
selected text
</quote>

your question
```

The chat shows the quote as an indented block. **Send to Fork** needs a selected model.

![A reply with selected text and the Quote and Ask button above the selection.](../.github/images/chat-quote-and-ask.png)

## Edit a message

To change one of your messages and send it again:

1. Put the pointer on your message. Three icons show under it: **Copy message**, **Save as prompt**, and the pencil icon, **Edit message**. Click the pencil icon. On a touch screen, the icons are always visible.
2. Change the text.
3. Click **Send**, or push **Enter**. Push **Shift+Enter** for a new line. Push **Escape** or click **Cancel** to keep the message as it is.

**Send** deletes all the messages below the one that you edit: the replies, and your later messages. You cannot undo this. The editor tells you how many messages it deletes before you send. Then the selected model answers the edited message. The files of the message stay with it.

**Send** is off while the text is the same. To get a new answer to the same message, click **Regenerate** under the reply.

You cannot edit a message in a Kiro chat. Kiro keeps its own copy of the chat, so an earlier message cannot change. You also cannot edit while a reply is running. **Copy message** works in every chat.

## Rate a reply

Under each reply, click the thumbs up or thumbs down icon to rate it. The app stores the rating with the message, so it stays when you open the chat again. Click the same icon again to remove the rating.

## Documents and images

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
| Splash | Models that read images | Models that read images | No | Yes |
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

The app keeps the files with the chat on your computer:

- The files stay after a reload.
- The model gets the files of earlier messages again with each new message, as it gets the earlier text. **Regenerate** and **Send to Fork** also keep the files.
- When the files are too large to send again in one request, or the selected model cannot read them, the app sends those earlier files as a line with their name. A line under the reply says, for example, **1 earlier file was not sent again**.
- The app keeps at most 500 MB of files. When it cannot keep a file, it saves the message without that file, and the file shows **File not kept**.

## Context window

The context indicator in the chat input shows how full the context window of the selected model is. The value is the size of the chat after the last reply, because the model gets the whole chat again with each new message. The indicator shows when the chat has one or more replies, also after you open a saved chat.

- At 70%, the indicator changes color and says **Near the limit**.
- At 90%, it says **Almost full**. A reply can fail when the window is full. Start a new chat.

The indicator shows a percentage only when the last reply came from the selected model. If you select a different model, the indicator shows a chart icon and no percentage, and the popover says **Context use shows after the next reply from this model.** A different model counts the tokens of the chat in its own way, so the app does not guess. If no model is selected, the popover says **Select a model to see the context use.**

For a Kiro chat, the value is the percentage that Kiro reports. Kiro makes the session smaller by itself when it gets full. The popover also shows the plan and the credits of your Kiro account.

Click the indicator to see the totals of the whole chat, from all models: the input and output tokens, the tokens read from the prompt cache, the reasoning tokens, the cost, and the Kiro credits. See [Usage and cost](#usage-and-cost).

## Usage and cost

Under each reply, next to the rating buttons, the app shows the input and output tokens, the time, and the cost of that reply. For example: `1.2K in · 342 out · 2.1 s · $0.0029`. Put the pointer on it to see the exact numbers.

The context popover shows the totals of the whole chat. A chat can have replies from more than one model, for example from Kiro and from Amazon Bedrock. The popover adds up all of them:

- **This chat** shows the input and output tokens of all the replies that count tokens.
- **Cost** shows the sum of the cost of these replies.
- **Credits in this chat** shows the sum of the Kiro credits. The app does not add credits to tokens or to the cost.

The totals come from the replies that the app saves, so they are the same after a reload.

- With tools on, one reply can have several model calls. The tokens and the cost include all of them.
- Local models (Ollama, LM Studio, and Splash) are free. When all the replies that count tokens come from local models, the popover shows **Free**.
- Kiro counts credits, not tokens. Under a Kiro reply the app shows the credits and the time, for example `0.05 credits · 2.9 s`. The context popover shows the credits of the chat and the credits of your Kiro account.
- If the app has no price for a model, it shows no cost under the reply. If no reply in the chat has a price, the popover shows **No price data**. If some replies have no price, the popover shows the sum of the other replies and, for example, **2 replies have no price data**. If the other replies are all from local models, the popover shows **No price data**, not $0.00.
- Claude prices come from the Anthropic pricing page. For the prices and how the app applies them, see [docs/ANTHROPIC_PRICING.md](ANTHROPIC_PRICING.md). The cost is an estimate. Your provider's bill is the real cost.

## Run more than one chat

A reply belongs to the chat that you sent it from. You do not need to wait for a reply to end:

- Click **New chat**, or click a different chat, while a reply streams. The reply keeps running and the app saves it in its own chat. It does not show in the other chat.
- Send a message in the new chat. Each chat can have one running reply, so several chats can reply at the same time.
- If you open a different chat before a new chat, a fork, or an imported Kiro session is ready, the app keeps the chat that you opened. The other chat shows in the sidebar, and its reply runs there.
- In the sidebar, a chat with a running reply says **Replying…** next to a small spinner. The spinner stops moving when your system asks for reduced motion. A Kiro chat that waits for your answer to a tool question says **Waiting for your answer**.
- Go back to a chat with a running reply to see the reply as it streams. The send button is the stop button there. **Stop** stops only the reply of the open chat.
- Go back after the reply ended to see the saved reply.

A toast shows when a reply ends or fails, in any chat:

- **Reply ready**: the reply ended.
- **Reply failed**: the reply failed.

A third toast, **Waiting for your answer**, shows when Kiro asks a question about a tool, or the model asks you questions (`ask_user`), in a chat that is not on screen. A chat is not on screen when you have a different chat open or the browser tab is hidden. In the open chat, the step above the answer already shows the question.

Each toast shows the title of the chat. A toast for a chat that is not on screen also has an **Open** button that opens that chat. A chat has one toast at a time, and a new event of the chat replaces it. The app shows no toast for a reply that you stop. If you miss a toast, the sidebar row still tells you the state.

When you delete a chat with a running reply, the app stops the reply first. A reload or a closed page stops all running replies.

If you delete a chat in another tab, a message that you send to it in this tab does not go to the model. The chat shows "This chat was deleted in another tab." Open a different chat, or click **New chat**.

When you stop a reply, or a reply fails, the app saves the part that came, with the word **Stopped** or **Failed** under it. The reply stays after a reload, the model gets it with your next message, and you can rate it or click **Regenerate**. A reply that failed before any text came is not saved. Click **Retry** to send the message again.

When you stop a reply before any text comes, your question has no reply. The chat then shows "Response stopped" and a **Retry** button under the question. After a reload, a chat that ends with a question shows "No reply" and **Retry**. Click **Retry** to send the question again. The button is not in a Kiro chat, and it is not there when the error message already has its own **Retry**.

## Where the app keeps your chats

The local server keeps your chats, their files, and your saved prompts in `~/.local-llm-ui/data/`:

- `app.db` is the SQLite database with the chats, the messages, and the saved prompts.
- `files/` has the attached files, in one folder for each chat.
- `backups/` has a copy of the database from before each database update. The app keeps the 3 newest copies.

Only your user account can read these files. The browser keeps only your API keys and preferences.

Because the chats are on the server, each browser tab and each address of the app (for example `http://localhost:5173` and `http://127.0.0.1:5173`) shows the same chats. A change in one tab shows in the other tabs.

Before version 2.0, the browser kept the chats in IndexedDB. The first start of 2.0 moves them to the server one time. See [Upgrade to 2.0](../README.md#upgrade-to-20).
