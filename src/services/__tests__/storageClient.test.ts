import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageError } from '../../utils/storageApi';
import {
  call,
  emitStorageChange,
  onStorageChange,
  readStorageFile,
  setStorageTransport,
  storageFileUrl,
} from '../storageClient';

const conversationWire = {
  id: 'c1',
  title: 'Chat',
  createdAt: 1_000,
  updatedAt: 2_000,
  status: 'active',
  messageCount: 0,
  providers: [],
  models: [],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  setStorageTransport(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('call over HTTP', () => {
  it('posts the wire args to the op route and returns the result with dates', async () => {
    const fetchMock = vi.fn(async () => json(conversationWire));
    vi.stubGlobal('fetch', fetchMock);

    const conversation = await call('conversations.get', { id: 'c1' });

    expect(fetchMock).toHaveBeenCalledWith('/api/storage/conversations.get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'c1' }),
    });
    expect(conversation?.updatedAt).toEqual(new Date(2_000));
  });

  it('returns undefined for a null result', async () => {
    vi.stubGlobal('fetch', async () => json(null));
    expect(await call('conversations.get', { id: 'gone' })).toBeUndefined();
  });

  it('throws the StorageError of the error body', async () => {
    vi.stubGlobal('fetch', async () =>
      json({ error: 'This text is already saved as "A"', code: 'conflict' }, 409)
    );
    const error = await call('prompts.save', { name: 'B', content: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    expect(error).toMatchObject({ code: 'conflict', message: 'This text is already saved as "A"' });
  });

  it('throws unavailable when the server does not answer or answers no error body', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(call('prompts.list', {})).rejects.toMatchObject({ code: 'unavailable' });

    vi.stubGlobal('fetch', async () => new Response('Bad gateway', { status: 502 }));
    await expect(call('prompts.list', {})).rejects.toMatchObject({
      code: 'unavailable',
      message: 'The local server answered with status 502',
    });
  });

  it('takes the code from the status when the error body has none (body limit)', async () => {
    vi.stubGlobal('fetch', async () => json({ error: 'Request body too large' }, 413));
    await expect(call('prompts.list', {})).rejects.toMatchObject({ code: 'too-large' });
  });

  it('reads the bytes of a file from the files route', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal('fetch', fetchMock);
    const data = await readStorageFile('a/b');
    expect(fetchMock).toHaveBeenCalledWith('/api/storage/files/a%2Fb', undefined);
    expect(new Uint8Array(data)).toEqual(new Uint8Array([1, 2, 3]));
    expect(storageFileUrl('x')).toBe('/api/storage/files/x');
  });
});

describe('call with a transport', () => {
  it('sends the wire args and emits the changes of a write at once', async () => {
    const transport = vi.fn(async () => null);
    setStorageTransport(transport);
    const changes: unknown[] = [];
    const stop = onStorageChange((change) => changes.push(change));

    const input = {
      conversationId: 'c1',
      role: 'user' as const,
      content: 'Hi',
      createdAt: new Date(5),
      provider: 'ollama' as const,
      modelId: 'm',
      modelName: 'M',
    };
    await call('messages.add', { input });
    await call('messages.setFeedback', { id: 'm1', feedback: 'helpful' });
    await call('messages.list', { conversationId: 'c1' }).catch(() => undefined);
    stop();

    expect(transport).toHaveBeenNthCalledWith(1, 'messages.add', {
      input: { ...input, createdAt: 5 },
    });
    // A read emits nothing; a message id is not taken for a chat id
    expect(changes).toEqual([
      { v: 1, kind: 'conversations', conversationId: 'c1' },
      { v: 1, kind: 'messages', conversationId: 'c1' },
      { v: 1, kind: 'messages' },
    ]);
  });

  it('emits nothing when the write fails', async () => {
    setStorageTransport(async () => {
      throw new StorageError('not-found', 'The message does not exist');
    });
    const listener = vi.fn();
    const stop = onStorageChange(listener);
    await expect(call('messages.setFeedback', { id: 'm1', feedback: null })).rejects.toThrow(
      'The message does not exist'
    );
    stop();
    expect(listener).not.toHaveBeenCalled();
  });
});

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
}

describe('the change feed', () => {
  beforeEach(() => {
    FakeEventSource.all = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  it('opens one feed for the tab and passes on the valid changes', () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = onStorageChange(a);
    const stopB = onStorageChange(b);
    expect(FakeEventSource.all).toHaveLength(1);
    const [feed] = FakeEventSource.all;
    expect(feed.url).toBe('/api/storage/events');

    feed.onmessage?.({ data: JSON.stringify({ v: 1, kind: 'prompts' }) });
    feed.onmessage?.({ data: 'not json' });
    feed.onmessage?.({ data: JSON.stringify({ v: 2, kind: 'prompts' }) });
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith({ v: 1, kind: 'prompts' });
    expect(b).toHaveBeenCalledTimes(1);

    stopA();
    emitStorageChange({ v: 1, kind: 'messages', conversationId: 'c1' });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    stopB();
    expect(feed.closed).toBe(true);
  });

  it('opens the feed again after an error with a backoff of 1, 2, 5, then 10 s', () => {
    vi.useFakeTimers();
    const stop = onStorageChange(() => {});
    const waits = [1000, 2000, 5000, 10_000, 10_000];
    for (const [i, wait] of waits.entries()) {
      const feed = FakeEventSource.all[i];
      feed.onerror?.();
      expect(feed.closed).toBe(true);
      vi.advanceTimersByTime(wait - 1);
      expect(FakeEventSource.all).toHaveLength(i + 1);
      vi.advanceTimersByTime(1);
      expect(FakeEventSource.all).toHaveLength(i + 2);
    }
    // An open feed starts the backoff again
    const feed = FakeEventSource.all.at(-1)!;
    feed.onopen?.();
    feed.onerror?.();
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.all).toHaveLength(waits.length + 2);

    // An error while no feed is open waits; the last listener's stop ends the wait
    FakeEventSource.all.at(-1)!.onerror?.();
    stop();
    vi.advanceTimersByTime(10_000);
    expect(FakeEventSource.all).toHaveLength(waits.length + 2);
  });

  it('opens no feed while a transport runs the ops in process', () => {
    setStorageTransport(async () => null);
    const stop = onStorageChange(() => {});
    expect(FakeEventSource.all).toHaveLength(0);
    stop();
  });
});
