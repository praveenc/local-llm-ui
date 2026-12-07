import { describe, expect, it } from 'vitest';

import {
  MESSAGE_PARTS_LIMITS,
  type StoredPart,
  appendStreamText,
  capToolOutput,
  endOpenToolCalls,
  legacyParts,
  parseStoredParts,
  toWireParts,
} from '../messageParts';
import { TOOL_ENDED_EARLY } from '../toolResults';

const call = (id: string, toolName = 'webSearch'): StoredPart => ({
  type: 'tool-call',
  toolCallId: id,
  toolName,
  input: { query: 'x' },
});
const result = (id: string, output: unknown, toolName = 'webSearch'): StoredPart => ({
  type: 'tool-result',
  toolCallId: id,
  toolName,
  output,
});

describe('parseStoredParts', () => {
  it('takes every part type', () => {
    const parts: StoredPart[] = [
      { type: 'reasoning', text: 'hm' },
      { type: 'text', text: 'a' },
      call('c1'),
      { ...(result('c1', 'r') as object), isError: true, truncated: true, compact: false },
      { type: 'file', attachmentId: 'f1' },
    ] as StoredPart[];
    expect(parseStoredParts(parts)).toBe(parts);
  });

  it.each([
    ['not an array', { type: 'text', text: 'a' }],
    ['an unknown type', [{ type: 'image', url: 'x' }]],
    ['text that is not a string', [{ type: 'text', text: 1 }]],
    ['a tool call with no id', [{ type: 'tool-call', toolName: 'x', input: {} }]],
    ['a result with a flag that is not a boolean', [{ ...(result('c', 1) as object), compact: 1 }]],
    ['a file with no id', [{ type: 'file' }]],
    ['a part that is not an object', ['text']],
  ])('gives undefined for %s', (_name, value) => {
    expect(parseStoredParts(value)).toBeUndefined();
  });
});

describe('legacyParts', () => {
  it('gives the thinking, each tool call with its compact result, the text, then the files', () => {
    expect(
      legacyParts({
        role: 'assistant',
        content: '<think>Plan</think>\nAnswer',
        toolCalls: [
          {
            toolCallId: 'c1',
            toolName: 'webSearch',
            args: { q: 1 },
            status: 'complete',
            result: 'r',
          },
          { toolCallId: 'c2', toolName: 'fetch', args: {}, status: 'error', result: 'failed' },
        ],
      })
    ).toEqual([
      { type: 'reasoning', text: 'Plan' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'webSearch', input: { q: 1 } },
      { ...(result('c1', 'r') as object), compact: true },
      { type: 'tool-call', toolCallId: 'c2', toolName: 'fetch', input: {} },
      { ...(result('c2', 'failed', 'fetch') as object), isError: true, compact: true },
      { type: 'text', text: 'Answer' },
    ]);
  });

  it('keeps the tags of a user message as text, then its files', () => {
    const attachments = [{ id: 'f1', name: 'a.png', format: 'png', sizeBytes: 1, kept: true }];
    expect(legacyParts({ role: 'user', content: '<think>x</think>', attachments })).toEqual([
      { type: 'text', text: '<think>x</think>' },
      { type: 'file', attachmentId: 'f1' },
    ]);
  });
});

describe('capToolOutput', () => {
  const max = MESSAGE_PARTS_LIMITS.outputBytes;

  it('keeps an output of exactly 256 KB whole', () => {
    expect(capToolOutput('a'.repeat(max))).toEqual({ output: 'a'.repeat(max) });
    const json = { text: 'a'.repeat(max - '{"text":""}'.length) };
    expect(capToolOutput(json)).toEqual({ output: json });
  });

  it('cuts a longer string to 256 KB', () => {
    expect(capToolOutput('a'.repeat(max + 1))).toEqual({
      output: 'a'.repeat(max),
      truncated: true,
    });
  });

  it('cuts a longer JSON value to 256 KB of its JSON text', () => {
    const { output, truncated } = capToolOutput({ text: 'a'.repeat(max) });
    expect(truncated).toBe(true);
    expect(output).toBe(`{"text":"${'a'.repeat(max - '{"text":"'.length)}`);
  });

  it('does not keep half of a character that the cut splits', () => {
    // "é" is 2 bytes: the cut at an odd byte falls inside one
    const { output } = capToolOutput(`a${'é'.repeat(max)}`);
    expect(output).toBe(`a${'é'.repeat((max - 2) / 2)}`);
  });

  it('keeps an output with no JSON form', () => {
    expect(capToolOutput(undefined)).toEqual({ output: undefined });
  });
});

describe('the stream helpers', () => {
  it('appendStreamText adds to the last part of the same type, else opens a part', () => {
    const parts: StoredPart[] = [];
    appendStreamText(parts, 'reasoning', 'a');
    appendStreamText(parts, 'reasoning', 'b');
    appendStreamText(parts, 'text', 'c');
    parts.push(call('c1'));
    appendStreamText(parts, 'text', 'd');
    expect(parts).toEqual([
      { type: 'reasoning', text: 'ab' },
      { type: 'text', text: 'c' },
      call('c1'),
      { type: 'text', text: 'd' },
    ]);
  });

  it('endOpenToolCalls gives each call with no result an error result', () => {
    const parts = [call('c1'), call('c2'), result('c2', 'ok')];
    endOpenToolCalls(parts);
    expect(parts.slice(3)).toEqual([
      { ...(result('c1', TOOL_ENDED_EARLY) as object), isError: true },
    ]);
  });
});

describe('toWireParts', () => {
  const big = { results: [{ title: 'T', url: 'https://a.example', content: 'c'.repeat(500) }] };
  const reply = (output: unknown): { role: string; storedParts: StoredPart[] } => ({
    role: 'assistant',
    storedParts: [
      { type: 'reasoning', text: 'think' },
      call('c1'),
      result('c1', output),
      { type: 'text', text: 'Done' },
    ],
  });
  const user = { role: 'user' };

  it('drops thinking and keeps the full output in the last turns', () => {
    const [, wire] = toWireParts([user, reply(big), user], { fullTurns: 2 });
    expect(wire).toEqual([call('c1'), result('c1', big), { type: 'text', text: 'Done' }]);
  });

  it('sends the compact output before the last turns', () => {
    const history = [user, reply(big), user, reply(big), user];
    const wire = toWireParts(history, { fullTurns: 2 });
    const compact = wire[1]?.[1] as { output: { results: Array<{ content: string }> } };
    expect(compact).toMatchObject({ type: 'tool-result', compact: true });
    expect(compact.output.results[0].content).toHaveLength(401);
    expect(wire[3]?.[1]).toEqual(result('c1', big));
  });

  it('keeps an output that is compact already', () => {
    const stored = { ...(result('c1', 'short') as object), compact: true } as StoredPart;
    const history = [user, { role: 'assistant', storedParts: [call('c1'), stored] }, user, user];
    expect(toWireParts(history, { fullTurns: 1 })[1]?.[1]).toBe(stored);
  });

  it('gives undefined for a reply with no tool calls, and for parts the server refuses', () => {
    const textOnly = {
      role: 'assistant',
      storedParts: [{ type: 'text', text: 'Hi' }] as StoredPart[],
    };
    const badName = { role: 'assistant', storedParts: [call('c1', 'a b'), result('c1', 1, 'a b')] };
    const open = { role: 'assistant', storedParts: [call('c1')] };
    expect(toWireParts([user, textOnly, badName, open], { fullTurns: 2 })).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
