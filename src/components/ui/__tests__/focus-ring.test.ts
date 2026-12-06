import { describe, expect, it } from 'vitest';

/**
 * The shadcn/ui templates draw the focus ring (and the base outline) in `--ring` at 50% opacity. In most themes that is
 * below the 3:1 that WCAG 1.4.11 asks for, and on a button with no border it is the only focus
 * signal. `npx shadcn add`, or an update of a component, brings the class back. This test fails
 * when a source file has it. See `.kiro/steering/ui-ux-guidelines.md` (Accessibility).
 *
 * The pattern is written with an escaped slash, so `rg` for the class finds no hit in this file.
 */
const FADED_RING = /(?:ring|outline)-ring\/50(?!\d)/;

/** The text of every source file, keyed by its path from the project root, without the tests */
const SOURCES = import.meta.glob<string>(
  ['/src/**/*.{ts,tsx,css}', '!/src/**/*.test.{ts,tsx}', '!/src/**/__tests__/**'],
  { query: '?raw', import: 'default', eager: true }
);

/** `path:line` of each line that has the faded ring */
const fadedRingLines = (files: Record<string, string>): string[] =>
  Object.entries(files).flatMap(([path, text]) =>
    text
      .split('\n')
      .flatMap((line, index) => (FADED_RING.test(line) ? [`${path}:${index + 1}`] : []))
  );

/** A copy of one source file with its first `ring-ring` class (solid or soft) made faded */
const withFadedRing = (path: string): Record<string, string> => {
  const text = SOURCES[path];
  const copy = text.replace(/ring-ring(?:\/\d+)?(?![\w/-])/, (cls) => `${cls.split('/')[0]}/50`);
  expect(copy).not.toBe(text);
  return { [path]: copy };
};

describe('focus ring opacity', () => {
  it('reads the component files', () => {
    expect(Object.keys(SOURCES)).toEqual(
      expect.arrayContaining([
        '/src/components/ui/button.tsx',
        '/src/components/ui/input-group.tsx',
        '/src/components/sidebar/ColorThemePicker.tsx',
      ])
    );
  });

  it('is never the faded shadcn ring', () => {
    expect(fadedRingLines(SOURCES)).toEqual([]);
  });

  it('reports the faded ring in a copy of a button', () => {
    const lines = fadedRingLines(withFadedRing('/src/components/ui/button.tsx'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\/src\/components\/ui\/button\.tsx:\d+$/);
  });

  it('reports the faded ring with a has-[…] prefix in a copy of the input group', () => {
    expect(fadedRingLines(withFadedRing('/src/components/ui/input-group.tsx'))).toHaveLength(1);
  });

  it('reports the faded base outline of the shadcn globals.css', () => {
    expect(fadedRingLines({ 'globals.css': '@apply border-border outline-ring/50;' })).toHaveLength(
      1
    );
  });

  it('allows the soft halo of a field, which has a solid border', () => {
    expect(
      fadedRingLines({ 'field.tsx': 'focus-visible:border-ring focus-visible:ring-ring/15' })
    ).toEqual([]);
  });
});
