/**
 * The `ask_user` tool: the model asks the user 1 to 4 multiple-choice questions in the middle of
 * a reply and continues the same reply with the answers. Shared by the browser and the server,
 * so no DOM or Node imports.
 *
 * The flow: the server sends `{ askUser }` with a server-made `requestId`, the browser posts the
 * answer to `POST /api/ask-user/answer`, and the tool returns the answers to the model. The tool
 * output (`AskUserResult`) is also what the chat stores with the reply.
 */
import { isRecord } from './isRecord.ts';

export const ASK_USER_TOOL = 'ask_user';

/** The body limit of POST /api/ask-user/answer */
export const ASK_USER_ANSWER_BODY_LIMIT = 8 * 1024;

/** The time to answer, in minutes (the **Time to answer a question** preference) */
export const ASK_USER_TIMEOUT_MINUTES = [2, 5, 10, 20, 30] as const;
const DEFAULT_TIMEOUT_MINUTES = 10;

/** The tool result when no answer came in time */
export const ASK_USER_NO_ANSWER = 'The user did not answer in time.';

export const ASK_USER_LIMITS = {
  questions: 4,
  minOptions: 2,
  maxOptions: 4,
  header: 40,
  question: 500,
  label: 100,
  description: 300,
  other: 1000,
} as const;
const LIMITS = ASK_USER_LIMITS;

interface AskUserOption {
  label: string;
  description?: string;
}

export interface AskUserQuestion {
  /** A short tag, for example "Format" */
  header: string;
  question: string;
  options: AskUserOption[];
  /** True: the user can pick more than one option */
  multiSelect: boolean;
}

/** SSE `{ askUser }`: an open question set */
export interface AskUserRequest {
  /** Made by the server for this question set; the answer names it */
  requestId: string;
  toolCallId: string;
  questions: AskUserQuestion[];
  /** When the wait ends, in ms since the epoch. The server and the browser share the clock. */
  expiresAt?: number;
}

/** The answer to one question: option labels, and the text of "Other" */
export interface AskUserAnswer {
  selected: string[];
  other?: string;
}

/** The tool output: what the model gets and what the chat stores */
export type AskUserResult =
  | { answered: true; answers: (Pick<AskUserQuestion, 'header' | 'question'> & AskUserAnswer)[] }
  | { answered: false; reason: string };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

function parseQuestion(value: unknown, n: number): Parsed<AskUserQuestion> {
  const fail = (what: string) => ({ ok: false as const, error: `Question ${n}: ${what}` });
  if (!isRecord(value)) return fail('send an object');
  const { header, question, options, multiSelect } = value;
  if (!text(header, LIMITS.header)) return fail(`header must be 1 to ${LIMITS.header} characters`);
  if (!text(question, LIMITS.question)) {
    return fail(`question must be 1 to ${LIMITS.question} characters`);
  }
  if (multiSelect !== undefined && typeof multiSelect !== 'boolean') {
    return fail('multiSelect must be a boolean');
  }
  if (
    !Array.isArray(options) ||
    options.length < LIMITS.minOptions ||
    options.length > LIMITS.maxOptions
  ) {
    return fail(`give ${LIMITS.minOptions} to ${LIMITS.maxOptions} options`);
  }
  const parsed: AskUserOption[] = [];
  for (const option of options) {
    if (!isRecord(option) || !text(option.label, LIMITS.label)) {
      return fail(`each option label must be 1 to ${LIMITS.label} characters`);
    }
    const { label, description } = option;
    if (description !== undefined && description !== '' && !text(description, LIMITS.description)) {
      return fail(`an option description must be at most ${LIMITS.description} characters`);
    }
    if (parsed.some((o) => o.label === label)) return fail('option labels must be different');
    parsed.push({ label, ...(typeof description === 'string' && description && { description }) });
  }
  return {
    ok: true,
    value: { header, question, options: parsed, multiSelect: multiSelect === true },
  };
}

/** Checks the tool input `{ questions }`. The error tells the model what to fix. */
export function parseAskUserInput(value: unknown): Parsed<{ questions: AskUserQuestion[] }> {
  if (!isRecord(value) || !Array.isArray(value.questions)) {
    return { ok: false, error: 'Send { questions: [...] }' };
  }
  const { questions } = value;
  if (questions.length < 1 || questions.length > LIMITS.questions) {
    return { ok: false, error: `Ask 1 to ${LIMITS.questions} questions` };
  }
  const parsed: AskUserQuestion[] = [];
  for (const [i, question] of questions.entries()) {
    const result = parseQuestion(question, i + 1);
    if (!result.ok) return result;
    parsed.push(result.value);
  }
  return { ok: true, value: { questions: parsed } };
}

