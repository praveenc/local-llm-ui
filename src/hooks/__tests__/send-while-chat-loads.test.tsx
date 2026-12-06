/**
 * A message sent while the open chat still loads goes out with the chat's history.
 * The input is on while the stored messages load, and the shown list is empty until the live
 * query returns. `sendMessage` reads the stored messages then.
 */
import { act, renderHook } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../../services/conversationService';
import { replyStore } from '../../utils/replyStore';
import { useChat } from '../useChat';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  mantleService: { getApiKey: () => '', getRegion: () => '' },
}));
vi.mock('../../services/replyNotices', () => ({ notifyReply: vi.fn(async () => {}) }));

const model = { id: 'anthropic.claude', name: 'Claude', provider: 'bedrock' as const };
const originalFetch = globalThis.fetch;

type RequestBody = {
  messages: Array<{
    role: string;
    content: string;
    files?: Array<{ name: string; format: string; bytes: string }>;
  }>;
};

function mockFetch(bodies: RequestBody[]) {
  globalThis.fetch = vi.fn(async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, body: { getReader: () => ({ read: async () => ({ done: true }) }) } };
  }) as never;
}

async function storeMessages(id: string, contents: string[]) {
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
}

function renderChat(conversationId: string | null) {
  return renderHook(() =>
    useChat({
      conversationId,
      selectedModel: model,
      maxTokens: 1024,
      maxToolSteps: 10,
      thinkingEffort: 'default',
    })
  );
}

beforeEach(async () => {
  // These tests check the sent history: no default instructions
  localStorage.setItem('local-llm-ui-preferences', JSON.stringify({ instructions: '' }));
  vi.mocked(toast.error).mockClear();
  replyStore.clear();
  await db.conversations.clear();
  await db.messages.clear();
  await db.attachments.clear();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('send while the chat loads', () => {
  it('sends the stored history with a message sent in the first render of an open chat', async () => {
    const { id } = await conversationService.create();
    await storeMessages(id, ['first question', 'first answer']);
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // The user opens the chat and sends at once: the stored messages have not loaded yet
    const { result } = renderChat(id);
    expect(result.current.messages).toEqual([]);
    await act(async () => {
      await result.current.sendMessage('second question');
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages.map((m) => m.content)).toEqual([
      'first question',
      'first answer',
      'second question',
    ]);
  });

  it('shows the stored messages before the new message', async () => {
    const { id } = await conversationService.create();
    await storeMessages(id, ['first question', 'first answer']);
    mockFetch([]);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('second question');
    });

    const texts = result.current.messages.flatMap((m) =>
      m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
    );
    expect(texts.slice(0, 3)).toEqual(['first question', 'first answer', 'second question']);
  });

  it('sends only the new message in a chat that has no stored messages', async () => {
    const { id } = await conversationService.create();
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('hello');
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages.map((m) => m.content)).toEqual(['hello']);
  });

  it('sends one request when two messages are sent in the first render', async () => {
    const { id } = await conversationService.create();
    await storeMessages(id, ['first question', 'first answer']);
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await Promise.all([
        result.current.sendMessage('second question'),
        result.current.sendMessage('third question'),
      ]);
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages.map((m) => m.content)).toEqual([
      'first question',
      'first answer',
      'second question',
    ]);
  });

  it('sends the stored file of an earlier message with the history', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage(
      {
        conversationId: id,
        role: 'user',
        content: 'read this file',
        createdAt: new Date(),
        provider: 'bedrock',
        modelId: model.id,
        modelName: model.name,
      },
      [
        {
          name: 'notes.txt',
          format: 'txt',
          mediaType: 'text/plain',
          size: 5,
          data: new TextEncoder().encode('hello').buffer as ArrayBuffer,
        },
      ]
    );
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('what is in it?');
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages.map((m) => m.content)).toEqual(['read this file', 'what is in it?']);
    expect(bodies[0].messages[0].files).toEqual([
      { name: 'notes.txt', format: 'txt', bytes: 'aGVsbG8=' },
    ]);
  });

  it('still sends the history when the stored files cannot be read', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage(
      {
        conversationId: id,
        role: 'user',
        content: 'read this file',
        createdAt: new Date(),
        provider: 'bedrock',
        modelId: model.id,
        modelName: model.name,
      },
      [
        {
          name: 'notes.txt',
          format: 'txt',
          mediaType: 'text/plain',
          size: 5,
          data: new TextEncoder().encode('hello').buffer as ArrayBuffer,
        },
      ]
    );
    vi.spyOn(conversationService, 'getAttachments').mockRejectedValue(new Error('read failed'));
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('what is in it?');
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages[0].content).toContain('read this file');
    expect(bodies[0].messages[0].content).toContain('[Earlier file: "notes.txt"]');
    expect(bodies[0].messages[0].files).toEqual([]);
    expect(bodies[0].messages[1].content).toBe('what is in it?');
  });

  it('sends nothing and shows an error when the stored messages cannot be read', async () => {
    const { id } = await conversationService.create();
    await storeMessages(id, ['first question', 'first answer']);
    vi.spyOn(conversationService, 'getMessages').mockRejectedValueOnce(new Error('read failed'));
    const bodies: RequestBody[] = [];
    mockFetch(bodies);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { result } = renderChat(id);
    await act(async () => {
      await result.current.sendMessage('second question');
    });

    expect(bodies).toHaveLength(0);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('earlier messages'));
    expect(replyStore.isRunning(id)).toBe(false);
  });
});
