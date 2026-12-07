/**
 * Import a Kiro session into a conversation, and add the turns that Kiro made later (K7). The
 * messages come from the open route (`kiroService.openSession`), which reads them from Kiro's
 * replay of the session. Each write is one storage operation, which the local server runs in one
 * transaction, so a chat is never half imported.
 */
import type { Conversation } from '../db';
import type { KiroSessionOpenResponse } from '../utils/kiroSessions';
import type { KiroModelRef } from '../utils/storageApi';
import { call } from './storageClient';

export type { KiroModelRef };

/** Kiro's own choice of model, for a session whose model Kiro does not say */
export const KIRO_AUTO_MODEL: KiroModelRef = { id: 'auto', name: 'auto' };

/** The conversation that holds this Kiro session, if one does */
export async function findConversationByKiroSession(
  sessionId: string
): Promise<Conversation | undefined> {
  return call('kiro.findBySession', { sessionId });
}

/**
 * Makes a conversation from a Kiro session and returns its id. When a conversation already
 * holds the session (a second click, or another tab), returns that one and changes nothing.
 * `fallbackModel` is used when Kiro does not say the session's model.
 */
export async function importKiroSession(
  sessionId: string,
  session: KiroSessionOpenResponse,
  fallbackModel: KiroModelRef
): Promise<string> {
  return call('kiro.importSession', { sessionId, session, fallbackModel });
}

/**
 * Adds the turns that Kiro made after the conversation's last import or sync (turns in the
 * terminal) at the end of the chat. `session` must hold only the turns after the stored
 * `kiro.turns` (the open route with `skipTurns`). When Kiro's history is shorter than the stored
 * count, nothing is added: the chat keeps its messages. Returns how many messages were added.
 *
 * `skipTurns` is the count that the request sent. When the stored count differs now (another tab
 * or a reply stored turns meanwhile), the answer is old and nothing is added or written.
 */
export async function appendKiroTurns(
  conversationId: string,
  session: KiroSessionOpenResponse,
  skipTurns: number
): Promise<number> {
  return call('kiro.appendTurns', { conversationId, session, skipTurns });
}

/**
 * Stores the turn count of a chat that has none (D24, K11): a chat made before K7, or a chat whose
 * last send could not know whether it held every turn. `session` is a count-only answer of the
 * open route (`KIRO_COUNT_ONLY_SKIP`). Adds no message: the app cannot tell which of Kiro's turns
 * the chat holds, so turns that Kiro made before this count (in the terminal) are not imported.
 * Turns after it sync as usual. Returns false when the chat changed meanwhile (another session, or
 * a count already stored).
 */
export async function backfillKiroTurns(
  conversationId: string,
  sessionId: string,
  session: KiroSessionOpenResponse
): Promise<boolean> {
  return call('kiro.backfillTurns', { conversationId, sessionId, session });
}
