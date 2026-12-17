// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleLMStudioRequest } from '../lmstudio-proxy';

// The shape of LM Studio's `GET /api/v1/models` (checked against LM Studio on 2026-12-01)
const restList = {
  models: [
    {
      type: 'llm',
      key: 'thinkingmachines/inkling-2-mini',
      display_name: 'Inkling 2 Mini',
      architecture: 'inkling2_loop',
      params_string: '26.4B',
      max_context_length: 1048576,
      capabilities: { vision: true, trained_for_tool_use: true },
    },
    { type: 'llm', key: 'qwen3.8-27b-uncensored-mlx', params_string: null, capabilities: {} },
    { type: 'embedding', key: 'text-embedding-nomic-embed-text-v1.5@q4_k_m' },
    { type: 'llm' },
  ],
};

async function listModels(url = '/api/lmstudio-sdk/models', method = 'GET') {
  let body = '';
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
    end: (text: string) => (body = text),
  } as unknown as ServerResponse;
  const req = { url, method, headers: {} } as unknown as IncomingMessage;
  await handleLMStudioRequest(req, res);
  return { status: res.statusCode, json: JSON.parse(body) as Record<string, unknown> };
}

function stubFetch(answer: Response | Error) {
  const fetchMock = vi.fn(() =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LM Studio model list', () => {
  it('lists the LLMs of the REST API with their key, name, and vision flag', async () => {
    const fetchMock = stubFetch(Response.json(restList));
    const { status, json } = await listModels();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:1234/api/v1/models',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(status).toBe(200);
    expect(json.models).toEqual([
      {
        modelId: 'thinkingmachines/inkling-2-mini',
        modelName: 'Inkling 2 Mini',
        provider: 'lmstudio',
        maxContextLength: 1048576,
        architecture: 'inkling2_loop',
        paramsString: '26.4B',
        vision: true,
      },
      {
        modelId: 'qwen3.8-27b-uncensored-mlx',
        modelName: 'qwen3.8-27b-uncensored-mlx',
        provider: 'lmstudio',
        vision: false,
      },
    ]);
  });

  it('answers 503 when LM Studio does not answer', async () => {
    stubFetch(new TypeError('fetch failed'));
    const { status, json } = await listModels();
    expect(status).toBe(503);
    expect(json.error).toMatch(/LM Studio is not connected/);
  });

  it('answers 504 when LM Studio does not answer in time', async () => {
    stubFetch(Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' }));
    const { status, json } = await listModels();
    expect(status).toBe(504);
    expect(json.error).toMatch(/did not answer the model list in time/);
  });

  it('answers 405 for another method', async () => {
    const fetchMock = stubFetch(Response.json(restList));
    expect((await listModels('/api/lmstudio-sdk/models', 'POST')).status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers an empty list when LM Studio has no REST API, so the browser lists loaded models', async () => {
    stubFetch(new Response('Not found', { status: 404 }));
    expect(await listModels()).toEqual({ status: 200, json: { models: [] } });
  });

  it('answers 502 for an error status or a list that is not valid', async () => {
    stubFetch(new Response('boom', { status: 500 }));
    expect((await listModels()).status).toBe(502);
    stubFetch(Response.json({ data: [] }));
    expect((await listModels()).status).toBe(502);
    stubFetch(new Response('not json', { status: 200 }));
    expect((await listModels()).status).toBe(502);
  });

  it('answers 404 for another path', async () => {
    const fetchMock = stubFetch(Response.json(restList));
    expect((await listModels('/api/lmstudio-sdk/other')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
