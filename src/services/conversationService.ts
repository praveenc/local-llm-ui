/**
 * Service for managing conversations and messages. They live in the local server's database
 * (design 0002): each method runs one storage operation, in one transaction on the server.
 */
import type {
  Conversation,
  CreateMessageInput,
  KiroConversationSession,
  Message,
  MessageFeedback,
  NewAttachment,
  Provider,
  StoredAttachment,
} from '../db';
import type { SessionOptionValues } from '../utils/sessionOptions';
import { StorageError } from '../utils/storageApi';
import { call, readStorageFile } from './storageClient';

export const conversationService = {
  /**
   * Create a new conversation
   */
  async create(title?: string): Promise<Conversation> {
    return call('conversations.create', title ? { title } : {});
  },

  /**
   * Get a conversation by ID
   */
  async get(id: string): Promise<Conversation | undefined> {
    return call('conversations.get', { id });
  },

  /**
   * Change only the title. The date of the last message (updatedAt) stays, so a renamed
   * chat keeps its place in the sidebar's date groups.
   */
  async rename(id: string, title: string): Promise<void> {
    await call('conversations.rename', { id, title });
  },

  /**
   * Store or clear the chat's Kiro session. Does not change updatedAt, like rename. For the same
   * session, the stored option values stay: only `setKiroSessionOptions` changes them (K9).
   */
  async setKiroSession(id: string, kiro: KiroConversationSession | undefined): Promise<void> {
    await call('conversations.setKiroSession', kiro ? { id, kiro } : { id });
  },

  /**
   * The option values that the chat's Kiro session reported (K9). Ignored when the chat holds
   * another session now.
   */
  async setKiroSessionOptions(
    id: string,
    sessionId: string,
    options: SessionOptionValues
  ): Promise<void> {
    await call('conversations.setKiroSessionOptions', { id, sessionId, options });
  },

  /**
   * The chat's picks that no Kiro reply has applied yet (D27); undefined or empty removes them.
   * Writes nothing when the stored picks are the same, or the chat does not exist.
   */
  async setKiroPicks(id: string, picks: SessionOptionValues | undefined): Promise<void> {
    await call('conversations.setKiroPicks', picks ? { id, picks } : { id });
  },

  /**
   * Kiro's short title replaces the automatic one, never a title that the user set. A title
   * counts as automatic when it is not marked as edited and still equals the title made from the
   * first user message (a chat renamed before `titleEdited` existed has no flag), or when it is
   * Kiro's own title from earlier (`titleFromKiro`). Does not change updatedAt, like rename.
   */
  async setTitleFromKiro(id: string, title: string): Promise<void> {
    await call('conversations.setTitleFromKiro', { id, title });
  },

  /**
   * Permanently delete a conversation, its messages, and its files
   */
  async delete(id: string): Promise<void> {
    await call('conversations.delete', { id });
  },

  /**
   * Add a message to a conversation. The server stores the files of a user message with it, and
   * the message keeps their names, formats, and sizes (D-C). Over the storage cap the message is
   * saved with the metadata only (`kept: false`). When the write with the files fails for another
   * reason, the message is saved again without the bytes: the text is never lost.
   * The message gets the next sequence of its conversation. Returns undefined, and stores
   * nothing, when the conversation does not exist (it was deleted while a reply ran).
   */
  async addMessage(
    input: Omit<CreateMessageInput, 'sequence'>,
    files?: NewAttachment[]
  ): Promise<Message | undefined> {
    try {
      return await call('messages.add', files ? { input, files } : { input });
    } catch (err) {
      if (!files?.some((file) => file.data)) throw err;
      console.error(
        `Could not keep the attached files (${err instanceof StorageError ? err.code : 'error'}); the message is saved without them`
      );
      return call('messages.add', {
        input,
        files: files.map((file) => ({ ...file, data: undefined })),
      });
    }
  },

  /** The stored file bytes of a conversation's messages */
  async getAttachments(conversationId: string): Promise<StoredAttachment[]> {
    const files = await call('files.list', { conversationId });
    return Promise.all(
      files.map(async (file) => ({ ...file, data: await readStorageFile(file.id) }))
    );
  },

  /**
   * Set or clear the user's feedback on a message. Does not touch the
   * conversation's updatedAt, so rating a message does not reorder the list.
   */
  async setMessageFeedback(messageId: string, feedback: MessageFeedback | null): Promise<void> {
    await call('messages.setFeedback', { id: messageId, feedback });
  },

  /**
   * Get messages for a conversation (ordered by sequence)
   */
  async getMessages(
    conversationId: string,
    options?: { limit?: number; offset?: number }
  ): Promise<Message[]> {
    const { limit, offset } = options ?? {};
    // A limit of 0 means no limit, as before
    return call('messages.list', {
      conversationId,
      ...(limit && { limit }),
      ...(offset && { offset }),
    });
  },

  /**
   * Get the newest message, in one conversation or across all of them
   */
  async getLatestMessage(conversationId?: string): Promise<Message | undefined> {
    return call('messages.latest', conversationId ? { conversationId } : {});
  },

  /**
   * Get the newest message sent with a provider, across all conversations
   */
  async getLatestMessageForProvider(provider: Provider): Promise<Message | undefined> {
    return call('messages.latestForProvider', { provider });
  },

  /**
   * Delete messages after a certain sequence number (inclusive)
   * Used for regeneration to remove old responses and subsequent messages
   */
  async deleteMessagesFromSequence(conversationId: string, fromSequence: number): Promise<number> {
    return call('messages.deleteFromSequence', { conversationId, fromSequence });
  },

  /**
   * Create a new conversation that holds a copy of the first `messageCount`
   * messages (by sequence) of the source conversation, with their files. The source is not
   * changed. `messageIds` maps each copied message's id to the id of its copy.
   */
  async fork(
    sourceId: string,
    messageCount: number
  ): Promise<Conversation & { messageIds: Map<string, string> }> {
    return call('conversations.fork', { sourceId, messageCount });
  },

  /**
   * Clear all conversations and messages
   */
  async clearAll(): Promise<void> {
    await call('conversations.clearAll', {});
  },
};
