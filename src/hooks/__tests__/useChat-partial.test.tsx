/**
 * A stopped or failed reply with the real database (#134): the reply so far is saved with a mark,
 * stays after the chat opens again, goes with the next request, and can be rated and regenerated.
 * A failure with nothing in it saves nothing.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversationService } from '../../services/conversationService';
import { withInMemoryStorage } from '../../test/storageHarness';
import { type ToolCallPart, getTextContent } from '../../types/ai-messages';
import { replyStore } from '../../utils/replyStore';
import { TOOL_ENDED_EARLY } from '../../utils/toolResults';
import { useChat } from '../useChat';

withInMemoryStorage();

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** One answer of the fake proxy: its events, then the end, an abort wait, or a network error */
interface Answer {
  events: unknown[];
  end?: 'done' | 'hold' | 'fail';
}

/** Each call answers with the next `Answer`; returns the request bodies */
function mockFetch(answers: Answer[]) {
  let call = 0;
  const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  globalThis.fetch = vi.fn(async (_url: string, init: { body: string; signal: AbortSignal }) => {
    bodies.push(JSON.parse(init.body));
    const { events, end = 'done' } = answers[call++];
    let i = 0;
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            if (i < events.length) {
              return {
                done: false,
                value: encoder.encode(`data: ${JSON.stringify(events[i++])}\n`),
              };
            }
            if (end === 'fail') throw new TypeError('network error');
            if (end === 'hold') {
              return new Promise((_resolve, reject) => {
                const abort = () => reject(new DOMException('aborted', 'AbortError'));
                if (init.signal.aborted) abort();
                init.signal.addEventListener('abort', abort);
              });
            }
            return { done: true, value: undefined };
          },
        }),
      },
    };
  }) as never;
  return bodies;
}

async function chatWith(...contents: string[]): Promise<string> {
  const { id } = await conversationService.create();
  for (const [i, content] of contents.entries()) {
    await conversationService.addMessage({
      conversationId: id,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content,
      createdAt: new Date(),
      provider: 'bedrock',
      modelId: model.id,
      modelName: model.name,
    });
  }
  return id;
}

function renderChat(id: string | null) {
  return renderHook(
    ({ conversationId }: { conversationId: string | null }) =>
      useChat({
        conversationId,
        selectedModel: model,
        maxTokens: 1024,
        maxToolSteps: 10,
        thinkingEffort: 'default',
      }),
    { initialProps: { conversationId: id } }
  );
}

type Chat = ReturnType<typeof renderChat>['result'];

/** Sends `text`, waits until `ready` holds for the shown reply, and stops the reply */
async function sendAndStop(result: Chat, text: string, ready: () => boolean) {
  let send!: Promise<void>;
  act(() => {
    send = result.current.sendMessage(text);
  });
  await waitFor(() => expect(ready()).toBe(true));
  act(() => result.current.stopGeneration());
  await act(async () => {
    await send;
  });
}

const lastText = (result: Chat) => getTextContent(result.current.messages.at(-1)!);
const stored = (id: string) => conversationService.getMessages(id);

