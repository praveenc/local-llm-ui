// @vitest-environment node
import type { TextStreamPart, ToolSet } from 'ai';
import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';

import { writeStreamPart } from '../chat-stream';

/** The SSE text that writeStreamPart writes for one part */
function written(part: unknown, errorText?: (error: unknown) => string): string {
  const out: string[] = [];
  const res = { write: (chunk: string) => out.push(chunk) } as unknown as ServerResponse;
  writeStreamPart(res, part as TextStreamPart<ToolSet>, errorText);
  return out.join('');
}

describe('writeStreamPart', () => {
  it.each([
    ['text-delta', { type: 'text-delta', id: '1', text: 'Hi' }, 'data: {"content":"Hi"}\n\n'],
    [
      'reasoning-delta',
      { type: 'reasoning-delta', id: '1', text: 'Hmm' },
      'data: {"reasoning":"Hmm"}\n\n',
    ],
    [
      'tool-call',
      { type: 'tool-call', toolCallId: 'c1', toolName: 'webSearch', input: { query: 'q' } },
      'data: {"toolCall":{"id":"c1","name":"webSearch","args":{"query":"q"}}}\n\n',
    ],
    [
      'tool-error',
      { type: 'tool-error', toolCallId: 'c1', toolName: 'webSearch', error: new Error('down') },
      'data: {"toolResult":{"id":"c1","name":"webSearch","error":"down"}}\n\n',
    ],
    [
      'tool-result',
      { type: 'tool-result', toolCallId: 'c1', toolName: 'webSearch', output: { ok: true } },
      'data: {"toolResult":{"id":"c1","name":"webSearch","result":{"ok":true}}}\n\n',
    ],
    [
      'error',
      { type: 'error', error: new Error('Rate limit') },
      'data: {"error":"Rate limit"}\n\n',
    ],
    ['start-step (no event)', { type: 'start-step' }, ''],
    ['text-end (no event)', { type: 'text-end', id: '1' }, ''],
  ])('writes %s', (_name, part, line) => {
    expect(written(part)).toBe(line);
  });

  it('writes the error text of the proxy for an error part', () => {
    expect(written({ type: 'error', error: new Error('x') }, () => 'Provider text')).toBe(
      'data: {"error":"Provider text"}\n\n'
    );
  });

  it('cuts a long error text of the proxy to the shared cap', () => {
    const line = written({ type: 'error', error: new Error('x') }, () => 'e'.repeat(5000));
    expect((JSON.parse(line.slice(6)) as { error: string }).error.length).toBeLessThan(5000);
  });
});
