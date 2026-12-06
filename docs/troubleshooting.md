# Troubleshooting

This guide tells you what to do when the app does not work as you expect.

[← Back to README](../README.md)

## Contents

- [The model picker shows no models](#the-model-picker-shows-no-models)
- ["Cannot connect" error](#cannot-connect-error)
- [An MCP server shows an error](#an-mcp-server-shows-an-error)
- [The reply stops before the answer](#the-reply-stops-before-the-answer)
- [The thinking section does not show](#the-thinking-section-does-not-show)
- [Other problems](#other-problems)

## The model picker shows no models

1. Read the hint for each provider in the model picker. It tells you the cause.
2. Do the check for your provider:
   - **Ollama:** Make sure that Ollama runs and that `ollama list` shows one or more models.
   - **LM Studio:** Make sure that the LM Studio server runs on port `1234`.
   - **Amazon Bedrock:** Make sure that the AWS credentials are set on the computer that runs the app. Make sure that the IAM permissions are correct.
   - **Providers with an API key:** Look at the key in **Preferences → Providers**. A provider without a key cannot be the default provider. If you remove the key of the default provider, Preferences shows **Not saved** until you select a different default provider. Changes to other settings still save.

## "Cannot connect" error

1. Make sure that the provider runs on the correct port.
2. Make sure that a firewall does not block the port.
3. For cloud providers, make sure that the API key is correct. Groq, Cerebras, and OpenRouter show the provider's own message in the model picker. They do not replace that message with "Cannot connect".

## An MCP server shows an error

The MCP popover and **Check** show the reason, with the last lines of the server's error output. The terminal that runs `npm run dev` shows all of the output, with the server name at the start of each line.

- **`npm error code E401`, `EALLOWREMOTE`, or another npm error:** `npx` could not get the package. Do the same `npx` command in a terminal. If it fails there too, sign in to your npm registry again (`npm login`), or add the environment variable `npm_config_registry` with the value `https://registry.npmjs.org/` to the server.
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

## Other problems

1. Open the browser console and look for errors.
2. Look at the terminal that runs `npm run dev` for server errors.
3. If the problem continues, [open an issue](https://github.com/praveenc/local-llm-ui/issues).
