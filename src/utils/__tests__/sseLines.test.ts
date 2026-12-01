import { describe, expect, it } from 'vitest';

import { createSseLineReader } from '../sseLines';

describe('createSseLineReader', () => {
  it('returns an event that comes split across two chunks only when its line is complete', () => {
    const reader = createSseLineReader();
    expect(reader.push('data: {"content":"he')).toEqual([]);
    expect(reader.push('llo"}\n')).toEqual([{ content: 'hello' }]);
  });

  it('returns two events from one chunk, in order', () => {
    const reader = createSseLineReader();
    expect(reader.push('data: {"content":"a"}\ndata: {"reasoning":"b"}\n')).toEqual([
      { content: 'a' },
      { reasoning: 'b' },
    ]);
  });

  it('skips [DONE], blank lines, and lines that are not "data: " lines', () => {
    const reader = createSseLineReader();
    expect(
      reader.push('data: [DONE]\n\nevent: ping\n: comment\ndata:{"x":1}\ndata: {"x":2}\n')
    ).toEqual([{ x: 2 }]);
  });

  it('skips a malformed JSON line and keeps the next one', () => {
    const reader = createSseLineReader();
    expect(reader.push('data: {"content":\ndata: {"content":"ok"}\n')).toEqual([{ content: 'ok' }]);
  });

  it('reads CRLF lines, because the trim removes the "\\r"', () => {
    const reader = createSseLineReader();
    expect(reader.push('data: {"content":"a"}\r\ndata: [DONE]\r\n')).toEqual([{ content: 'a' }]);
  });

  it('keeps a last line with no newline in the buffer, so the stream end drops it', () => {
    const reader = createSseLineReader();
    expect(reader.push('data: {"content":"a"}\ndata: {"content":"last"}')).toEqual([
      { content: 'a' },
    ]);
    // The stream ends here: no push follows, so "last" is never returned.
    expect(reader.push('')).toEqual([]);
  });
});
