import { describe, expect, it } from 'vitest';

/**
 * In every theme variant, the focus ring is the theme's primary color: the color of the send
 * button, the open chat, and the links. Rosé Pine had Iris (purple) as its ring while its primary
 * was Pine (teal) in Dawn and Rose in the dark variant, so the focus ring did not match the theme.
 * See `.kiro/steering/ui-ux-guidelines.md` (Accessibility) for the contrast rule of the ring.
 */
const STYLES = import.meta.glob<string>('/src/styles/*.css', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface TokenBlock {
  file: string;
  selector: string;
  tokens: Record<string, string>;
}

/** Each innermost `selector { ... }` block of a CSS file, with its custom properties */
const tokenBlocks = (file: string, css: string): TokenBlock[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    file,
    // The text after the last `;`: statements such as `@import` come before the first block
    selector: (match[1].split(';').at(-1) ?? '').trim().replace(/\s+/g, ' '),
    tokens: Object.fromEntries(
      [...match[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])
    ),
  }));

const BLOCKS = Object.entries(STYLES).flatMap(([file, css]) => tokenBlocks(file, css));
/** The blocks that set a primary color: one for each theme variant */
const PALETTES = BLOCKS.filter((block) => block.tokens['--primary'] !== undefined);

describe('theme focus ring', () => {
  it('reads all 8 theme variants', () => {
    expect(PALETTES.map((block) => block.selector)).toEqual(
      expect.arrayContaining([
        ':root',
        '.dark',
        ":root[data-theme='cosmic-night']",
        ":root.dark[data-theme='cosmic-night']",
        ":root[data-theme='cobaltz']",
        ":root.dark[data-theme='cobaltz']",
        ":root[data-theme='rose-pine']",
        ":root.dark[data-theme='rose-pine']",
      ])
    );
  });

  it.each(PALETTES.map((block) => [`${block.file} ${block.selector}`, block] as const))(
    '%s: the ring is the primary color',
    (_name, { tokens }) => {
      expect(tokens['--ring']).toBe(tokens['--primary']);
      if (tokens['--sidebar-primary'] !== undefined) {
        expect(tokens['--sidebar-ring']).toBe(tokens['--sidebar-primary']);
      }
    }
  );
});