/** The `askUser` SSE event, or undefined when it is not valid */
export function parseAskUserRequest(value: unknown): AskUserRequest | undefined {
  if (!isRecord(value) || !text(value.requestId, 200) || !text(value.toolCallId, 200)) {
    return undefined;
  }
  const input = parseAskUserInput(value);
  if (!input.ok) return undefined;
  const { expiresAt } = value;
  return {
    requestId: value.requestId,
    toolCallId: value.toolCallId,
    ...input.value,
    ...(typeof expiresAt === 'number' && Number.isFinite(expiresAt) && { expiresAt }),
  };
}

/** Checks the body of POST /api/ask-user/answer. The registry checks the labels. */
export function parseAskUserAnswerBody(
  value: unknown
): Parsed<{ requestId: string; answers: AskUserAnswer[] }> {
  if (!isRecord(value)) return { ok: false, error: 'Send the answer as a JSON object' };
  const { requestId, answers } = value;
  if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) {
    return { ok: false, error: 'The request id is not valid' };
  }
  if (!Array.isArray(answers) || answers.length < 1 || answers.length > LIMITS.questions) {
    return { ok: false, error: 'The answers are not valid' };
  }
  const parsed: AskUserAnswer[] = [];
  for (const answer of answers) {
    if (
      !isRecord(answer) ||
      !Array.isArray(answer.selected) ||
      answer.selected.length > LIMITS.maxOptions ||
      !answer.selected.every((label) => text(label, LIMITS.label)) ||
      (answer.other !== undefined && typeof answer.other !== 'string') ||
      (typeof answer.other === 'string' && answer.other.length > LIMITS.other)
    ) {
      return { ok: false, error: 'The answers are not valid' };
    }
    const other = typeof answer.other === 'string' ? answer.other.trim() : '';
    parsed.push({ selected: answer.selected as string[], ...(other && { other }) });
  }
  return { ok: true, value: { requestId, answers: parsed } };
}

/**
 * True when the answers fit the questions: one answer for each question, only listed labels,
 * at least one choice, and exactly one choice for a single-choice question ("Other" counts).
 */
export function answersFit(questions: AskUserQuestion[], answers: AskUserAnswer[]): boolean {
  return (
    answers.length === questions.length &&
    questions.every((q, i) => {
      const { selected, other } = answers[i];
      const count = selected.length + (other ? 1 : 0);
      return (
        new Set(selected).size === selected.length &&
        selected.every((label) => q.options.some((o) => o.label === label)) &&
        (q.multiSelect ? count >= 1 : count === 1)
      );
    })
  );
}

/** A stored or streamed tool output, or undefined when it is not one */
export function parseAskUserResult(value: unknown): AskUserResult | undefined {
  if (!isRecord(value)) return undefined;
  if (value.answered === false) {
    return { answered: false, reason: typeof value.reason === 'string' ? value.reason : '' };
  }
  if (value.answered !== true || !Array.isArray(value.answers)) return undefined;
  const answers = value.answers.filter(
    (a): a is Extract<AskUserResult, { answered: true }>['answers'][number] =>
      isRecord(a) &&
      typeof a.header === 'string' &&
      typeof a.question === 'string' &&
      Array.isArray(a.selected) &&
      a.selected.every((s) => typeof s === 'string') &&
      (a.other === undefined || typeof a.other === 'string')
  );
  return { answered: true, answers };
}

/** "Budget: Medium · Style: Solo, Other text", or "Not answered" */
export function askUserSummary(result: AskUserResult): string {
  if (!result.answered) return 'Not answered';
  return result.answers
    .map((a) => `${a.header}: ${[...a.selected, ...(a.other ? [a.other] : [])].join(', ')}`)
    .join(' · ');
}

/** The open `ask_user` question set of a tool call, if any */
export function openAskUser(part: {
  status: string;
  askUser?: AskUserRequest;
}): AskUserRequest | undefined {
  return part.status === 'pending' ? part.askUser : undefined;
}

/** The time to answer from the request, in ms: a listed value, else 10 minutes */
export function askUserTimeoutMs(minutes: unknown): number {
  const listed = (ASK_USER_TIMEOUT_MINUTES as readonly unknown[]).includes(minutes);
  return (listed ? (minutes as number) : DEFAULT_TIMEOUT_MINUTES) * 60_000;
}
