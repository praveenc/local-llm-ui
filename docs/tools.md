# Tools

This guide tells you how to let the model search the web, ask you questions, and use tools from MCP servers.

[← Back to README](../README.md)

## Web search

The globe button in the chat input lets the model search the web. Web search and MCP tools work with all providers except Bedrock Mantle and Kiro, also with the local ones (Ollama, LM Studio, and Splash), if the model supports tool calls. Bedrock Mantle has no tool loop, so the server sends it no tools. A Kiro model uses the tools of Kiro, and the chat input shows **Agent** and **Options** in place of the globe and MCP buttons. If Ollama reports that a model cannot use tools, the app sends no tools to it, and the globe and MCP buttons say **This model cannot use tools**.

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

![The Web Search tab of Preferences with keys for Brave Search and Exa, and Brave Search as the primary provider.](../.github/images/preferences-web-search.png)

The globe button shows only when a provider has a key. Web search is then on in each new chat, and the button shows a filled circle in the theme color. Its tooltip says **Web search enabled**. To turn web search off for one chat, click the button. The next new chat, or a chat that you open from the sidebar, starts with web search on again. To start each chat with web search off, turn off **Search the web by default** in **Preferences → Web Search**.

### When a provider fails

The app tells you why a provider failed, and when you can search with it again:

| Problem | Message (example) | Toast |
|---|---|---|
| Too many requests in a short time | **Too many requests at a time. Try again in 12 s.** | Yes |
| No credit or no monthly quota left | **The monthly quota is used up. It resets on 1 Jan.** | Yes |
| A spending limit that you set is reached | **The monthly usage limit that you set is reached. It resets on 1 Jan.** | Yes |
| The provider does not accept the key | **The API key is not valid. Check it in Preferences > Web Search.** | Yes |
| No answer, or the provider is down | **No answer in 15 s.** | Only if no other provider answered |

The free credits and the monthly quotas of all three providers reset on the first day of each month (UTC).

- If all providers fail, a **Web search failed** toast gives the reason for each provider.
- If a provider fails and the next provider answers, a **Web search used** toast names the provider that answered. It shows only for a rate limit, no quota, or a bad key. You would not see these problems otherwise, because the search worked.
- The same problem of the same provider shows one toast in 10 minutes.
- The search step above the answer also shows the reasons. Click the step to see them.

