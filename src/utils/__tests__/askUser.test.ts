import { describe, expect, it } from 'vitest';

import {
  answersFit,
  askUserSummary,
  askUserTimeoutMs,
  parseAskUserAnswerBody,
  parseAskUserInput,
  parseAskUserRequest,
  parseAskUserResult,
} from '../askUser';

const question = (over: Record<string, unknown> = {}) => ({
  header: 'Format',
  question: 'Which format?',
  options: [{ label: 'Table' }, { label: 'List' }],
  ...over,
});

describe('parseAskUserInput', () => {
  it('takes 1 to 4 questions and sets multiSelect to false when it is missing', () => {
    expect(parseAskUserInput({ questions: [question()] })).toEqual({
      ok: true,
      value: { questions: [{ ...question(), multiSelect: false }] },
    });
  });

  it.each([
    ['no questions', { questions: [] }, 'Ask 1 to 4 questions'],
    ['5 questions', { questions: Array(5).fill(question()) }, 'Ask 1 to 4 questions'],
    ['1 option', { questions: [question({ options: [{ label: 'A' }] })] }, 'give 2 to 4 options'],
    [
      '5 options',
      { questions: [question({ options: ['A', 'B', 'C', 'D', 'E'].map((label) => ({ label })) })] },
      'give 2 to 4 options',
    ],
    ['a long header', { questions: [question({ header: 'h'.repeat(41) })] }, 'header must be'],
    [
      'a long question',
      { questions: [question({ question: 'q'.repeat(501) })] },
      'question must be',
    ],
    [
      'a long label',
      { questions: [question({ options: [{ label: 'l'.repeat(101) }, { label: 'B' }] })] },
      'label must be',
    ],
    [
      'the same label twice',
      { questions: [question({ options: [{ label: 'A' }, { label: 'A' }] })] },
      'must be different',
    ],
    ['a string multiSelect', { questions: [question({ multiSelect: 'yes' })] }, 'multiSelect'],
    ['no list', { questions: 'x' }, 'Send { questions'],
  ])('refuses %s and says what to fix', (_name, input, error) => {
    const parsed = parseAskUserInput(input);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toContain(error);
  });
});

describe('parseAskUserRequest', () => {
  it('reads a valid event and drops an event with bad questions', () => {
    const event = { requestId: 'r', toolCallId: 'c', questions: [question()] };
    expect(parseAskUserRequest(event)?.questions[0].header).toBe('Format');
    expect(parseAskUserRequest({ ...event, questions: [] })).toBeUndefined();
    expect(parseAskUserRequest({ ...event, requestId: '' })).toBeUndefined();
  });

  it('keeps a numeric deadline and drops any other', () => {
    const event = { requestId: 'r', toolCallId: 'c', questions: [question()] };
    expect(parseAskUserRequest({ ...event, expiresAt: 1000 })?.expiresAt).toBe(1000);
    expect(parseAskUserRequest({ ...event, expiresAt: '1000' })).not.toHaveProperty('expiresAt');
  });
});

describe('parseAskUserAnswerBody', () => {
  const requestId = '11111111-2222-4333-8444-555555555555';

  it('trims Other and drops it when it is empty', () => {
    expect(
      parseAskUserAnswerBody({
        requestId,
        answers: [
          { selected: ['A'], other: '  ' },
          { selected: [], other: ' x ' },
        ],
      })
    ).toEqual({
      ok: true,
      value: { requestId, answers: [{ selected: ['A'] }, { selected: [], other: 'x' }] },
    });
  });

  it.each([
    ['a bad id', { requestId: 'x', answers: [{ selected: ['A'] }] }],
    ['no answers', { requestId, answers: [] }],
    ['a long Other', { requestId, answers: [{ selected: [], other: 'o'.repeat(1001) }] }],
    ['a number label', { requestId, answers: [{ selected: [1] }] }],
  ])('refuses %s', (_name, body) => {
    expect(parseAskUserAnswerBody(body).ok).toBe(false);
  });
});

describe('answersFit', () => {
  const one = { ...question(), multiSelect: false };
  const many = { ...question(), multiSelect: true };

  it.each([
    [one, { selected: ['Table'] }, true],
    [one, { selected: [], other: 'Prose' }, true],
    [one, { selected: ['Table'], other: 'Prose' }, false],
    [one, { selected: [] }, false],
    [one, { selected: ['Chart'] }, false],
    [many, { selected: ['Table', 'List'], other: 'Prose' }, true],
    [many, { selected: ['Table', 'Table'] }, false],
  ])('checks one answer (%#)', (q, answer, fits) => {
    expect(answersFit([q], [answer])).toBe(fits);
  });

  it('needs one answer for each question', () => {
    expect(answersFit([one, one], [{ selected: ['Table'] }])).toBe(false);
  });
});

describe('parseAskUserResult', () => {
  it('reads answered and not answered results, and nothing else', () => {
    const answered = {
      answered: true,
      answers: [{ header: 'H', question: 'Q', selected: ['A'] }],
    };
    expect(parseAskUserResult(answered)).toEqual(answered);
    expect(parseAskUserResult({ answered: false, reason: 'r' })).toEqual({
      answered: false,
      reason: 'r',
    });
    expect(parseAskUserResult('The reply ended')).toBeUndefined();
  });
});

describe('askUserTimeoutMs', () => {
  it('takes a listed number of minutes, else 10 minutes', () => {
    expect(askUserTimeoutMs(2)).toBe(120_000);
    expect(askUserTimeoutMs(30)).toBe(1_800_000);
    expect(askUserTimeoutMs(7)).toBe(600_000);
    expect(askUserTimeoutMs('5')).toBe(600_000);
    expect(askUserTimeoutMs(undefined)).toBe(600_000);
  });
});

describe('askUserSummary', () => {
  it('gives each header with its answers on one line', () => {
    expect(
      askUserSummary({
        answered: true,
        answers: [
          { header: 'Format', question: 'Q', selected: ['Table'] },
          { header: 'Topics', question: 'Q', selected: ['Cost', 'Speed'], other: 'Support' },
        ],
      })
    ).toBe('Format: Table · Topics: Cost, Speed, Support');
    expect(askUserSummary({ answered: false, reason: 'r' })).toBe('Not answered');
  });
});
