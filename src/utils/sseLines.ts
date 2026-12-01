/**
 * The line framing of the chat SSE stream. All chat proxies send `data: {json}` lines.
 *
 * `push` takes the next decoded text and returns the JSON events of the complete lines. It keeps
 * a partial line until the next push. It skips `[DONE]`, lines that do not start with `data: `,
 * and malformed JSON. A last line with no newline stays in the buffer: the stream end drops it.
 */
export interface SseLineReader {
  push(text: string): Array<Record<string, unknown>>;
}

export function createSseLineReader(): SseLineReader {
  let buffer = '';
  return {
    push(text) {
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      const events: Array<Record<string, unknown>> = [];
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;
        try {
          events.push(JSON.parse(data) as Record<string, unknown>);
        } catch {
          // Skip malformed JSON lines only
        }
      }
      return events;
    },
  };
}
