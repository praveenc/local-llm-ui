import { describe, expect, it } from 'vitest';

/**
 * `DialogFooter` spaces its buttons with `gap-2`. Older shadcn/ui footers used `space-x-2`, and
 * their dialogs set `sm:gap-0` to stop a double gap. With the current footer, `sm:gap-0` removes
 * the only gap, so the buttons touch on a wide screen. This test fails when a source file sets
 * it on a dialog footer. See `.kiro/steering/ui-ux-guidelines.md` (Type and layout).
 */
const NO_GAP_FOOTER = /<DialogFooter\b[^>]*\bsm:gap-0\b/;

/** The text of every source file, keyed by its path from the project root, without the tests */
const SOURCES = import.meta.glob<string>(
  ['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/**/__tests__/**'],
  { query: '?raw', import: 'default', eager: true }
);

/** `path:line` of each dialog footer with no gap at the `sm` width */
const noGapFooterLines = (files: Record<string, string>): string[] =>
  Object.entries(files).flatMap(([path, text]) =>
    text
      .split('\n')
      .flatMap((line, index) => (NO_GAP_FOOTER.test(line) ? [`${path}:${index + 1}`] : []))
  );

describe('dialog footer spacing', () => {
  it('reads the dialog files', () => {
    expect(Object.keys(SOURCES)).toEqual(
      expect.arrayContaining([
        '/src/components/prompts/ViewPromptDetailModal.tsx',
        '/src/components/sidebar/ConversationList.tsx',
      ])
    );
  });

  it('never removes the gap between the footer buttons', () => {
    expect(noGapFooterLines(SOURCES)).toEqual([]);
  });

  it('reports a footer with sm:gap-0', () => {
    expect(
      noGapFooterLines({ '/a.tsx': 'x\n        <DialogFooter className="gap-2 sm:gap-0">' })
    ).toEqual(['/a.tsx:2']);
    // The tabs of Preferences join on purpose: not a dialog footer
    expect(noGapFooterLines({ '/b.tsx': '<TabsList className="gap-1 sm:gap-0">' })).toEqual([]);
  });
});