Each search and each tool call shows as a step under the line above the answer. See [What the model did](chat.md#what-the-model-did).

With Exa as the primary provider, the model writes each search as a sentence that describes the page to find. It also writes the goal of the search, for example which sources to rank first and which facts to find. The app sends both to Exa. The app tells the model not to put your personal details in the goal, but a model can make mistakes. For a chat with private data, turn web search off, and also [the reading of web pages](#reading-web-pages). Brave Search and Tavily get only the query.

An Exa search returns 8 results. It costs the same credit as a search with 5 results, but it gives the model more text to read. A model with a small context window fills it sooner.

The model decides how many searches it makes. For a wide question, it often splits the question into several searches, one for each part. To limit this, lower **Max Tool Steps** or ask for one search in your message.

## Questions from the model

The setting **Preferences → Chat → Let the model ask questions** lets the model stop in the middle of a reply and ask you questions. The model can ask at any time in the reply, for example after a web search. The setting is on by default. It applies to all chats with a model that uses tools. It works with all providers except Bedrock Mantle and Kiro. Kiro asks its own questions about tools (see [Kiro](kiro.md)).

The model asks 1 to 4 questions at a time. The questions show in a panel above the chat input, one question at a time, with a tab for each question. Each question has 2 to 4 numbered choices and **Other**:

- One choice: pick it. The choice gets a check and a colored row. For some questions you can pick more than one choice.
- **Other**: type your own answer. When you type, the app selects **Other**.
- Click **Next** to go to the next question, and **Submit** on the last question. Click a tab or **Back** (the arrow at the left of **Next**) to change an answer.

You can use only the keyboard. The focus starts on the first choice. Use ↑ and ↓ to move between the choices, 1 to 5 to pick a choice, Space to check a box, ← and → to go to the previous or next question, and Enter for **Next** or **Submit**.

The model gets your answers and goes on with the same reply. The reply shows one line for the questions in its work row, for example "Questions · Budget: Medium · Style: Solo". Open the line to see each question with its answer. The line stays with the reply, also when you open the chat again later.

Small models sometimes send the questions in a format that the app cannot use. Then the panel does not open, and the line says **Failed**. Open the line to see the reason: "The model sent the questions in a format that the app cannot use." Click **Error details** to see the full error. The model also gets the error, and it can try again. Any other tool that gets input in a format that does not fit shows **Failed** with "The model sent input that does not fit this tool." and the same **Error details**.

The panel shows the time left to answer, for example 9:41. In the last minute the time shows in a warning color. If you do not answer in time, the model goes on without your answer. Set the time in **Preferences → Chat → Time to answer a question** (2 to 30 minutes, default 10). This setting is off while **Let the model ask questions** is off. **Stop** also ends the questions.

Each set of questions counts as one tool step (see [Max tool steps](#max-tool-steps)).

## Max tool steps

With web search or MCP tools on, the model can call tools several times before it answers. Each model call is one step. The last step always writes the answer. Thus the model can use tools in one step less than the limit.

The limit is 2 to 25 steps. The default is 10. If a reply stops before it gives an answer, increase the limit. The app keeps your value after a page reload.

## Reading web pages

The app comes with the [FetchV2](https://github.com/praveenc/fetchv2-mcp-server) MCP server. With it, the model can open a web page and read its text, for example a page that you link to or a result of a web search. It needs no API key and uses no search credit. It is on by default, and it works with the same models as web search.

FetchV2 runs with `uv`. If you do not have it, [install uv](https://docs.astral.sh/uv/getting-started/installation/), then start the app again from a new terminal. Until then, the MCP button says **FetchV2 needs uv**, and the rest of the app works as usual. At the first start, `uv` downloads FetchV2 and its packages. The packages stay on your computer.

To turn it off, open **Preferences → MCP Servers** and turn off **Let the model read web pages**. Reasons to do this:

- **Private chats.** A web page can contain text that tries to make the model open an address with parts of your chat in it. The globe button does not turn this off, because it controls only web search.
- **Small models.** The four tools add about 1,500 tokens to each request, and a page adds more.

If you already have your own FetchV2 server that is on, the app uses yours. It does not start the built-in one.

## MCP servers

MCP servers give the model access to external tools. The app supports local servers (stdio) and remote servers (HTTP and SSE).

To add a server:

1. Open **Preferences → MCP Servers**.
2. Click **Local** for a stdio server or **Remote** for an HTTP or SSE server. If you have no servers yet, the buttons are **Add Local Server** and **Add Remote Server**.
3. Fill in the form. A new server opens with the cursor in **Name**. A local server needs these fields:
   - **Command**: the program that starts the server. Type a program name that is on `PATH`, for example `npx`, `uvx`, or `github-mcp-server`. Or type a full path that starts with `/` or `~/`, for example `~/.local/bin/my-server`. A path that starts with `~/` is in your home folder. The app does not accept a relative path such as `./server` or `bin/server`.
   - **Arguments**: one argument in each field, with no quotes. For `npx -y @modelcontextprotocol/server-filesystem ~/notes`, type `-y`, then `@modelcontextprotocol/server-filesystem`, then the full path of the folder. The app does not use a shell, so it does not remove quotes, and it does not expand `~` or `$HOME`. The grey text in an empty field is only an example. Type a value in each field, or remove the field: the app does not start a server with an empty argument.
   - **Environment Variables**: one variable in each row. Type the full value, with no quotes and no `$VAR`. The value field is a password field, so the value does not show on screen.

   A remote server needs a URL and, if necessary, headers. The URL must use `http` or `https`. Another scheme shows **Only http and https URLs work**, and the server refuses the same URL. A field whose value starts and ends with a quote shows a warning, because the quotes go to the server as part of the value.

![The MCP Servers tab of Preferences with a local server and the form of a remote HTTP server.](../.github/images/preferences-mcp-servers.png)

The MCP button in the chat input shows the connected servers and their tools. A server that cannot start shows the reason, with the last lines of its error output.

A tool call has a time limit of 5 minutes. If the server does not answer in this time, the tool step fails with "The tool did not answer in 5 minutes.".

The app starts a local server to check it at these times only: when the page loads, when you close Preferences, and when you open the MCP popover. It does not start a server while you type in the form. To check one server, open it in **Preferences → MCP Servers** and click **Check** at the end of its form. The result shows under the button, for example **Connected · 7 tools**, or the error. **Check** also works for a server that is off.

For safety, the app starts a local server with no shell. It blocks shell characters in arguments, blocks private network addresses for remote servers, and does not share your environment variables with servers. A local server can be any program, and it runs with your user rights on the computer that runs `npm run dev`. Add only servers that you trust. Anyone who can open the app can add a server and start it, so share the app only through a tunnel that asks for a sign-in. For more data, see [docs/SECURITY-LEARNINGS.md](SECURITY-LEARNINGS.md).

### Import servers from other tools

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

The app reads only the files in the table. You cannot type a different path. Before you click **Import N servers**, the app does not send a value of a server to the browser: the list shows the command, the arguments without the values of flags like `--token`, the URL without its query, and only the names of environment variables and headers. After the import, the values are in your browser preferences, like the values of a server that you type. For safety information, see [docs/SECURITY-LEARNINGS.md](SECURITY-LEARNINGS.md).
