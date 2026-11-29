import { describe, expect, it } from 'vitest';

import {
  PROMPT_MENU_LIMIT,
  matchSavedPrompts,
  promptPreview,
  slashPromptQuery,
} from '../promptMenu';

const prompt = (name: string, category = 'default') => ({ name, category });

describe('slashPromptQuery', () => {
  it('gives the text after a "/" at the start of one line', () => {
    expect(slashPromptQuery('/')).toBe('');
    expect(slashPromptQuery('/code rev')).toBe('code rev');
  });

  it('is null for a message', () => {
    expect(slashPromptQuery('')).toBeNull();
    expect(slashPromptQuery('a/b')).toBeNull();
    expect(slashPromptQuery(' /x')).toBeNull();
    expect(slashPromptQuery('/x\nmore')).toBeNull();
  });
});

describe('matchSavedPrompts', () => {
  const prompts = [
    prompt('Explain code', 'coding'),
    prompt('Code review', 'coding'),
    prompt('Table reading', 'imported'),
  ];

  it('shows all prompts for no filter, in list order', () => {
    expect(matchSavedPrompts(prompts, '')).toEqual(prompts);
  });

  it('finds every word in the name or category, names that start with the filter first', () => {
    expect(matchSavedPrompts(prompts, 'code').map((p) => p.name)).toEqual([
      'Code review',
      'Explain code',
    ]);
    expect(matchSavedPrompts(prompts, 'CODING rev').map((p) => p.name)).toEqual(['Code review']);
    expect(matchSavedPrompts(prompts, 'import')).toEqual([prompts[2]]);
    expect(matchSavedPrompts(prompts, 'etc/hosts')).toEqual([]);
  });

  it('shows at most the limit', () => {
    const many = Array.from({ length: PROMPT_MENU_LIMIT + 5 }, (_, i) => prompt(`p${i}`));
    expect(matchSavedPrompts(many, '')).toHaveLength(PROMPT_MENU_LIMIT);
  });
});

describe('promptPreview', () => {
  it('gives the first line with text', () => {
    expect(promptPreview('\n\n  Human: hi  \nmore')).toBe('Human: hi');
    expect(promptPreview('   ')).toBe('');
  });
});
