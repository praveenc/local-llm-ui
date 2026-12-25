# Troubleshooting

This guide tells you what to do when the app does not work as you expect.

[← Back to README](../README.md)

## Contents

- [The model picker shows no models](#the-model-picker-shows-no-models)
- ["Cannot connect" error](#cannot-connect-error)
- [An MCP server shows an error](#an-mcp-server-shows-an-error)
- [The reply stops before the answer](#the-reply-stops-before-the-answer)
- [The thinking section does not show](#the-thinking-section-does-not-show)
- [The chat import failed](#the-chat-import-failed)
- [npm install cannot build better-sqlite3](#npm-install-cannot-build-better-sqlite3)
- [The chat database is from a newer version](#the-chat-database-is-from-a-newer-version)
- [Other problems](#other-problems)

## The model picker shows no models

1. Read the hint for each provider in the model picker. It tells you the cause.
2. Do the check for your provider:
   - **Ollama:** Make sure that Ollama runs and that `ollama list` shows one or more models.
   - **LM Studio:** Make sure that the LM Studio server runs on port `1234`.
   - **Splash:** Make sure that Splash runs (`splash serve`) on port `8000`. For another port, set `SPLASH_PORT` before you start the app.
   - **Amazon Bedrock:** Make sure that the AWS credentials are set on the computer that runs the app. Make sure that the IAM permissions are correct.
   - **Kiro:** Make sure that Kiro CLI is installed. Sign in to Kiro in **Preferences → Providers**.
   - **Providers with an API key:** Look at the key in **Preferences → Providers**. A provider without a key cannot be the default provider. If you remove the key of the default provider, Preferences shows **Not saved** until you select a different default provider. Changes to other settings still save.

## "Cannot connect" error

1. Make sure that the provider runs on the correct port.
2. Make sure that a firewall does not block the port.
3. For cloud providers, make sure that the API key is correct. Groq, Cerebras, and OpenRouter show the provider's own message in the model picker. They do not replace that message with "Cannot connect".

## An MCP server shows an error

The MCP popover and **Check** show the reason, with the last lines of the server's error output. The terminal that runs `npm run dev` shows all of the output, with the server name at the start of each line.

- **`npm error code E401`, `EALLOWREMOTE`, or another npm error:** `npx` could not get the package. Do the same `npx` command in a terminal. If it fails there too, sign in to your npm registry again (`npm login`), or add the environment variable `npm_config_registry` with the value `https://registry.npmjs.org/` to the server.
- **FetchV2 needs uv:** [install uv](https://docs.astral.sh/uv/getting-started/installation/), then start the app again from a new terminal. Or turn off **Let the model read web pages** in **Preferences → MCP Servers**.
- **Command not found:** install the program, or make sure that it is on the `PATH` of the terminal that runs `npm run dev`. You can also type the full path of the program, or set `PATH` in the environment variables of the server.
- **x is not a program:** the full path does not go to a file that can run. Make sure that the file exists, that it is not a folder, and that it is executable (`chmod +x`).
- **The server did not answer in 15 s:** the first start of `npx` or `uvx` can take a long time, because it downloads the package. Click **Check** again.
- **The server stopped before it answered:** read the last lines in the message. Often an argument or an environment variable is wrong. Remove quotes from the values.
- **The tool did not answer in 5 minutes:** the server got the tool call, but it sent no answer. The app stops each tool call after 5 minutes. Read the output of the server in the terminal that runs `npm run dev`.

## The reply stops before the answer

When tools are on, the model can use all its tool steps. Increase **Max Tool Steps** in the inference settings and send the message again.

## The thinking section does not show

1. Make sure that the model is a reasoning model.
2. Make sure that the thinking effort is not **Off**.
3. Remember that OpenAI models do not return their thinking text.

## The chat import failed

On the first start of version 2.0, the app moves your chats from the browser to the server (**Moving your chats**). When the import fails, the screen shows the reason, **Retry**, and **Download a backup**.

The import does not change or delete the chats in the browser, so you lose nothing.

1. Make sure that the server runs. Look at the terminal that runs `npm run dev` or `npm start` for errors.
2. Click **Retry**. The import does not store a chat two times, so you can retry as often as necessary.
3. If the import fails again, click **Download a backup**. The browser saves a JSON file with your chats, messages, saved prompts, and files (in base64). Keep this file, and [open an issue](https://github.com/praveenc/local-llm-ui/issues) with the reason from the screen. Do not attach the backup: it has your chats.

## npm install cannot build better-sqlite3

The app keeps the chats with `better-sqlite3`. `npm install` downloads a prebuilt binary for your Node.js version and your computer. When no prebuilt binary exists (for example, for a new major version of Node.js), npm builds it from source, and the build needs Python and a C++ compiler.

1. Use Node.js 22 or another LTS version. The prebuilt binaries are for these versions.
2. If you changed the Node.js version after the install, run `npm rebuild better-sqlite3`.
3. If npm must build from source, install the tools, then run `npm install` again:
   - **macOS:** `xcode-select --install`
   - **Linux:** Python 3, `make`, and `g++` (for example, `build-essential` on Debian and Ubuntu)
   - **Windows:** the "Desktop development with C++" workload of Visual Studio Build Tools

## The chat database is from a newer version

The app stops at start with "The chat database is from a newer version of Local LLM UI (schema N). Update the app."

The app opens a newer database that is compatible with it, so this error means a real incompatibility. Either the database asks for a newer app, or the structure check fails. In the second case, the error names the reason, for example "the column conversations.legacy is missing". The app stops to protect your chats from a write that it cannot do safely.

1. Update the app: run `git pull` and `npm install`, then start the app again.
2. To go back to an older app, restore a copy from `~/.local-llm-ui/data/backups/`. The app makes a copy before each migration, named `app-v<version>-<time>.db`. Stop the app. Move `app.db`, `app.db-wal`, and `app.db-shm` out of `~/.local-llm-ui/data/`, because SQLite applies an old `-wal` file to the database next to it. Then copy the backup to `~/.local-llm-ui/data/app.db`.

## Other problems

1. Open the browser console and look for errors.
2. Look at the terminal that runs `npm run dev` for server errors.
3. If the problem continues, [open an issue](https://github.com/praveenc/local-llm-ui/issues).
