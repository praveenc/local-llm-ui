# Connect a provider

This guide tells you how to connect Local LLM UI to each model provider.

[← Back to README](../README.md)

## Contents

- [Ollama](#ollama)
- [LM Studio](#lm-studio)
- [Amazon Bedrock](#amazon-bedrock)
- [Kiro](#kiro)
- [Providers with an API key](#providers-with-an-api-key)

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

## Amazon Bedrock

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

## Kiro

Kiro has its own guide. See [Kiro](kiro.md).

## Providers with an API key

Anthropic, OpenRouter, Groq, Cerebras, and Bedrock Mantle use an API key:

1. Get a key from the provider (see the links in the table above).
2. In the app, open **Preferences → Providers**.
3. Click **Add key** next to the provider and paste the key.
4. For Bedrock Mantle, also select the Region.

The app keeps the keys in your browser, with your other preferences. Each key is in one place only, so a key that you change or remove in **Preferences** changes everywhere.

For Anthropic, the model picker shows the models that your key can use, with Anthropic's names. The app gets this list from Anthropic. If the app cannot get the list, the picker shows Claude Fable 5.2, Claude Opus 5.5, Claude Sonnet 5.5, and Claude Haiku 5.5.
