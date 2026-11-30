/**
 * F02: the first stored user message sets the title (messageCount 0) with no check of
 * `titleEdited`. Edit or Regenerate from the first message deletes all rows (messageCount 0),
 * so the resend replaces a title that the user set.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../conversationService';

const add = (conversationId: string, role: 'user' | 'assistant', content: string) =>
  conversationService.addMessage({
    conversationId,
    role,
    content,
    createdAt: new Date(),
    provider: 'bedrock',
    modelId: 'model-x',
    modelName: 'Model X',
  });

beforeEach(async () => {
  await db.conversations.clear();
  await db.messages.clear();
});

describe('a title that the user set survives a resend of the first message', () => {
  it('keeps the title after Edit of the first message (delete from 1, then add again)', async () => {
    const { id } = await conversationService.create();
    await add(id, 'user', 'hello');
    await add(id, 'assistant', 'hi');
    await conversationService.rename(id, 'My project');

    // What resendFrom(0, …) does: delete from sequence 1, then sendMessage stores the user message
    await conversationService.deleteMessagesFromSequence(id, 1);
    await add(id, 'user', 'hello, edited');

    expect((await conversationService.get(id))?.title).toBe('My project');
  });

  it('keeps a title from Kiro after the first message is stored again', async () => {
    const { id } = await conversationService.create();
    await add(id, 'user', 'hello');
    await db.conversations.update(id, { title: 'Kiro title', titleFromKiro: true });

    await conversationService.deleteMessagesFromSequence(id, 1);
    await add(id, 'user', 'hello, edited');

    expect((await conversationService.get(id))?.title).toBe('Kiro title');
  });
});
