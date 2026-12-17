// @vitest-environment node
import { streamText } from 'ai';
import type { Tool, ToolSet } from 'ai';
import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASK_USER_NO_ANSWER, ASK_USER_TOOL } from '../../src/utils/askUser.ts';
import type { AskUserQuestion } from '../../src/utils/askUser.ts';
import {
  answerAskUser,
  createAskUserTool,
  handleAskUserAnswer,
  openAskUserCount,
} from '../ask-user.ts';
import { chatTools } from '../chat-stream.ts';
import { createApiGuard } from '../security.ts';

const QUESTIONS = [
  {
    header: 'Format',
    question: 'Which format do you want?',
    options: [{ label: 'Table' }, { label: 'List', description: 'Short lines' }],
  },
  {
    header: 'Topics',
    question: 'Which topics?',
    options: [{ label: 'Cost' }, { label: 'Speed' }, { label: 'Risk' }],
    multiSelect: true,
  },
];

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

const askStep = (input: unknown) => ({
  stream: convertArrayToReadableStream([
    {
      type: 'tool-call' as const,
      toolCallId: 'call-1',
      toolName: ASK_USER_TOOL,
      input: JSON.stringify(input),
    },
    {
      type: 'finish' as const,
      usage,
      finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
    },
  ]),
});

const answerStep = () => ({
  stream: convertArrayToReadableStream([
    { type: 'text-start' as const, id: 't' },
    { type: 'text-delta' as const, id: 't', delta: 'Here is the table.' },
    { type: 'text-end' as const, id: 't' },
    { type: 'finish' as const, usage, finishReason: { unified: 'stop' as const, raw: 'end_turn' } },
  ]),
});

/** The tool with its SSE writes in `out` */
function askTool(timeoutMs = 60_000) {
  const out: string[] = [];
  return { out, tools: { [ASK_USER_TOOL]: createAskUserTool((c) => out.push(c), timeoutMs) } };
}

/** The request id of the first askUser event, when it has come */
async function askedId(out: string[]): Promise<string> {
  await vi.waitFor(() => expect(out.join('')).toContain('askUser'));
  const line = out.find((c) => c.includes('askUser')) ?? '';
  return (JSON.parse(line.slice('data: '.length)) as { askUser: { requestId: string } }).askUser
    .requestId;
}

/** Run one reply where the model asks, then answers with the tool result */
function runReply(tools: ToolSet, input: unknown = { questions: QUESTIONS }, signal?: AbortSignal) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => (++calls === 1 ? askStep(input) : answerStep()),
  });
  const result = streamText({
    model,
    messages: [{ role: 'user', content: 'Compare the plans' }],
    tools,
    abortSignal: signal,
    stopWhen: () => false,
  });
  return { model, result };
}

