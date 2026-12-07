/**
 * The bytes of attached files (#102, D-C), with the real storage on in-memory SQLite: written
 * with the message, read back, removed and copied with it, and never at the cost of the message
 * text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Storage } from '../../../server/storage/index.ts';
import { ATTACHMENT_STORAGE_CAP } from '../../../server/storage/repository.ts';
import type { NewAttachment } from '../../db';
import { countRows, seedRows, withInMemoryStorage } from '../../test/storageHarness';
import { StorageError } from '../../utils/storageApi';
import { conversationService } from '../conversationService';

const harness = withInMemoryStorage();

// The cap itself is server logic: server/storage/__tests__/repository.test.ts covers it

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const PDF = [37, 80, 68, 70, 45];

const file = (name: string, format: string, mediaType: string, bytes: number[]): NewAttachment => ({
  name,
  format,
  mediaType,
  size: bytes.length,
  data: new Uint8Array(bytes).buffer,
});

const userMessage = (conversationId: string, n: number, content = `question ${n}`) => ({
  conversationId,
  role: 'user' as const,
  content,
  createdAt: new Date(),
  provider: 'bedrock' as const,
  modelId: 'anthropic.claude',
  modelName: 'Claude',
});

const bytesOf = (data: ArrayBuffer) => [...new Uint8Array(data)];

afterEach(() => {
  vi.restoreAllMocks();
});

/** The next `errors.length` writes of a message fail with these errors, in order */
function failMessageWrites(...errors: Error[]) {
  const { storage } = harness;
  const handle = storage.handle.bind(storage);
  vi.spyOn(storage, 'handle').mockImplementation(((op, args) => {
    const error = op === 'messages.add' ? errors.shift() : undefined;
    if (error) throw error;
    return handle(op, args);
  }) as Storage['handle']);
}

