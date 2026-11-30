/**
 * The sidebar delete waits for `replyStore.stop(id)`. After the user stops a reply
 * and opens another chat, the chat's ended entry is dismissed, and `stop` resolves at once,
 * while the stopped run still saves its reply so far. The delete then runs before that save.
 */
import { describe, expect, it } from 'vitest';

import { createReplyStore } from '../replyStore';

describe('stop() after the entry was dismissed', () => {
  it('waits for a stopped run that still saves', async () => {
    const store = createReplyStore();
    const run = store.start('chat-1', []);
    // The user stops the reply: the entry is idle, the run still saves
    void store.stop('chat-1');
    expect(store.get('chat-1')?.status).toBe('idle');
    // The user opens another chat: the ended entry goes
    store.dismiss('chat-1');

    // The user deletes chat-1 from the sidebar
    let stopResolved = false;
    void store.stop('chat-1').then(() => {
      stopResolved = true;
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(stopResolved).toBe(false);
    run.finish();
  });
});
