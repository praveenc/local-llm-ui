/**
 * Bedrock Mantle Proxy
 *
 * Handles requests to Amazon Bedrock Mantle endpoints which provide
 * OpenAI-compatible APIs for model inference.
 */
import type { IncomingMessage, ServerResponse } from 'http';

import { mantleReasoningEffort } from '../src/utils/thinkingEffort.ts';
import { flattenedText, refuseFilesOr400 } from './model-messages.ts';
import {
  UpstreamError,
  abortOnClose,
  capErrorText,
  capMaxTokens,
  endStreamWithError,
  errorForLog,
  isAbortAfterClientLeft,
  readChatRequest,
  sendJson,
  sendJsonError,
  startEventStream,
} from './security.ts';
import { openAIUsage } from './usage.ts';

// Supported Mantle regions
const MANTLE_REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-2',
  'ap-northeast-1',
  'ap-south-1',
  'ap-southeast-3',
  'eu-central-1',
  'eu-west-1',
  'eu-west-2',
  'eu-south-1',
  'eu-north-1',
  'sa-east-1',
] as const;

type MantleRegion = (typeof MANTLE_REGIONS)[number];

function getMantleBaseUrl(region: MantleRegion): string {
  return `https://bedrock-mantle.${region}.api.aws/v1`;
}

function isValidRegion(region: string): region is MantleRegion {
  return MANTLE_REGIONS.includes(region as MantleRegion);
}

export async function handleMantleRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const { pathname } = new URL(req.url || '', 'http://localhost');
  // The route and its method first: an unknown path is a 404, not a missing key
  const method =
    pathname === '/api/mantle/models' ? 'GET' : pathname === '/api/mantle/chat' ? 'POST' : null;
  if (!method) {
    sendJsonError(res, 404, 'Not found');
    return;
  }
  if (req.method !== method) {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: method });
    return;
  }

  // Extract API key and region from headers
  const apiKey = req.headers['x-mantle-api-key'] as string | undefined;
  const region = (req.headers['x-mantle-region'] as string) || 'us-west-2';

  if (!apiKey) {
    sendJson(res, 401, {
      error: 'Bedrock Mantle API key is required',
      errorType: 'MissingApiKey',
      errorDetail:
        'Please configure your Bedrock Mantle API key in the preferences to use Mantle endpoints.',
    });
    return;
  }

  if (!isValidRegion(region)) {
    sendJson(res, 400, {
      // The header value is not echoed: it is the caller's text, of any length
      error: 'Invalid region',
      errorType: 'InvalidRegion',
      errorDetail: `Supported regions: ${MANTLE_REGIONS.join(', ')}`,
    });
    return;
  }

  try {
    if (method === 'GET') await handleListModels(res, apiKey, region);
    else await handleChat(req, res, apiKey, region);
  } catch (error) {
    // The browser left and the upstream call stopped: nothing to report
    if (isAbortAfterClientLeft(error, res)) return;
    console.error('Mantle proxy error:', errorForLog(error));
    const err = error as Error | null;

    // The chat stream has started, so the status and headers are sent
    if (endStreamWithError(res, err?.message || 'The model stream failed.')) return;

    // Pass the upstream status on, so a 429 or a 404 does not look like a server fault
    const timedOut = err?.name === 'TimeoutError';
    const statusCode = error instanceof UpstreamError ? error.status : timedOut ? 504 : 500;
    let errorMessage =
      error instanceof UpstreamError ? capErrorText(error.message) : 'Internal server error';
    if (timedOut) {
      errorMessage = 'Bedrock Mantle did not answer in time';
    } else if (statusCode === 401) {
      errorMessage = 'Invalid Bedrock Mantle API key. Please check your API key in preferences.';
    } else if (statusCode === 403) {
      errorMessage = 'Access denied. Your API key may not have access to this resource.';
    }

    // The stream headers can be set but not sent yet
    res.removeHeader('Connection');
    sendJson(res, statusCode, {
      error: errorMessage,
      errorType: err?.name,
      errorDetail: capErrorText(err?.message ?? ''),
    });
  }
}