describe('conversationService attachments', () => {
  it('stores the files with the user message and reads the bytes back', async () => {
    const { id } = await conversationService.create();
    const saved = (await conversationService.addMessage(userMessage(id, 1, 'see these'), [
      file('photo.png', 'png', 'image/png', PNG),
      file('report.pdf', 'pdf', 'application/pdf', PDF),
    ]))!;

    expect(saved.attachments).toEqual([
      { id: expect.any(String), name: 'photo.png', format: 'png', sizeBytes: 8, kept: true },
      { id: expect.any(String), name: 'report.pdf', format: 'pdf', sizeBytes: 5, kept: true },
    ]);
    const [stored] = await conversationService.getMessages(id);
    expect(stored.content).toBe('see these');
    expect(stored.attachments).toEqual(saved.attachments);

    const rows = await conversationService.getAttachments(id);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const png = byId.get(saved.attachments![0].id)!;
    expect(png).toMatchObject({ messageId: saved.id, conversationId: id, mediaType: 'image/png' });
    expect(bytesOf(png.data)).toEqual(PNG);
    expect(bytesOf(byId.get(saved.attachments![1].id)!.data)).toEqual(PDF);
    // The conversation counts the message once
    expect((await conversationService.get(id))?.messageCount).toBe(1);
  });

  it('stores no message and no file for a conversation that does not exist', async () => {
    const saved = await conversationService.addMessage(userMessage('gone', 1), [
      file('photo.png', 'png', 'image/png', PNG),
    ]);

    expect(saved).toBeUndefined();
    expect(await countRows()).toMatchObject({ messages: 0, files: 0 });
  });

  it('removes the rows with the conversation, from a sequence on, and with clearAll', async () => {
    const a = await conversationService.create();
    const b = await conversationService.create();
    const first = (await conversationService.addMessage(userMessage(a.id, 1), [
      file('one.png', 'png', 'image/png', PNG),
    ]))!;
    await conversationService.addMessage(userMessage(a.id, 2), [
      file('two.pdf', 'pdf', 'application/pdf', PDF),
    ]);
    await conversationService.addMessage(userMessage(b.id, 1), [
      file('other.png', 'png', 'image/png', PNG),
    ]);

    await conversationService.deleteMessagesFromSequence(a.id, 2);
    const left = await conversationService.getAttachments(a.id);
    expect(left.map((row) => row.messageId)).toEqual([first.id]);

    await conversationService.delete(a.id);
    expect(await conversationService.getAttachments(a.id)).toEqual([]);
    expect(await conversationService.getAttachments(b.id)).toHaveLength(1);

    await conversationService.clearAll();
    expect((await countRows()).files).toBe(0);
  });

  it('adds a file part for each file, and a fork points it at the copied row', async () => {
    const { id } = await conversationService.create();
    const input = { ...userMessage(id, 1, 'see'), parts: [{ type: 'text' as const, text: 'see' }] };
    const saved = (await conversationService.addMessage(input, [
      file('photo.png', 'png', 'image/png', PNG),
    ]))!;
    const fileId = saved.attachments![0].id;
    expect(saved.parts).toEqual([
      { type: 'text', text: 'see' },
      { type: 'file', attachmentId: fileId },
    ]);

    const fork = await conversationService.fork(id, 1);
    const [copy] = await conversationService.getMessages(fork.id);
    expect(copy.parts?.[1]).toEqual({ type: 'file', attachmentId: copy.attachments![0].id });
    expect(copy.attachments![0].id).not.toBe(fileId);
  });

  it('copies the rows to a fork with the new message ids', async () => {
    const { id } = await conversationService.create();
    const source = (await conversationService.addMessage(userMessage(id, 1), [
      file('photo.png', 'png', 'image/png', PNG),
    ]))!;
    await conversationService.addMessage(userMessage(id, 2), [
      file('later.pdf', 'pdf', 'application/pdf', PDF),
    ]);

    const fork = await conversationService.fork(id, 1);
    const [copy] = await conversationService.getMessages(fork.id);
    expect(copy.id).not.toBe(source.id);
    const rows = await conversationService.getAttachments(fork.id);
    // Only the files of the copied message
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      messageId: copy.id,
      conversationId: fork.id,
      name: 'photo.png',
    });
    expect(rows[0].id).not.toBe(source.attachments![0].id);
    expect(copy.attachments).toEqual([{ ...source.attachments![0], id: rows[0].id }]);
    expect(bytesOf(rows[0].data)).toEqual(PNG);

    // The source keeps its own rows
    expect(await conversationService.getAttachments(id)).toHaveLength(2);
    await conversationService.delete(fork.id);
    expect(await conversationService.getAttachments(id)).toHaveLength(2);
  });

  it('a file that was not kept does not count for the cap', async () => {
    const { id } = await conversationService.create();
    const other = await conversationService.create();
    await seedRows({
      messages: [
        {
          ...userMessage(other.id, 1),
          sequence: 1,
          id: 'm0',
          attachments: [
            {
              id: 'big',
              name: 'big.pdf',
              format: 'pdf',
              sizeBytes: ATTACHMENT_STORAGE_CAP,
              kept: false,
            },
          ],
        },
      ],
    });
    const saved = (await conversationService.addMessage(userMessage(id, 1), [
      file('photo.png', 'png', 'image/png', PNG),
    ]))!;
    expect(saved.attachments?.[0].kept).toBe(true);
  });

  it('on a failure of the write with the files keeps the text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    failMessageWrites(new StorageError('unavailable', 'secret detail'));
    const { id } = await conversationService.create();
    const saved = (await conversationService.addMessage(userMessage(id, 1, 'still here'), [
      file('photo.png', 'png', 'image/png', PNG),
    ]))!;

    expect(saved.attachments?.[0].kept).toBe(false);
    const stored = await conversationService.getMessages(id);
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toBe('still here');
    expect(stored[0].attachments?.[0].kept).toBe(false);
    expect((await conversationService.get(id))?.messageCount).toBe(1);
    expect((await countRows()).files).toBe(0);
    // The log has the error code only, never the message
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0].join(' ')).toContain('unavailable');
    expect(log.mock.calls[0].join(' ')).not.toContain('secret detail');
    expect(log.mock.calls[0].every((arg) => typeof arg === 'string')).toBe(true);
  });

  it('rethrows when the write without the files also fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failMessageWrites(
      new StorageError('unavailable', 'files failed'),
      new StorageError('unavailable', 'disk gone')
    );
    const { id } = await conversationService.create();
    await expect(
      conversationService.addMessage(userMessage(id, 1), [
        file('photo.png', 'png', 'image/png', PNG),
      ])
    ).rejects.toThrow('disk gone');
    expect(await conversationService.getMessages(id)).toEqual([]);
  });

  it('does not save a message without files again when its write fails', async () => {
    failMessageWrites(new StorageError('unavailable', 'disk gone'));
    const { id } = await conversationService.create();
    await expect(conversationService.addMessage(userMessage(id, 1))).rejects.toThrow('disk gone');
    expect(await conversationService.getMessages(id)).toEqual([]);
  });

  it('keeps the metadata of a file that has no bytes (sent again after it was not kept)', async () => {
    const { id } = await conversationService.create();
    const saved = (await conversationService.addMessage(userMessage(id, 1), [
      { name: 'lost.pdf', format: 'pdf', mediaType: 'application/pdf', size: 2048 },
      file('photo.png', 'png', 'image/png', PNG),
    ]))!;
    expect(saved.attachments?.map((a) => [a.name, a.sizeBytes, a.kept])).toEqual([
      ['lost.pdf', 2048, false],
      ['photo.png', 8, true],
    ]);
    expect((await conversationService.getAttachments(id)).map((row) => row.name)).toEqual([
      'photo.png',
    ]);
  });

  it('a chat whose first message has only files gets its title from the first message with text', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage(userMessage(id, 1, ''), [
      file('report.pdf', 'pdf', 'application/pdf', PDF),
    ]);
    expect((await conversationService.get(id))?.title).toBe('New Conversation');
    await conversationService.addMessage({
      ...userMessage(id, 2, 'ok'),
      role: 'assistant',
    });
    expect((await conversationService.get(id))?.title).toBe('New Conversation');

    await conversationService.addMessage(userMessage(id, 3, 'Summarize the report'));
    expect((await conversationService.get(id))?.title).toBe('Summarize the report');

    // Later messages do not change it
    await conversationService.addMessage(userMessage(id, 4, 'And the next part'));
    expect((await conversationService.get(id))?.title).toBe('Summarize the report');
  });

  it('a renamed chat keeps its title when the first text message comes after only files', async () => {
    const { id } = await conversationService.create();
    await conversationService.addMessage(userMessage(id, 1, ''), [
      file('report.pdf', 'pdf', 'application/pdf', PDF),
    ]);
    await conversationService.rename(id, 'New Conversation');
    await conversationService.addMessage(userMessage(id, 2, 'Summarize the report'));
    expect((await conversationService.get(id))?.title).toBe('New Conversation');
  });
});
