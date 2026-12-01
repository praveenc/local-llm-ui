/**
 * The open permission questions of all prompts, for answers that come in a separate request.
 *
 * `ask` keeps a question under its server-made `requestId` until it is answered or its signal
 * aborts (the prompt ended, was cancelled, or the agent's timeout answered for it). `answer`
 * accepts only an option that the question itself lists, answers once, and then forgets the
 * question. The registry has no timer of its own: the agent ends every question. `onAnswered`
 * runs after `answer` accepts an answer, with the tool call id, the kind of the option, and the
 * question's own `_meta`. The registry does not read `_meta`: the harness adapter does.
 */
import type { PermissionDecision, PromptPermissionHandler } from './permissions.ts';
import type { Loose, PermissionOption } from './types.ts';

export type PermissionAnswerResult = 'answered' | 'unknown' | 'invalid-option';

export interface PermissionRegistry {
  /** The prompt's permission handler: waits for `answer`, or `cancelled` when the signal aborts */
  ask: PromptPermissionHandler;
  /** `unknown`: no open question has this id (never asked, answered, or ended) */
  answer(requestId: string, optionId: string): PermissionAnswerResult;
  /** The number of open questions */
  readonly size: number;
}

/** One accepted answer, for `onAnswered` */
export interface PermissionAnswered {
  toolCallId: string;
  /** The kind of the chosen option, as the agent sent it */
  kind: string;
  /** The question's own `_meta`, as the agent sent it, for the harness adapter */
  meta?: Loose;
}

export interface PermissionRegistryOptions {
  /** Runs when `answer` accepts an answer. An error in it does not change the answer. */
  onAnswered?(answered: PermissionAnswered): void;
}

interface Entry {
  toolCallId: string;
  meta?: Loose;
  options: PermissionOption[];
  resolve(decision: PermissionDecision): void;
}

export function createPermissionRegistry(
  options: PermissionRegistryOptions = {}
): PermissionRegistry {
  const open = new Map<string, Entry>();

  const ask: PromptPermissionHandler = (question) => {
    const { requestId, signal } = question;
    if (signal.aborted || open.has(requestId)) return 'cancelled';
    return new Promise<PermissionDecision>((resolve) => {
      const onAbort = () => {
        if (open.get(requestId) !== entry) return;
        open.delete(requestId);
        resolve('cancelled');
      };
      const entry: Entry = {
        toolCallId: question.toolCallId,
        meta: question.meta,
        options: question.options,
        resolve: (decision) => {
          signal.removeEventListener('abort', onAbort);
          resolve(decision);
        },
      };
      open.set(requestId, entry);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  };

  return {
    ask,
    answer(requestId, optionId) {
      const entry = open.get(requestId);
      if (!entry) return 'unknown';
      const option = entry.options.find((o) => o.optionId === optionId);
      if (!option) return 'invalid-option';
      open.delete(requestId);
      entry.resolve({ optionId });
      try {
        options.onAnswered?.({
          toolCallId: entry.toolCallId,
          kind: option.kind,
          ...(entry.meta !== undefined && { meta: entry.meta }),
        });
      } catch {
        // The answer is already sent to the agent: a failed callback does not change it
      }
      return 'answered';
    },
    get size() {
      return open.size;
    },
  };
}
