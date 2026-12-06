/**
 * Edit and resend a user message, with the real database: the messages after it go, the new
 * text goes with the message's files, and a Kiro chat or a send that cannot run changes nothing.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { toast } from 'sonner';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Provider } from '../../db/types';
import { conversationService } from '../../services/conversationService';
import { bytesToBase64 } from '../../types/ai-messages';
import { DEFAULT_INSTRUCTIONS, loadPreferences, savePreferences } from '../../utils/preferences';
import { replyStore } from '../../utils/replyStore';
import { useChat } from '../useChat';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const BEDROCK = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const PNG = bytesToBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer);

type SentMessage = { role: string; content: string; files?: Array<{ name: string }> };

// fake-indexeddb clones ArrayBuffers into another realm; keep them in this one (as the files test)
const nodeClone = globalThis.structuredClone;
const isObject = (value: unknown) => Object.prototype.toString.call(value) === '[object Object]';
const sameRealm = (value: unknown): unknown => {
  if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') {
    return new Uint8Array(value as ArrayBuffer).slice().buffer;
  }
  if (Array.isArray(value)) return value.map(sameRealm);
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, sameRealm(v)]));
  }
  return value;
};
globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) =>
  sameRealm(nodeClone(value, options))) as typeof structuredClone;
afterAll(() => {
  globalThis.structuredClone = nodeClone;
});

const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

/** A reply "ok" for every request; the request bodies in order */
function mockReplies(): SentMessage[][] {
  const bodies: SentMessage[][] = [];
  globalThis.fetch = vi.fn(async (_url: string, init: { body: string }) => {
    bodies.push((JSON.parse(init.body) as { messages: SentMessage[] }).messages);
    const chunks = ['data: {"content":"ok"}\n', 'data: [DONE]\n'];
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () =>
            chunks.length
              ? { done: false, value: encoder.encode(chunks.shift()!) }
              : { done: true, value: undefined },
        }),
      },
    };
  }) as never;
  return bodies;
}

function renderChat(id: string, model: { id: string; name: string; provider: Provider } = BEDROCK) {
  return renderHook(() =>
    useChat({
      conversationId: id,
      selectedModel: model,
      maxTokens: 1024,
      maxToolSteps: 10,
      thinkingEffort: 'default',
    })
  );
}

const storedContents = async (id: string) =>
  (await conversationService.getMessages(id)).map((m) => `${m.role}: ${m.content}`);

beforeEach(async () => {
  // These tests check the sent history: no default instructions
  localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ instructions: '' }));
  replyStore.clear();
  await conversationService.clearAll();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb) => setTimeout(() => cb(0), 0) as unknown as number
  );
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('editAndResend', () => {
  it('deletes the messages after the edited one and sends the new text with its files', async () => {
    const bodies = mockReplies();
    const { id } = await conversationService.create();
    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('first', [{ name: 'photo.png', format: 'png', bytes: PNG }]);
    });
    await act(async () => {
      await result.current.sendMessage('second');
    });
    expect(await storedContents(id)).toEqual([
      'user: first',
      'assistant: ok',
      'user: second',
      'assistant: ok',
    ]);

    await act(async () => {
      await result.current.editAndResend(0, 'first, edited');
    });

    // Only the edited message goes: the turns below it are gone
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).toHaveLength(1);
    expect(bodies[2][0]).toMatchObject({
      content: 'first, edited',
      files: [{ name: 'photo.png' }],
    });
    expect(await storedContents(id)).toEqual(['user: first, edited', 'assistant: ok']);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    // The file stays stored, with the new message
    const rows = await conversationService.getAttachments(id);
    const [user] = await conversationService.getMessages(id);
    expect(rows.map((row) => row.messageId)).toEqual([user.id]);
  });

  it('changes nothing in a Kiro chat', async () => {
    const bodies = mockReplies();
    const { id } = await conversationService.create();
    const kiro = { provider: 'kiro' as const, modelId: 'auto', modelName: 'Auto' };
    await conversationService.addMessage({
      conversationId: id,
      role: 'user',
      content: 'hello',
      createdAt: new Date(),
      ...kiro,
    });
    await conversationService.addMessage({
      conversationId: id,
      role: 'assistant',
      content: 'hi',
      createdAt: new Date(),
      ...kiro,
    });
    const { result } = renderChat(id);
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await act(async () => {
      await result.current.editAndResend(0, 'hello again');
    });
    expect(bodies).toHaveLength(0);
    expect(await storedContents(id)).toEqual(['user: hello', 'assistant: hi']);
  });

  it('keeps the turn when the model cannot read the message files', async () => {
    const bodies = mockReplies();
    const { id } = await conversationService.create();
    const bedrock = renderChat(id);
    await act(async () => {
      await bedrock.result.current.sendMessage('look', [
        { name: 'photo.png', format: 'png', bytes: PNG },
      ]);
    });
    bedrock.unmount();

    // Groq reads text files only
    const groq = renderChat(id, { id: 'llama', name: 'Llama', provider: 'groq' });
    await waitFor(() => expect(groq.result.current.messages).toHaveLength(2));
    await act(async () => {
      await groq.result.current.editAndResend(0, 'look again');
    });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/cannot read photo\.png/));
    expect(bodies).toHaveLength(1);
    expect(await storedContents(id)).toEqual(['user: look', 'assistant: ok']);
  });
});

describe('instructions', () => {
  afterEach(() => localStorage.clear());
  const setInstructions = (instructions: string) =>
    savePreferences({ ...loadPreferences(), instructions });

  it('sends the instructions first as a system message, read at each send', async () => {
    const bodies = mockReplies();
    setInstructions('  No preamble.  ');
    const { id } = await conversationService.create();
    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('first');
    });
    expect(bodies[0][0]).toEqual({ role: 'system', content: 'No preamble.' });
    expect(bodies[0][1]).toMatchObject({ role: 'user', content: 'first' });

    // Regenerate uses the instructions of now, and the chat does not store them
    setInstructions('Be brief.');
    await act(async () => {
      await result.current.regenerate(1);
    });
    expect(bodies[1][0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(bodies[1].filter((m) => m.role === 'system')).toHaveLength(1);
    expect(await storedContents(id)).toEqual(['user: first', 'assistant: ok']);
  });

  it('sends the default instructions when the user never changed them', async () => {
    const bodies = mockReplies();
    localStorage.clear();
    const { id } = await conversationService.create();
    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('first');
    });
    expect(bodies[0][0]).toEqual({ role: 'system', content: DEFAULT_INSTRUCTIONS });
  });

  it('sends no system message when the instructions are empty or only spaces', async () => {
    const bodies = mockReplies();
    setInstructions(' \n ');
    const { id } = await conversationService.create();
    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('first');
    });
    expect(bodies[0].map((m) => m.role)).toEqual(['user']);
  });
});
