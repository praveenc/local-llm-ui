/**
 * A message save read the next sequence (getNextSequence) outside the transaction that added
 * the message, and the [conversationId+sequence] index is not unique. Two saves for one chat
 * that interleave (two tabs, an old run after the 5 s wait, a send during a Kiro sync) stored
 * two rows with one sequence. `addMessage` now gives the sequence in its own transaction.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '../../db';
import { conversationService } from '../conversationService';

const save = (conversationId: string, content: string) =>
  conversationService.addMessage({
    conversationId,
    role: 'user',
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

describe('two saves for one chat at the same time', () => {
  it('gives each stored message its own sequence', async () => {
    const { id } = await conversationService.create();
    await save(id, 'first');

    // Two senders (two tabs) save at the same time
    await Promise.all([save(id, 'from tab A'), save(id, 'from tab B')]);

    const sequences = (await conversationService.getMessages(id)).map((m) => m.sequence);
    expect(sequences).toHaveLength(3);
    // No two rows of the chat share a sequence
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(sequences).toEqual([1, 2, 3]);
  });
});