beforeEach(async () => {
  // These tests check the sent history: no default instructions
  localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ instructions: '' }));
  replyStore.clear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('useChat: a stopped or failed reply (#134)', () => {
  it('saves a stopped reply with its mark, and shows it again after the chat opens again', async () => {
    const a = await chatWith('q1', 'a1');
    const b = await chatWith('other');
    mockFetch([{ events: [{ reasoning: 'hmm' }, { content: 'partial' }], end: 'hold' }]);
    const { result, rerender } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await sendAndStop(result, 'q2', () => lastText(result) === 'partial');

    const rows = await stored(a);
    expect(rows.map((m) => [m.role, m.sequence])).toEqual([
      ['user', 1],
      ['assistant', 2],
      ['user', 3],
      ['assistant', 4],
    ]);
    expect(rows[3]).toMatchObject({ content: '<think>hmm</think>\npartial', endedAs: 'stopped' });
    expect(rows[3].usage).toBeUndefined();
    // The shown reply has the stored id and the mark at once
    expect(result.current.messages.at(-1)).toMatchObject({ id: rows[3].id, endedAs: 'stopped' });
    expect(await conversationService.get(a)).toMatchObject({ messageCount: 4 });

    rerender({ conversationId: b });
    await waitFor(() => expect(result.current.messages.map(getTextContent)).toEqual(['other']));
    rerender({ conversationId: a });
    await waitFor(() => expect(result.current.messages).toHaveLength(4));
    expect(result.current.messages.at(-1)).toMatchObject({ id: rows[3].id, endedAs: 'stopped' });
    expect(lastText(result)).toBe('partial');
  });

  it('saves a rating of the stopped reply', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([{ events: [{ content: 'partial' }], end: 'hold' }]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await sendAndStop(result, 'q2', () => lastText(result) === 'partial');

    const shown = result.current.messages.at(-1)!;
    await act(async () => {
      await result.current.rateMessage(shown.id, 'helpful');
    });
    expect(toastMock.success).toHaveBeenCalledWith('Feedback saved');
    const stored = await conversationService.getMessages(a);
    expect(stored.find((m) => m.id === shown.id)?.feedback).toBe('helpful');
  });

  it('saves a failed reply with text as failed, and keeps the error', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([{ events: [{ content: 'half an answer' }], end: 'fail' }]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await act(async () => {
      await result.current.sendMessage('q2');
    });

    expect(result.current.error).toBe('network error');
    const rows = await stored(a);
    expect(rows).toHaveLength(4);
    expect(rows[3]).toMatchObject({ content: 'half an answer', endedAs: 'failed' });
    expect(result.current.messages.at(-1)).toMatchObject({ id: rows[3].id, endedAs: 'failed' });
  });

  it('saves nothing for a failed reply with nothing in it', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([{ events: [{ error: 'Throttled' }] }]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await act(async () => {
      await result.current.sendMessage('q2');
    });

    expect(result.current.error).toBe('Throttled');
    const rows = await stored(a);
    expect(rows.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(result.current.messages.at(-1)?.role).toBe('user');
  });

  it('stores and shows a tool that still ran at the stop as failed', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([
      { events: [{ toolCall: { id: 't1', name: 'web_search', args: { q: 'x' } } }], end: 'hold' },
    ]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await sendAndStop(result, 'q2', () =>
      Boolean(result.current.messages.at(-1)?.parts.some((p) => p.type === 'tool-call'))
    );

    const rows = await stored(a);
    expect(rows[3].endedAs).toBe('stopped');
    expect(rows[3].toolCalls?.[0]).toMatchObject({ toolCallId: 't1', status: 'error' });
    // The parts close the call with an error result, so the next request can send it
    expect(rows[3].parts).toEqual([
      { type: 'tool-call', toolCallId: 't1', toolName: 'web_search', input: { q: 'x' } },
      {
        type: 'tool-result',
        toolCallId: 't1',
        toolName: 'web_search',
        output: TOOL_ENDED_EARLY,
        isError: true,
      },
    ]);
    const part = result.current.messages
      .at(-1)!
      .parts.find((p): p is ToolCallPart => p.type === 'tool-call');
    expect(part?.status).toBe('error');
  });

  it('sends the saved reply with the next request, after the chat opens again', async () => {
    const a = await chatWith('q1', 'a1');
    const bodies = mockFetch([
      { events: [{ content: 'partial' }], end: 'hold' },
      { events: [{ content: 'full' }] },
    ]);
    const first = renderChat(a);
    await waitFor(() => expect(first.result.current.messages).toHaveLength(2));
    await sendAndStop(first.result, 'q2', () => lastText(first.result) === 'partial');
    first.unmount();
    replyStore.dismiss(a);

    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(4));
    await act(async () => {
      await result.current.sendMessage('q3');
    });

    expect(bodies[1].messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'q1'],
      ['assistant', 'a1'],
      ['user', 'q2'],
      ['assistant', 'partial'],
      ['user', 'q3'],
    ]);
  });

  it('saves the parts of a reply in stream order, and sends its tool steps after a reopen', async () => {
    const a = await chatWith('q1', 'a1');
    const output = {
      results: [{ title: 'T', url: 'https://a.example', content: 'c'.repeat(900) }],
    };
    const bodies = mockFetch([
      {
        events: [
          { reasoning: 'Plan' },
          { content: 'Let me look.' },
          { toolCall: { id: 't1', name: 'webSearch', args: { query: 'x' } } },
          { toolResult: { id: 't1', name: 'webSearch', result: output } },
          { content: 'Found it.' },
        ],
      },
      { events: [{ content: 'ok' }] },
    ]);
    const first = renderChat(a);
    await waitFor(() => expect(first.result.current.messages).toHaveLength(2));
    await act(async () => {
      await first.result.current.sendMessage('q2');
    });
    const call = {
      type: 'tool-call',
      toolCallId: 't1',
      toolName: 'webSearch',
      input: { query: 'x' },
    };
    const result = { type: 'tool-result', toolCallId: 't1', toolName: 'webSearch', output };
    const rows = await stored(a);
    expect(rows[2]).toMatchObject({ parts: [{ type: 'text', text: 'q2' }], partsVersion: 1 });
    expect(rows[3]).toMatchObject({
      content: '<think>Plan</think>\nLet me look.\n\nFound it.',
      parts: [
        { type: 'reasoning', text: 'Plan' },
        { type: 'text', text: 'Let me look.' },
        call,
        result,
        { type: 'text', text: 'Found it.' },
      ],
      partsVersion: 1,
    });
    first.unmount();
    replyStore.dismiss(a);

    const { result: chat } = renderChat(a);
    await waitFor(() => expect(chat.current.messages).toHaveLength(4));
    await act(async () => {
      await chat.current.sendMessage('q3');
    });
    // No thinking; the full output, because the reply is in the last 2 turns
    expect(bodies[1].messages[3]).toEqual({
      role: 'assistant',
      content: 'Let me look.Found it.',
      files: [],
      parts: [
        { type: 'text', text: 'Let me look.' },
        call,
        result,
        { type: 'text', text: 'Found it.' },
      ],
    });
  });

  it('keeps the order when a send follows a stop at once', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([
      { events: [{ content: 'partial' }], end: 'hold' },
      { events: [{ content: 'full' }] },
    ]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    let first!: Promise<void>;
    act(() => {
      first = result.current.sendMessage('q2');
    });
    await waitFor(() => expect(lastText(result)).toBe('partial'));
    let second!: Promise<void>;
    act(() => {
      result.current.stopGeneration();
    });
    act(() => {
      second = result.current.sendMessage('q3');
    });
    await act(async () => {
      await first;
      await second;
    });

    const rows = await stored(a);
    expect(rows.map((m) => [m.sequence, m.content, m.endedAs])).toEqual([
      [1, 'q1', undefined],
      [2, 'a1', undefined],
      [3, 'q2', undefined],
      [4, 'partial', 'stopped'],
      [5, 'q3', undefined],
      [6, 'full', undefined],
    ]);
    // The new reply's entry shows the stopped reply with its stored id and mark
    expect(result.current.messages[3]).toMatchObject({ id: rows[3].id, endedAs: 'stopped' });
  });

  it('replaces the stopped reply on Regenerate', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([
      { events: [{ content: 'partial' }], end: 'hold' },
      { events: [{ content: 'again' }] },
    ]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await sendAndStop(result, 'q2', () => lastText(result) === 'partial');

    await act(async () => {
      await result.current.regenerate(3);
    });

    const rows = await stored(a);
    expect(rows.map((m) => [m.content, m.endedAs])).toEqual([
      ['q1', undefined],
      ['a1', undefined],
      ['q2', undefined],
      ['again', undefined],
    ]);
    expect(result.current.messages.at(-1)?.endedAs).toBeUndefined();
  });

  it('writes nothing for a chat that was deleted while the reply ran', async () => {
    const a = await chatWith('q1', 'a1');
    mockFetch([{ events: [{ content: 'partial' }], end: 'hold' }]);
    const { result } = renderChat(a);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    let send!: Promise<void>;
    act(() => {
      send = result.current.sendMessage('q2');
    });
    await waitFor(() => expect(lastText(result)).toBe('partial'));
    // Deleted while it ran, then stopped
    await act(async () => {
      await conversationService.delete(a);
    });
    act(() => result.current.stopGeneration());
    await act(async () => {
      await send;
    });

    expect((await conversationService.getMessages(a)).length).toBe(0);
  });
});
