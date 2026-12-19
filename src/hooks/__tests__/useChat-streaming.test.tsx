import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withInMemoryStorage } from '../../test/storageHarness';
import { getTextContent } from '../../types/ai-messages';
import { useChat } from '../useChat';

withInMemoryStorage();

const addMessageMock = vi.hoisted(() =>
  vi.fn(async (input: Record<string, unknown>) => ({ ...input, id: 'saved-1' }))
);

// The hook loads a conversation and persists messages through these hooks.
vi.mock('../index', () => ({
  useConversation: () => ({ messages: undefined }),
  useConversationMutations: () => ({
    createConversation: vi.fn(async () => ({ id: 'conv-1' })),
    addMessage: addMessageMock,
    deleteMessagesFromSequence: vi.fn(async () => 0),
    forkConversation: vi.fn(),
    setMessageFeedback: vi.fn(),
  }),
}));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };

const options = {
  conversationId: null,
  selectedModel: model,
  maxTokens: 4096,
  maxToolSteps: 10,
  thinkingEffort: 'default' as const,
  enableWebSearch: false,
};

const encoder = new TextEncoder();
const chunk = (content: string) => encoder.encode(`data: ${JSON.stringify({ content })}\n`);

const lastAssistant = (messages: { role: string; parts: unknown[] }[]) => {
  const msg = [...messages].reverse().find((m) => m.role === 'assistant');
  return msg ? getTextContent(msg as never) : '';
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('useChat streaming', () => {
  it('updates the message at most once per animation frame and keeps the full text', async () => {
    // A frame that never comes while the stream runs: every chunk arrives within one frame
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const chunkCount = 600;
    const chunks = Array.from({ length: chunkCount }, (_, i) => chunk(`${i % 10}`));
    const expected = chunks.map((_, i) => `${i % 10}`).join('');
    let i = 0;
    const reader = {
      read: vi.fn(async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined }
      ),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: { getReader: () => reader },
    })) as never;

    const assistantSnapshots: string[] = [];
    const { result } = renderHook(() => {
      const chat = useChat(options);
      assistantSnapshots.push(lastAssistant(chat.messages));
      return chat;
    });

    await act(async () => {
      await result.current.sendMessage('hello');
    });

    // One frame was asked for and never ran, so the 600 chunks reached state once, at the end
    // (the other change is the user message appearing)
    expect(frames).toHaveLength(1);
    expect(lastAssistant(result.current.messages)).toBe(expected);
    const changes = assistantSnapshots.filter((t, idx) => t !== assistantSnapshots[idx - 1]).length;
    expect(changes).toBeLessThanOrEqual(2);
  });

  it('keeps the text received so far when aborted mid-stream', async () => {
    const early = [chunk('a'), chunk('b'), chunk('c')];
    let i = 0;
    let abortSignal: AbortSignal | undefined;
    const reader = {
      read: vi.fn(async () => {
        if (i < early.length) return { done: false, value: early[i++] };
        // Hang until the stream is aborted, then reject like a real fetch reader.
        return new Promise((_resolve, reject) => {
          abortSignal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          );
        });
      }),
    };
    globalThis.fetch = vi.fn(async (_url: string, opts: { signal: AbortSignal }) => {
      abortSignal = opts.signal;
      return { ok: true, body: { getReader: () => reader } };
    }) as never;

    const { result } = renderHook(() => useChat(options));

    let sendPromise: Promise<void>;
    act(() => {
      sendPromise = result.current.sendMessage('hello');
    });

    // Wait until the three chunks are read and the fourth read is pending.
    await waitFor(() => expect(reader.read).toHaveBeenCalledTimes(4));

    act(() => {
      result.current.stopGeneration();
    });
    await act(async () => {
      await sendPromise;
    });

    expect(lastAssistant(result.current.messages)).toBe('abc');
    expect(result.current.status).toBe('idle');
  });

  it('keeps the usage event on the reply, with the model that wrote it', async () => {
    const usage = {
      inputTokens: 2400,
      outputTokens: 250,
      totalTokens: 2650,
      steps: [
        { inputTokens: 1000, outputTokens: 50 },
        { inputTokens: 1400, outputTokens: 200 },
      ],
    };
    const lines = [
      chunk('Answer'),
      encoder.encode(`data: ${JSON.stringify({ metadata: { usage, latencyMs: 2100 } })}\n`),
    ];
    let i = 0;
    const reader = {
      read: vi.fn(async () =>
        i < lines.length ? { done: false, value: lines[i++] } : { done: true, value: undefined }
      ),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: { getReader: () => reader },
    })) as never;

    const { result } = renderHook(() => useChat(options));
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    const reply = result.current.messages.find((m) => m.role === 'assistant');
    expect(reply?.usage).toEqual({ ...usage, latencyMs: 2100 });
    expect(reply?.model).toEqual({ provider: 'bedrock', id: 'anthropic.claude', name: 'Claude' });
  });

  it('stores tool calls with the reply, marks a failed tool, and closes one left open', async () => {
    const event = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n`);
    const lines = [
      event({ reasoning: 'plan' }),
      event({ toolCall: { id: 'a', name: 'webSearch', args: { query: 'q' } } }),
      event({ toolResult: { id: 'a', result: { provider: 'brave', results: [] } } }),
      event({ toolCall: { id: 'b', name: 'fetch', args: { url: 'https://a.test' } } }),
      event({ toolResult: { id: 'b', name: 'fetch', error: 'Connection refused' } }),
      event({ toolCall: { id: 'c', name: 'fetch', args: { url: 'https://b.test' } } }),
      chunk('Answer'),
    ];
    let i = 0;
    const reader = {
      read: vi.fn(async () =>
        i < lines.length ? { done: false, value: lines[i++] } : { done: true, value: undefined }
      ),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: { getReader: () => reader },
    })) as never;
    addMessageMock.mockClear();

    const { result } = renderHook(() => useChat(options));
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    const reply = result.current.messages.find((m) => m.role === 'assistant');
    const statuses = reply?.parts
      .filter((p) => p.type === 'tool-call')
      .map((p) => (p as { status: string }).status);
    expect(statuses).toEqual(['complete', 'error', 'error']);

    const stored = addMessageMock.mock.calls
      .map(([input]) => input)
      .find((input) => input.role === 'assistant') as { toolCalls: Array<Record<string, unknown>> };
    expect(stored.toolCalls).toHaveLength(3);
    expect(stored.toolCalls[1]).toMatchObject({ status: 'error', result: 'Connection refused' });
    expect(stored.toolCalls[2]).toMatchObject({ status: 'error' });
    expect(stored.toolCalls[0]).not.toHaveProperty('type');
  });

  it('starts the text of each step in a new paragraph, and joins the chunks of one step', async () => {
    const event = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n`);
    const lines = [
      chunk('Let me '),
      chunk('look.'),
      event({ toolCall: { id: 'a', name: 'fetch', args: { url: 'https://a.test' } } }),
      event({ toolResult: { id: 'a', result: 'page' } }),
      chunk('Found '),
      chunk('it.'),
    ];
    let i = 0;
    const reader = {
      read: vi.fn(async () =>
        i < lines.length ? { done: false, value: lines[i++] } : { done: true, value: undefined }
      ),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: { getReader: () => reader },
    })) as never;
    addMessageMock.mockClear();

    const { result } = renderHook(() => useChat(options));
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    expect(lastAssistant(result.current.messages)).toBe('Let me look.\n\nFound it.');
    const stored = addMessageMock.mock.calls
      .map(([input]) => input)
      .find((input) => input.role === 'assistant') as {
      content: string;
      parts: Array<{ type: string; text?: string }>;
    };
    expect(stored.content).toBe('Let me look.\n\nFound it.');
    // The stored parts keep the text of each step as it came
    expect(stored.parts.filter((p) => p.type === 'text').map((p) => p.text)).toEqual([
      'Let me look.',
      'Found it.',
    ]);
  });

  it('sends a Mantle chat with the key and region from the preferences, with no model fetch', async () => {
    localStorage.clear();
    localStorage.setItem(
      'local-llm-ui-preferences',
      JSON.stringify({ bedrockMantleApiKey: 'mantle-pref-key', bedrockMantleRegion: 'eu-west-1' })
    );
    const reader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({ done: false, value: chunk('Hi') })
        .mockResolvedValue({ done: true, value: undefined }),
    };
    const fetchMock = vi.fn(async () => ({ ok: true, body: { getReader: () => reader } }));
    globalThis.fetch = fetchMock as never;

    const mantleModel = { id: 'openai.gpt-oss-120b', name: 'gpt-oss', provider: 'bedrock-mantle' };
    const { result } = renderHook(() =>
      useChat({ ...options, selectedModel: mantleModel as never })
    );
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    // The send is the only request: no model list ran first to set the key
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toBe('/api/mantle/chat');
    expect(init.headers['X-Mantle-Api-Key']).toBe('mantle-pref-key');
    expect(init.headers['X-Mantle-Region']).toBe('eu-west-1');
    expect(lastAssistant(result.current.messages)).toBe('Hi');
    localStorage.clear();
  });

  it('sends a Mantle chat with us-west-2 when the preferences have no region', async () => {
    localStorage.clear();
    localStorage.setItem(
      'local-llm-ui-preferences',
      JSON.stringify({ bedrockMantleApiKey: 'mantle-pref-key', bedrockMantleRegion: '' })
    );
    const reader = { read: vi.fn().mockResolvedValue({ done: true, value: undefined }) };
    const fetchMock = vi.fn(async () => ({ ok: true, body: { getReader: () => reader } }));
    globalThis.fetch = fetchMock as never;

    const mantleModel = { id: 'openai.gpt-oss-120b', name: 'gpt-oss', provider: 'bedrock-mantle' };
    const { result } = renderHook(() =>
      useChat({ ...options, selectedModel: mantleModel as never })
    );
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers['X-Mantle-Region']).toBe('us-west-2');
    localStorage.clear();
  });

  it.each([
    ['groq', 'X-Api-Key', 'Groq'],
    ['anthropic', 'X-Api-Key', 'Anthropic'],
    ['bedrock-mantle', 'X-Mantle-Api-Key', 'Bedrock Mantle'],
  ])(
    '%s: sends the trimmed key of the preferences, and needs one',
    async (provider, header, name) => {
      localStorage.clear();
      const fetchMock = vi.fn(async () => ({
        ok: true,
        body: { getReader: () => ({ read: async () => ({ done: true, value: undefined }) }) },
      }));
      globalThis.fetch = fetchMock as never;
      const model = { id: 'm', name: 'm', provider };
      const { result } = renderHook(() => useChat({ ...options, selectedModel: model as never }));

      await act(async () => {
        await result.current.sendMessage('hello');
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.current.error).toBe(
        `${name} API key is required. Please configure it in preferences.`
      );

      const field = { groq: 'groqApiKey', anthropic: 'anthropicApiKey' }[provider];
      localStorage.setItem(
        'local-llm-ui-preferences',
        // A pasted key can end with a space or a line break
        JSON.stringify({ [field ?? 'bedrockMantleApiKey']: ' pref-key\n' })
      );
      await act(async () => {
        await result.current.sendMessage('hello');
      });
      const [, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        { headers: Record<string, string> },
      ];
      expect(init.headers[header]).toBe('pref-key');
      localStorage.clear();
    }
  );
});