describe('ask_user tool', () => {
  it('sends the questions, waits, and gives the answers to the model in the same reply', async () => {
    const { out, tools } = askTool();
    const { model, result } = runReply(tools);
    const requestId = await askedId(out);

    expect(JSON.parse(out[0].slice(6))).toEqual({
      askUser: {
        requestId,
        toolCallId: 'call-1',
        questions: [
          { ...QUESTIONS[0], multiSelect: false },
          { ...QUESTIONS[1], multiSelect: true },
        ],
        expiresAt: expect.any(Number) as number,
      },
    });
    expect(
      answerAskUser(requestId, [{ selected: ['Table'] }, { selected: ['Cost'], other: 'Support' }])
    ).toBe('answered');

    expect(await result.text).toBe('Here is the table.');
    expect(model.doStreamCalls).toHaveLength(2);
    const toolMessage = model.doStreamCalls[1].prompt.at(-1);
    expect(JSON.stringify(toolMessage)).toContain('"selected":["Cost"],"other":"Support"');
    expect(openAskUserCount()).toBe(0);
  });

  it('returns "no answer" at the time limit and holds no question after it', async () => {
    const { out, tools } = askTool(20);
    const { model, result } = runReply(tools);
    await result.text;
    expect(out.join('')).toContain('askUser');
    expect(JSON.stringify(model.doStreamCalls[1].prompt.at(-1))).toContain(ASK_USER_NO_ANSWER);
    expect(openAskUserCount()).toBe(0);
  });

  it('ends the question when the reply stops', async () => {
    const { out, tools } = askTool();
    const stop = new AbortController();
    const { result } = runReply(tools, undefined, stop.signal);
    const requestId = await askedId(out);
    expect(openAskUserCount()).toBe(1);
    stop.abort();
    await result.consumeStream();
    expect(openAskUserCount()).toBe(0);
    expect(answerAskUser(requestId, [{ selected: ['Table'] }, { selected: ['Cost'] }])).toBe(
      'unknown'
    );
  });

  it('sends no question when the reply has already stopped', async () => {
    const { out, tools } = askTool();
    const stop = new AbortController();
    stop.abort();
    const result = await tools[ASK_USER_TOOL].execute?.(
      { questions: QUESTIONS as AskUserQuestion[] },
      { toolCallId: 'call-1', messages: [], abortSignal: stop.signal, context: {} }
    );
    expect(result).toEqual({ answered: false, reason: ASK_USER_NO_ANSWER });
    expect(out).toEqual([]);
  });

  it('sends a ping comment every 15 s while the question is open', async () => {
    vi.useFakeTimers();
    try {
      const out: string[] = [];
      const ask = createAskUserTool((c) => out.push(c), 60_000);
      const done = (ask as Tool).execute!(
        { questions: QUESTIONS.map((q) => ({ ...q, multiSelect: q.multiSelect === true })) },
        { toolCallId: 'c', messages: [], context: {} }
      );
      await vi.advanceTimersByTimeAsync(31_000);
      expect(out.filter((c) => c === ': ping\n\n')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await done).toEqual({ answered: false, reason: ASK_USER_NO_ANSWER });
      // The time limit at 60 s ends the pings: none after it
      await vi.advanceTimersByTimeAsync(30_000);
      expect(out.filter((c) => c === ': ping\n\n')).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a tool error to the model for questions that break the limits', async () => {
    const { out, tools } = askTool();
    const tooMany = { questions: Array.from({ length: 5 }, () => QUESTIONS[0]) };
    const { result } = runReply(tools, tooMany);
    const parts = [];
    for await (const part of result.fullStream) parts.push(part);
    expect(parts.find((p) => p.type === 'tool-error')).toBeDefined();
    expect(out).toEqual([]);
  });

  it('refuses an answer that does not fit, and accepts one answer only', async () => {
    const { out, tools } = askTool();
    const { result } = runReply(tools);
    const id = await askedId(out);
    expect(answerAskUser(id, [{ selected: ['Table', 'List'] }, { selected: ['Cost'] }])).toBe(
      'invalid'
    );
    expect(answerAskUser(id, [{ selected: ['Chart'] }, { selected: ['Cost'] }])).toBe('invalid');
    expect(answerAskUser(id, [{ selected: ['Table'] }])).toBe('invalid');
    expect(answerAskUser(id, [{ selected: [] }, { selected: ['Cost'] }])).toBe('invalid');
    expect(answerAskUser(id, [{ selected: [], other: 'Prose' }, { selected: ['Cost'] }])).toBe(
      'answered'
    );
    expect(answerAskUser(id, [{ selected: ['Table'] }, { selected: ['Cost'] }])).toBe('unknown');
    await result.text;
  });
});

describe('chatTools', () => {
  it('adds ask_user only when the request asks for it', async () => {
    const write = () => {};
    expect((await chatTools({}, [], write)).tools).toBeUndefined();
    const { tools } = await chatTools({ enableAskUser: true }, [], write);
    expect(Object.keys(tools ?? {})).toEqual([ASK_USER_TOOL]);
  });
});

describe('POST /api/ask-user/answer', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const guard = createApiGuard();
    server = createServer((req, res) => guard(req, res, () => void handleAskUserAnswer(req, res)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ask-user/answer`;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const post = (body: string, contentType = 'application/json') =>
    fetch(base, { method: 'POST', headers: { 'Content-Type': contentType }, body });

  it('answers an open question and ends it', async () => {
    const { out, tools } = askTool();
    const { result } = runReply(tools);
    const requestId = await askedId(out);
    const answers = [{ selected: ['List'] }, { selected: ['Speed', 'Risk'] }];

    const res = await post(JSON.stringify({ requestId, answers }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answered: true });
    expect(await result.text).toBe('Here is the table.');
    // The log has the result only
    expect(console.log).toHaveBeenCalledWith('[ask-user] answer: answered');

    const again = await post(JSON.stringify({ requestId, answers }));
    expect(again.status).toBe(404);
  });

  it('answers 400 for a bad body or answers that do not fit, 404 for an unknown id', async () => {
    const { out, tools } = askTool();
    const { result } = runReply(tools);
    const requestId = await askedId(out);
    expect((await post('{nope')).status).toBe(400);
    expect((await post(JSON.stringify({ requestId: 'x', answers: [] }))).status).toBe(400);
    const wrong = await post(
      JSON.stringify({ requestId, answers: [{ selected: ['Chart'] }, { selected: ['Cost'] }] })
    );
    expect(wrong.status).toBe(400);
    const unknown = await post(
      JSON.stringify({
        requestId: '11111111-2222-4333-8444-555555555555',
        answers: [{ selected: ['Table'] }],
      })
    );
    expect(unknown.status).toBe(404);
    answerAskUser(requestId, [{ selected: ['Table'] }, { selected: ['Cost'] }]);
    await result.text;
  });

  it('refuses another method, a body that is not JSON, and a large body', async () => {
    expect((await fetch(base)).status).toBe(405);
    expect((await post('requestId=x', 'text/plain')).status).toBe(415);
    expect((await post(JSON.stringify({ pad: 'x'.repeat(9000) }))).status).toBe(413);
  });

  it('refuses an answer from another site', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const body = JSON.stringify({ requestId: 'x', answers: [] });
      const req = request(
        base,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            Origin: 'https://evil.example',
            'Sec-Fetch-Site': 'cross-site',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end(body);
    });
    expect(status).toBe(403);
  });
});
