import { describe, expect, it } from 'vitest';

/**
 * A numbered list in a reply keeps its markers outside the text. The message box clips what is
 * outside it, so the start padding of the list must be wider than the widest marker. Before the
 * fix, the padding was 1.25em for all lists, and "10." lost its first digit. jsdom has no layout,
 * so this test reads the CSS rules. The browser check of the marker widths is in the report of the
 * fix (issue #236).
 */
const STYLES = import.meta.glob<string>('/src/styles/globals.css', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const CSS = Object.values(STYLES)
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the rule with this exact selector, or undefined */
const declarationsOf = (selector: string): string | undefined => {
  const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const rule = rules.find(
    (match) => match[1].split(';').at(-1)?.trim().replace(/\s+/g, ' ') === selector
  );
  return rule?.[2];
};

const padding = (declarations: string | undefined): string | undefined =>
  declarations?.match(/padding-inline-start:\s*([^;]+);/)?.[1].trim();

describe('reply list padding', () => {
  it('gives a numbered list 2em, enough for markers up to "99."', () => {
    expect(padding(declarationsOf(".reply-text [data-streamdown='ordered-list']"))).toBe('2em');
  });

  it('gives a list with 100 or more items 3em, enough for "100."', () => {
    expect(
      padding(
        declarationsOf(".reply-text [data-streamdown='ordered-list']:has(> li:nth-child(100))")
      )
    ).toBe('3em');
  });

  it('keeps the bullet list padding at 1.25em and the markers outside', () => {
    const shared = declarationsOf(
      ".reply-text :is([data-streamdown='unordered-list'], [data-streamdown='ordered-list'])"
    );
    expect(padding(shared)).toBe('1.25em');
    expect(shared).toContain('list-style-position: outside');
  });
});
