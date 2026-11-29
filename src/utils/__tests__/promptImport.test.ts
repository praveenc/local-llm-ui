import { describe, expect, it } from 'vitest';

import {
  PROMPT_NAME_MAX_LENGTH,
  isPromptFileName,
  parsePromptFile,
  promptImportSummary,
} from '../promptImport';

describe('isPromptFileName', () => {
  it('takes Markdown and text files, in any case', () => {
    expect(isPromptFileName('a.md')).toBe(true);
    expect(isPromptFileName('a.MARKDOWN')).toBe(true);
    expect(isPromptFileName('notes.Txt')).toBe(true);
    expect(isPromptFileName('a.pdf')).toBe(false);
    expect(isPromptFileName('md')).toBe(false);
  });
});

describe('parsePromptFile', () => {
  it('names the prompt after the file and keeps the text', () => {
    expect(parsePromptFile('Code review.md', '\n# Review\n\nFind the bugs.\n')).toEqual({
      ok: true,
      name: 'Code review',
      content: '# Review\n\nFind the bugs.',
    });
  });

  it('takes the title of the front matter and removes the front matter and a rule after it', () => {
    const text = [
      '---',
      'title: "Prompting Best Practices"',
      'tags:',
      '  - claude',
      '---',
      '---',
      '',
      'This guide gives techniques.',
    ].join('\n');
    expect(parsePromptFile('Claude 4.5 Family.md', text)).toEqual({
      ok: true,
      name: 'Prompting Best Practices',
      content: 'This guide gives techniques.',
    });
  });

  it('uses the file name when the front matter has no title', () => {
    const result = parsePromptFile('notes.md', '---\nauthor: me\n---\nHello');
    expect(result).toEqual({ ok: true, name: 'notes', content: 'Hello' });
  });

  it('gives the text in the fence when the file is one fenced block', () => {
    const text = '```plaintext\nHuman: rewrite the row.\n\n```inner?\nAssistant:<output>\n```\n';
    // A fence inside: more than one block, so the text stays as it is
    expect(parsePromptFile('a.md', text)).toMatchObject({ content: text.trim() });

    const one =
      '```plaintext\nHuman: rewrite the row.\n<input>x</input>\nAssistant:<output>\n```\n';
    expect(parsePromptFile('a.md', one)).toMatchObject({
      content: 'Human: rewrite the row.\n<input>x</input>\nAssistant:<output>',
    });
    // Text out of the fence: not one block
    const mixed = 'Intro\n```\ncode\n```';
    expect(parsePromptFile('a.md', mixed)).toMatchObject({ content: mixed });
  });

  it('reads Windows line ends and a byte order mark', () => {
    expect(parsePromptFile('a.txt', '\uFEFF---\r\ntitle: Win\r\n---\r\nLine 1\r\nLine 2')).toEqual({
      ok: true,
      name: 'Win',
      content: 'Line 1\nLine 2',
    });
  });

  it('refuses a file with no prompt text, and a file that is not text', () => {
    expect(parsePromptFile('a.md', '---\ntitle: Empty\n---\n\n  \n')).toEqual({
      ok: false,
      reason: 'empty',
    });
    expect(parsePromptFile('a.md', 'PK\u0003\u0004\u0000\u0000')).toEqual({
      ok: false,
      reason: 'binary',
    });
  });

  it('keeps a name short and on one line', () => {
    const result = parsePromptFile(`${'x '.repeat(80)}.md`, 'text');
    expect(result.ok && result.name.length).toBeLessThanOrEqual(PROMPT_NAME_MAX_LENGTH);
    expect(result.ok && result.name).not.toMatch(/\s{2}|\s$/);
  });
});

describe('promptImportSummary', () => {
  it('counts the new prompts', () => {
    expect(promptImportSummary({ imported: ['a'], skipped: [] })).toEqual({
      title: 'Imported 1 prompt',
    });
  });

  it('names at most 3 skipped files, with the reason', () => {
    const skipped = ['a.pdf', 'b.md', 'c.md', 'd.md', 'e.md'].map((fileName, i) => ({
      fileName,
      reason: i === 0 ? ('type' as const) : ('duplicate' as const),
    }));
    expect(promptImportSummary({ imported: [], skipped })).toEqual({
      title: 'No prompts imported',
      description:
        'Skipped a.pdf (not a .md or .txt file), b.md (already saved), c.md (already saved), and 2 more.',
    });
  });
});
