import { describe, expect, it } from 'vitest';

import { argsSummary, baseName } from '../toolCallSummary';

describe('argsSummary', () => {
  it('prefers the query, then a url or path, then any string', () => {
    expect(argsSummary({ query: 'knowledge graphs', timeRange: 'year' })).toBe('knowledge graphs');
    expect(argsSummary({ url: 'https://a.test/x', raw: false })).toBe('https://a.test/x');
    expect(argsSummary({ count: 3, label: ' hello ' })).toBe('hello');
    expect(argsSummary({ count: 3 })).toBeUndefined();
    expect(argsSummary(undefined)).toBeUndefined();
  });

  it('shows the base name of a path or file_path argument', () => {
    const path = '/home/user/.kiro/sessions/0123456789abcdef/tool-outputs/result.txt';
    expect(argsSummary({ path, offset: null, limit: 1 })).toBe('result.txt');
    expect(argsSummary({ file_path: path })).toBe('result.txt');
    expect(argsSummary({ path: 'C:\\Users\\user\\notes.md' })).toBe('notes.md');
    expect(argsSummary({ path: '/home/user/project/' })).toBe('project');
    expect(argsSummary({ path: 'probe.txt' })).toBe('probe.txt');
  });

  it('does not change a url, a query, or a command', () => {
    expect(argsSummary({ url: 'https://a.test/dir/page' })).toBe('https://a.test/dir/page');
    expect(argsSummary({ query: 'a/b/c' })).toBe('a/b/c');
    expect(argsSummary({ command: 'cat /home/user/a/b.txt' })).toBe('cat /home/user/a/b.txt');
  });
});

describe('baseName', () => {
  it('keeps a path that has only separators', () => {
    expect(baseName('/')).toBe('/');
  });
});
