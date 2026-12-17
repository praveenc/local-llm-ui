/**
 * The `ask_user` tool and POST /api/ask-user/answer (SEC-26).
 *
 * The tool sends the `askUser` SSE event with a server-made `requestId` and waits. The route
 * answers it with `{ requestId, answers }`, and the tool returns the answers to the model, so the
 * model continues the same reply. A question ends at the answer, at the time limit (the tool then
 * returns "no answer"), or when the request's signal aborts (Stop, a closed page). The registry
 * holds no question after its tool call ends. Kiro has its own questions (server/kiro/).
 */
import { jsonSchema, tool } from 'ai';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  ASK_USER_ANSWER_BODY_LIMIT,
  ASK_USER_NO_ANSWER,
  ASK_USER_LIMITS as L,
  answersFit,
  parseAskUserAnswerBody,
  parseAskUserInput,
} from '../src/utils/askUser.ts';
import type { AskUserAnswer, AskUserQuestion, AskUserResult } from '../src/utils/askUser.ts';
import { readBodyWithLimit, sendJson } from './security.ts';

/** How often an open question sends a `: ping` comment, so a tunnel keeps the idle stream */
const PING_MS = 15_000;

const open = new Map<
  string,
  { questions: AskUserQuestion[]; finish(answers?: AskUserAnswer[]): void }
>();

/** Wait for the answer; undefined at the time limit or when the signal aborts */
function waitForAnswer(
  requestId: string,
  questions: AskUserQuestion[],
  { signal, timeoutMs, ping }: { signal?: AbortSignal; timeoutMs: number; ping(): void }
): Promise<AskUserAnswer[] | undefined> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(undefined);
    const finish = (answers?: AskUserAnswer[]) => {
      clearTimeout(timer);
      clearInterval(pinger);
      signal?.removeEventListener('abort', onAbort);
      open.delete(requestId);
      resolve(answers);
    };
    const onAbort = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    const pinger = setInterval(ping, PING_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    open.set(requestId, { questions, finish });
  });
}

/** Answer one open question set. `unknown`: none open with this id (never asked, or ended). */
export function answerAskUser(
  requestId: string,
  answers: AskUserAnswer[]
): 'answered' | 'unknown' | 'invalid' {
  const entry = open.get(requestId);
  if (!entry) return 'unknown';
  if (!answersFit(entry.questions, answers)) return 'invalid';
  entry.finish(answers);
  return 'answered';
}

/** The number of open question sets, for tests */
export const openAskUserCount = () => open.size;

const string = (maxLength: number, description: string) => ({
  type: 'string' as const,
  minLength: 1,
  maxLength,
  description,
});

const INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    questions: {
      type: 'array' as const,
      minItems: 1,
      maxItems: L.questions,
      items: {
        type: 'object' as const,
        properties: {
          header: string(L.header, 'A short tag for the question, for example "Format"'),
          question: string(L.question, 'The question, as one clear sentence'),
          options: {
            type: 'array' as const,
            minItems: L.minOptions,
            maxItems: L.maxOptions,
            items: {
              type: 'object' as const,
              properties: {
                label: string(L.label, 'The choice, in a few words'),
                description: string(L.description, 'What the choice means (optional)'),
              },
              required: ['label'],
            },
          },
          multiSelect: { type: 'boolean' as const, description: 'True to allow several choices' },
        },
        required: ['header', 'question', 'options'],
      },
    },
  },
  required: ['questions'],
};

/**
 * The tool for one request. `write` sends a chunk on the request's SSE stream. The signal of
 * `streamText` comes in the tool's options and ends the wait.
 */
export function createAskUserTool(write: (chunk: string) => void, timeoutMs: number) {
  return tool({
    description:
      'Ask the user 1 to 4 multiple-choice questions and wait for the answers. Use it when the request is unclear or a choice changes the result. The user can also type their own answer. You get the answers as the tool result; then continue.',
    inputSchema: jsonSchema<{ questions: AskUserQuestion[] }>(INPUT_SCHEMA, {
      validate: (value) => {
        const parsed = parseAskUserInput(value);
        return parsed.ok
          ? { success: true, value: parsed.value }
          : { success: false, error: new Error(parsed.error) };
      },
    }),
    execute: async ({ questions }, { toolCallId, abortSignal }): Promise<AskUserResult> => {
      // The reply stopped: no question to a browser that has left
      if (abortSignal?.aborted) return { answered: false, reason: ASK_USER_NO_ANSWER };
      const requestId = randomUUID();
      const expiresAt = Date.now() + timeoutMs;
      const event = { askUser: { requestId, toolCallId, questions, expiresAt } };
      write(`data: ${JSON.stringify(event)}\n\n`);
      const answers = await waitForAnswer(requestId, questions, {
        signal: abortSignal,
        timeoutMs,
        ping: () => write(': ping\n\n'),
      });
      if (!answers) return { answered: false, reason: ASK_USER_NO_ANSWER };
      return {
        answered: true,
        answers: questions.map((q, i) => ({
          header: q.header,
          question: q.question,
          ...answers[i],
        })),
      };
    },
  });
}

const RESULT_STATUS = { answered: 200, unknown: 404, invalid: 400 } as const;
const RESULT_TEXT = {
  answered: undefined,
  unknown: 'This question has ended',
  invalid: 'The answers do not fit the questions',
} as const;

/** POST /api/ask-user/answer: `{ requestId, answers }`, JSON, at most 8 KB */
export async function handleAskUserAnswer(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Use POST' });
    return;
  }
  const body = await readBodyWithLimit(req, res, ASK_USER_ANSWER_BODY_LIMIT);
  if (body === null) return;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    sendJson(res, 400, { error: 'The request body is not valid JSON' });
    return;
  }
  const parsed = parseAskUserAnswerBody(json);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error });
    return;
  }
  const result = answerAskUser(parsed.value.requestId, parsed.value.answers);
  // The result only: never the answers, the questions, or the request id
  console.log(`[ask-user] answer: ${result}`);
  const error = RESULT_TEXT[result];
  sendJson(res, RESULT_STATUS[result], error ? { error } : { answered: true });
}
