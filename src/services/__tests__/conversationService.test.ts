import { describe, expect, it } from 'vitest';

import { patchConversation, withInMemoryStorage } from '../../test/storageHarness';
import { StorageError } from '../../utils/storageApi';
import { conversationService } from '../conversationService';

withInMemoryStorage();

async function storedMessage() {
  const { id } = await conversationService.create();
  const message = await conversationService.addMessage({
    conversationId: id,
    role: 'assistant',
    content: 'Hi',
    createdAt: new Date(),
    provider: 'ollama',
    modelId: 'm',
    modelName: 'M',
  });
  return { conversationId: id, messageId: message!.id };
}

const feedbackOf = async (conversationId: string) =>
  (await conversationService.getMessages(conversationId))[0].feedback;

describe('conversationService.setMessageFeedback', () => {
  it('stores the rating on the message', async () => {
    const { conversationId, messageId } = await storedMessage();
    await conversationService.setMessageFeedback(messageId, 'helpful');
    expect(await feedbackOf(conversationId)).toBe('helpful');
  });

  it('clears the rating when given null', async () => {
    const { conversationId, messageId } = await storedMessage();
    await conversationService.setMessageFeedback(messageId, 'helpful');
    await conversationService.setMessageFeedback(messageId, null);
    expect(await feedbackOf(conversationId)).toBeUndefined();
  });

  it('fails when the message has no row', async () => {
    const error = await conversationService
      .setMessageFeedback('gone', 'helpful')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    expect(error).toMatchObject({ code: 'not-found' });
  });

  it('does not fail when the value is already stored', async () => {
    const { messageId } = await storedMessage();
    await conversationService.setMessageFeedback(messageId, 'helpful');
    await expect(conversationService.setMessageFeedback(messageId, 'helpful')).resolves.toBe(
      undefined
    );
  });
});

describe('conversationService.rename', () => {
  it('changes only the title, so updatedAt keeps the date of the last message', async () => {
    const { conversationId } = await storedMessage();
    await patchConversation(conversationId, { titleFromKiro: true });
    const before = (await conversationService.get(conversationId))!;

    await conversationService.rename(conversationId, 'New name');

    const after = await conversationService.get(conversationId);
    expect(after).toMatchObject({ title: 'New name', titleEdited: true });
    expect(after?.titleFromKiro).toBeFalsy();
    expect(after?.updatedAt).toEqual(before.updatedAt);
  });
});