async function handleListModels(
  res: ServerResponse,
  apiKey: string,
  region: MantleRegion
): Promise<void> {
  const baseUrl = getMantleBaseUrl(region);

  const response = await fetch(`${baseUrl}/models`, {
    method: 'GET',
    // A hung upstream must not hold the request forever, as in the other models routes
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new UpstreamError(response.status, `${response.status}: ${errorText}`);
  }

  const data = (await response.json()) as { data?: Array<{ id: string; owned_by?: string }> };

  // Transform OpenAI models format to our format with friendly names
  const models = (data.data || []).map((model) => ({
    modelId: model.id,
    modelName: formatModelName(model.id),
    provider: 'bedrock-mantle',
    modelFamily: getModelFamily(model.id),
    ownedBy: model.owned_by,
  }));

  sendJson(res, 200, { models });
}

/**
 * Format model ID into a friendly display name
 * e.g., "nvidia.nemotron-nano-9b-v2" -> "NVIDIA Nemotron Nano 9B v2"
 */
function formatModelName(modelId: string): string {
  // Split by dot to separate provider from model name
  const parts = modelId.split('.');
  const provider = parts[0];
  const modelPart = parts.slice(1).join('.');

  // Format provider name
  const providerName = formatProviderName(provider);

  // Format model name
  const modelName = modelPart
    .split('-')
    .map((word) => {
      // Handle size indicators (e.g., 9b, 30b, 120b)
      if (/^\d+b$/i.test(word)) {
        return word.toUpperCase();
      }
      // Handle version indicators (e.g., v2, v3)
      if (/^v\d+$/i.test(word)) {
        return word.toLowerCase();
      }
      // Handle year/date indicators (e.g., 2507)
      if (/^\d{4}$/.test(word)) {
        return word;
      }
      // Handle common abbreviations
      if (['a3b', 'a22b', 'oss'].includes(word.toLowerCase())) {
        return word.toUpperCase();
      }
      // Capitalize first letter
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');

  return `${providerName} ${modelName}`.trim();
}

/**
 * Format provider prefix into display name
 */
function formatProviderName(provider: string): string {
  const providerNames: Record<string, string> = {
    nvidia: 'NVIDIA',
    openai: 'OpenAI',
    mistral: 'Mistral',
    qwen: 'Qwen',
    minimax: 'MiniMax',
    meta: 'Meta',
    anthropic: 'Anthropic',
    cohere: 'Cohere',
    ai21: 'AI21',
    amazon: 'Amazon',
  };
  return (
    providerNames[provider.toLowerCase()] || provider.charAt(0).toUpperCase() + provider.slice(1)
  );
}

/**
 * Extract model family from model ID
 */
function getModelFamily(modelId: string): string {
  const provider = modelId.split('.')[0].toLowerCase();
  const familyMap: Record<string, string> = {
    nvidia: 'NVIDIA',
    openai: 'OpenAI',
    mistral: 'Mistral AI',
    qwen: 'Alibaba Qwen',
    minimax: 'MiniMax',
    meta: 'Meta AI',
    anthropic: 'Anthropic',
    cohere: 'Cohere',
    ai21: 'AI21 Labs',
    amazon: 'Amazon',
  };
  return familyMap[provider] || 'Bedrock Mantle';
}

async function handleChat(
  req: IncomingMessage,
  res: ServerResponse,
  apiKey: string,
  region: MantleRegion
): Promise<void> {
  // Size limit, JSON, and the fields of every chat request (SEC-07, SEC-22)
  const request = await readChatRequest(req, res);
  if (!request) return; // 413 or 400 already sent
  // Mantle takes no files (D-A c)
  if (!refuseFilesOr400(res, request.messages, 'bedrock-mantle')) return;
  const { model, messages, max_tokens, thinkingEffort } = request;

  const baseUrl = getMantleBaseUrl(region);
  // Sent only for models that take it (see utils/thinkingEffort)
  const reasoningEffort = mantleReasoningEffort(model, thinkingEffort);

  // Build request body for OpenAI-compatible API
  // No temperature or top_p: models use their own defaults
  const requestBody: {
    model: string;
    messages: Array<{ role: string; content: string }>;
    stream: true;
    stream_options: { include_usage: boolean };
    max_tokens: number;
    reasoning_effort?: string;
  } = {
    model,
    // Mantle has no tools: each tool step of an earlier reply goes as text (D0-5)
    messages: messages.map((msg) => ({ role: msg.role, content: flattenedText(msg) })),
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: capMaxTokens(max_tokens),
    ...(reasoningEffort !== undefined && { reasoning_effort: reasoningEffort }),
  };

  // Stop the upstream call when the browser closes the connection
  const signal = abortOnClose(res);
  const startTime = Date.now();
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new UpstreamError(response.status, `${response.status}: ${errorText}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Response body is not readable');
  }
  // Also stop reading a body whose source does not watch the signal
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });

  // Handle streaming response
  startEventStream(res);

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      // At the end, flush the decoder and parse the last line, which can have no newline
      buffer += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6).trim();
          // The end of the handler writes the one [DONE]
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);

            // Handle reasoning content (MiniMax, gpt-oss, and other thinking models)
            const reasoning = parsed.choices?.[0]?.delta?.reasoning;
            if (reasoning) {
              res.write(`data: ${JSON.stringify({ reasoning })}\n\n`);
            }

            // Handle regular content
            const content = parsed.choices?.[0]?.delta?.content;
            if (content) {
              res.write(`data: ${JSON.stringify({ content })}\n\n`);
            }

            // Usage is in the final chunk. Mantle has no tool loop: the reply is one model call.
            const usage = openAIUsage(parsed.usage);
            if (usage) {
              const latencyMs = Date.now() - startTime;
              res.write(`data: ${JSON.stringify({ metadata: { usage, latencyMs } })}\n\n`);
            }
          } catch {
            // Skip malformed JSON
          }
        }
      }
      if (done) break;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  // The browser left: the cancel ended the read, and no one can get [DONE]
  if (signal.aborted) return;

  res.write('data: [DONE]\n\n');
  res.end();
}
