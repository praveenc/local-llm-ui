# Connect a provider

This guide tells you how to connect Local LLM UI to each model provider.

[← Back to README](../README.md)

## Contents

- [Ollama](#ollama)
- [LM Studio](#lm-studio)
- [Splash](#splash)
- [Amazon Bedrock](#amazon-bedrock)
- [Kiro](#kiro)
- [Providers with an API key](#providers-with-an-api-key)
- [Turn providers on and off](#turn-providers-on-and-off)

You need at least one provider. Local providers need no API key. Cloud providers need an API key or AWS credentials.

| Provider | Type | What you need |
|---|---|---|
| [Ollama](https://ollama.com) | Local | Ollama on port `11434` and one model |
| [LM Studio](https://lmstudio.ai) | Local | The LM Studio server on port `1234` |
| Splash | Local | Splash on an Apple silicon Mac (M3 or later), serving one model on port `8000` |
| [Amazon Bedrock](https://aws.amazon.com/bedrock/) | Cloud | AWS credentials on the computer that runs the app |
| Bedrock Mantle | Cloud | A Bedrock API key and an AWS Region |
| [Anthropic](https://console.anthropic.com) | Cloud | An API key |
| [OpenRouter](https://openrouter.ai/settings/keys) | Cloud | An API key |
| [Groq](https://console.groq.com/keys) | Cloud | An API key |
| [Cerebras](https://cloud.cerebras.ai) | Cloud | An API key |
| [Kiro](https://kiro.dev/docs/cli/) | Agent | Kiro CLI 3 on the computer that runs the app, and a Kiro sign-in |

## Ollama

1. Install Ollama from [ollama.com](https://ollama.com).
2. Download a model:

   ```bash
   ollama pull qwen3:8b
   ```

3. Make sure that the model shows in the list:

   ```bash
   ollama list
   ```

## LM Studio

1. Install LM Studio from [lmstudio.ai](https://lmstudio.ai).
2. Download a model in LM Studio.
3. Open the **Developer** tab and click **Start Server**. Make sure that the server uses port `1234`.
4. Optional: In the server settings, turn on **JIT Loading**. LM Studio then loads a model when you select it.

The model picker shows all downloaded LLMs. The app reads them from LM Studio's REST API (`/api/v1/models`). If your LM Studio does not have this API, update LM Studio. Until then, the picker shows only the models that are loaded.

## Splash

Splash is a local inference engine for Apple silicon. It needs an Apple silicon Mac, M3 or later.

1. Install Splash with Homebrew:

   ```bash
   brew install incoai/tap/splash
   ```

2. Start Splash with one model:

   ```bash
   splash serve --model <model>
   ```

The app connects to Splash at `127.0.0.1`, port `8000`. To use another port, set `SPLASH_PORT` in the shell that runs `npm run dev` or `npm start`. The app reads the port when the server starts. Restart the server after you change it.

Splash serves one model for each server. The model picker shows only that model. To use another model, stop Splash and start it with another `--model`.

**Splash API key** is optional. Fill it in only when Splash runs with `--api-key`. Enter the same key in **Preferences → Providers**. Leave it empty when Splash runs without `--api-key`.

Images and PDFs need a vision model. Text files work with any model. If the model reports thinking efforts, you can set the thinking effort in the chat.

## Amazon Bedrock

The app uses the standard AWS credential chain. Use one of these methods:

- An AWS profile: `export AWS_PROFILE=my-profile`
- The AWS CLI: `aws configure`
- Environment variables: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`

The default Region is `us-west-2`. To use a different Region, set `AWS_REGION` in the shell that runs `npm run dev`, for example `AWS_REGION=us-east-1 npm run dev`. Do not put AWS values in a `.env` file: Vite does not give `.env` values to the dev server, so the app does not see them.

The AWS identity needs these IAM permissions:

- `bedrock:ListInferenceProfiles`
- `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`

If the Bedrock console asks you to request model access, do that for the models that you want to use.

> [!IMPORTANT]
> The app reads AWS credentials on the computer that runs `npm run dev`. If you open the app through a tunnel or from a different computer, set the credentials on the host, not on your desktop.

## Kiro

Kiro has its own guide. See [Kiro](kiro.md).

## Providers with an API key

Anthropic, OpenRouter, Groq, Cerebras, and Bedrock Mantle use an API key:

1. Get a key from the provider (see the links in the table above).
2. In the app, open **Preferences → Providers**.
3. Click **Add key** next to the provider and paste the key.
4. For Bedrock Mantle, also select the Region.

The app keeps the keys in your browser, with your other preferences. Each key is in one place only, so a key that you change or remove in **Preferences** changes everywhere. When Groq, Cerebras, or OpenRouter cannot list models, the model picker shows that provider's message, for example a bad key. It does not show a stand-in list of models. Anthropic does the same for a bad key. For another error, Anthropic shows its 4 latest models.

For Anthropic, the model picker shows the models that your key can use, with Anthropic's names. The app gets this list from Anthropic. If the app cannot get the list, the picker shows Claude Fable 5.2, Claude Opus 5.5, Claude Sonnet 5.5, and Claude Haiku 5.5.

For OpenRouter, you can show only its free models. Anybody with an OpenRouter key can use these models at no cost. In **Preferences → Providers**, turn on **Free models only** under OpenRouter. The switch shows after you add the key. The model picker then lists only the models whose id ends in `:free`, and **Free Models Router** (`openrouter/free`). The router picks a free model for each request. The change applies at once. If the selected model is a paid OpenRouter model, the app drops it and selects the default model, so your next message is free. The model picker shows a **Free** tag on each free model, also when the switch is off, and you can type `free` in its search to find them. Free models have lower rate limits. See the [OpenRouter free models](https://openrouter.ai/models?max_price=0).

## Turn providers on and off

The app uses only the providers that you turn on. A provider that is off is not in the model picker, the "Connect a model to start" checklist, or the **Default provider** list. The app does not ask it for models, and the server refuses its routes.

**First start.** When you open the app for the first time, it shows **Choose your providers**. Ollama, LM Studio, and Splash are on. Turn on the providers that you use, then click **Continue**. Turn on at least one provider.

**Change the choice.** Open **Preferences → Providers**. Each provider has a switch:

- Turn a switch off to turn the provider off. The provider moves to **Turned off**.
- Turn a switch on in **Turned off** to use the provider again.

The change applies at once. You do not have to reload the page. You cannot turn off the last provider that is on.

**What the app keeps.** When you turn off a provider, the app keeps its API key and your default provider. When you turn the provider on again, they apply again. While your default provider is off, new chats use the first provider that is on (Ollama, LM Studio, Splash, Amazon Bedrock, Kiro, then the providers with an API key).

**Where the choice is.** The dev server stores the choice in `~/.local-llm-ui/providers.json`, so it applies in every browser on this computer and stays when you clear the site data. The file has the provider names only, never an API key:

```json
{ "version": 1, "enabled": ["ollama", "anthropic"] }
```

The names are `ollama`, `lmstudio`, `bedrock`, `kiro`, `anthropic`, `bedrock-mantle`, `cerebras`, `groq`, `openrouter`, and `splash`. To show **Choose your providers** again, stop the dev server, delete the file, and clear the site data of the app. If you edit the file, stop the dev server first: the server reads the file once.

**Upgrade.** If you used an older version of the app in this browser, the app turns on all providers and writes the file. It does not show **Choose your providers**. A provider that a later version adds starts off: turn it on in **Preferences → Providers**.
