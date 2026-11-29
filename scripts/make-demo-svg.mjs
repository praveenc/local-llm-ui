#!/usr/bin/env node
/**
 * Build a hand-scripted terminal SVG: each line is a <text> node, commands are
 * revealed by a background-colored rect sliding with steps(N), and the whole
 * frame fades out and loops. No JavaScript in the SVG. GitHub plays the CSS
 * when the file is embedded as an image.
 *
 *   node scripts/make-demo-svg.mjs
 *   node scripts/make-demo-svg.mjs steps.json docs/assets/out.svg
 *
 * The steps file is a JSON array, or an object `{ title, ariaLabel, steps, theme? }`.
 * Each step is `{ "type": "cmd" | "out", "text": "...", "delay": <ms> }`.
 * `delay` is the pause after the previous step finishes (typing included).
 * An output step may set `tone` to text, dim, accent, or ok.
 *
 * The default palette is Cobaltz dark from src/styles/themes.css
 * (`:root.dark[data-theme='cobaltz']`). Every text color is checked at 4.5:1
 * against the terminal background before the file is written.
 *
 * Typing reveal: JetBrains Mono's advance is 600/1000, so at 14px a cell is
 * 8.4px. Each command line sets textLength to cells × 8.4 and lengthAdjust
 * "spacing", which locks the line to that width even when the viewer only has
 * a fallback (Cascadia is ~8.2px, DejaVu Sans Mono ~8.43px). The mask is the
 * same width and moves one cell per steps() tick. The mask is parked just
 * past the text, and the animation translates it left over the line. With
 * CSS off, or with prefers-reduced-motion, the mask stays parked and the
 * text is fully shown.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultStepsPath = resolve(root, 'scripts/install-demo.json');
const defaultOutPath = resolve(root, 'docs/assets/install-demo.svg');

/** Cobaltz dark tokens. Comments name the custom property in themes.css. */
const THEME = {
  background: '#0f2438', // --background
  chrome: '#162b40', // --card
  border: '#2d4051', // --border
  title: '#80a4c2', // --muted-foreground
  prompt: '#ffcc00', // --primary
  command: '#ffffff', // --foreground
  text: '#ffffff', // --foreground
  dim: '#80a4c2', // --muted-foreground
  accent: '#82aaff', // --chart-2
  ok: '#6fd640', // --status-ok
  // Window dots, not text: --destructive, --primary, --status-ok
  dots: ['#ed7482', '#ffcc00', '#6fd640'],
};

const TONES = ['text', 'dim', 'accent', 'ok'];
const MIN_CONTRAST = 4.5;
const FONT_SIZE = 14;
/** JetBrains Mono advance width (600 / 1000) at FONT_SIZE. */
const CHAR_W = 8.4;
const TYPE_MS = 28;
const FADE_IN_MS = 10;
const HOLD_MS = 3200;
const FADE_OUT_MS = 800;
const PAD_X = 22;
const LINE_H = 21;
const TITLE_H = 36;
const FIRST_BASELINE = 62;
const BOTTOM = 31;
const MIN_WIDTH = 640;

const args = process.argv.slice(2);
if (args.length > 2) {
  console.error('Usage: node scripts/make-demo-svg.mjs [steps.json] [out.svg]');
  process.exit(1);
}

const stepsPath = args[0] ? resolve(args[0]) : defaultStepsPath;
const outPath = args[1] ? resolve(args[1]) : defaultOutPath;

const config = loadConfig(readFileSync(stepsPath, 'utf8'));
const theme = mergeTheme(config.theme);
const steps = config.steps.map((step, index) => normalizeStep(step, index));
const { events, durationMs, fadeStart } = timeline(steps);
const geometry = layout(events);
const contrasts = checkContrast(theme, events);
const svg = renderSvg({ config, theme, events, durationMs, fadeStart, geometry });

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, svg);

if (stepsPath === defaultStepsPath) warnIfRepoDrift(steps);

const bytes = Buffer.byteLength(svg);
console.log(
  `${relative(root, outPath)}  ${bytes} bytes  ${(durationMs / 1000).toFixed(3)}s  ${events.length} lines  ${geometry.width}×${geometry.height}`
);
for (const row of contrasts) {
  console.log(`  ${row.name.padEnd(16)} ${row.fg} on ${row.bg}  ${row.ratio.toFixed(2)}:1`);
}

function loadConfig(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    fail(`steps file is not valid JSON (${error.message})`);
  }
  if (Array.isArray(data)) {
    return { title: 'terminal', ariaLabel: 'Terminal session', steps: data };
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.steps)) {
    fail('steps file must be an array, or an object with a steps array');
  }
  if (data.steps.length === 0) fail('steps array is empty');
  return data;
}

function mergeTheme(override) {
  if (override === undefined) return { ...THEME, dots: [...THEME.dots] };
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    fail('theme must be an object');
  }
  const theme = { ...THEME, ...override, dots: override.dots ?? THEME.dots };
  for (const key of ['background', 'chrome', 'border', 'title', 'prompt', 'command', ...TONES]) {
    if (!isHex(theme[key])) fail(`theme.${key} must be a #rrggbb color`);
  }
  if (!Array.isArray(theme.dots) || theme.dots.length !== 3 || theme.dots.some((d) => !isHex(d))) {
    fail('theme.dots must be three #rrggbb colors');
  }
  return theme;
}

function normalizeStep(step, index) {
  const where = `step ${index}`;
  if (!step || typeof step !== 'object' || Array.isArray(step)) fail(`${where} is not an object`);
  if (step.type !== 'cmd' && step.type !== 'out') {
    fail(`${where} type must be "cmd" or "out"`);
  }
  if (typeof step.text !== 'string' || step.text.length === 0) fail(`${where} needs text`);
  if (step.text.includes('\n')) fail(`${where} must be a single line`);
  if (typeof step.delay !== 'number' || !Number.isFinite(step.delay) || step.delay < 0) {
    fail(`${where} delay must be a non-negative number of milliseconds`);
  }
  if (step.type === 'cmd' && step.tone !== undefined)
    fail(`${where} tone is only for output lines`);
  const tone = step.tone ?? 'text';
  if (step.type === 'out' && !TONES.includes(tone)) {
    fail(`${where} tone must be ${TONES.join(', ')}`);
  }
  const text = step.type === 'cmd' ? `$ ${step.text}` : step.text;
  return { type: step.type, text, tone, delay: step.delay, chars: Array.from(text).length };
}

function timeline(steps) {
  let cursor = 0;
  const events = steps.map((step) => {
    cursor += step.delay;
    const start = cursor;
    const typeMs = step.type === 'cmd' ? step.chars * TYPE_MS : 0;
    cursor += typeMs;
    return { ...step, start, typeMs, width: round1(step.chars * CHAR_W) };
  });
  const fadeStart = cursor + HOLD_MS;
  return { events, fadeStart, durationMs: fadeStart + FADE_OUT_MS };
}

function layout(events) {
  const maxWidth = Math.max(...events.map((event) => event.width));
  const width = Math.max(MIN_WIDTH, Math.ceil(PAD_X + maxWidth + PAD_X));
  const height = FIRST_BASELINE + (events.length - 1) * LINE_H + BOTTOM;
  return { width, height };
}

function checkContrast(theme, events) {
  const pairs = [
    ['prompt', theme.prompt, theme.background],
    ['command', theme.command, theme.background],
    ['title', theme.title, theme.background],
    ['title on chrome', theme.title, theme.chrome],
  ];
  const tones = new Set(events.filter((event) => event.type === 'out').map((event) => event.tone));
  for (const tone of tones) pairs.push([tone, theme[tone], theme.background]);

  const rows = [];
  const seen = new Set();
  for (const [name, fg, bg] of pairs) {
    const key = `${name}|${fg}|${bg}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ratio = contrast(fg, bg);
    if (ratio < MIN_CONTRAST) {
      fail(`${name} ${fg} on ${bg} is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
    }
    rows.push({ name, fg, bg, ratio });
  }
  return rows;
}

function renderSvg({ config, theme, events, durationMs, fadeStart, geometry }) {
  const { width, height } = geometry;
  const durationS = (durationMs / 1000).toFixed(3);
  const fadePct = fmtPct(percent(fadeStart, durationMs));
  const title = config.title ?? 'terminal';
  const label = config.ariaLabel ?? title;
  const css = [];

  css.push(
    `text{font-family:'JetBrains Mono','Cascadia Code','SF Mono',Consolas,'DejaVu Sans Mono',monospace;font-size:${FONT_SIZE}px;white-space:pre;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0}`
  );

  const body = [];
  events.forEach((event, index) => {
    const startPct = fmtPct(percent(event.start, durationMs));
    const shownPct = fmtPct(
      Math.max(
        percent(event.start + FADE_IN_MS, durationMs),
        percent(event.start, durationMs) + 0.001
      )
    );
    css.push(
      `@keyframes l${index}{0%,${startPct}%{opacity:0}${shownPct}%,${fadePct}%{opacity:1}100%{opacity:0}}.l${index}{animation:l${index} ${durationS}s linear infinite}`
    );

    const y = FIRST_BASELINE + index * LINE_H;
    const fill = event.type === 'cmd' ? null : theme[event.tone];
    const content =
      event.type === 'cmd'
        ? `<tspan fill="${theme.prompt}">$ </tspan><tspan fill="${theme.command}">${escapeXml(event.text.slice(2))}</tspan>`
        : `<tspan fill="${fill}">${escapeXml(event.text)}</tspan>`;
    body.push(
      `<text class="ln l${index}" xml:space="preserve" x="${PAD_X}" y="${y}" textLength="${event.width}" lengthAdjust="spacing">${content}</text>`
    );

    if (event.type === 'cmd') {
      const endPct = fmtPct(percent(event.start + event.typeMs, durationMs));
      css.push(
        `@keyframes w${index}{0%,${startPct}%{transform:translateX(-${event.width}px)}${endPct}%,100%{transform:translateX(0)}}.w${index}{animation:w${index} ${durationS}s steps(${event.chars},end) infinite}`
      );
      // Parked just past the glyphs. The animation pulls it back over the line.
      body.push(
        `<rect class="wipe w${index}" x="${PAD_X + event.width}" y="${y - 15}" width="${event.width}" height="21" fill="${theme.background}"/>`
      );
    }
  });

  css.push(
    `@media (prefers-reduced-motion:reduce){text.ln{animation:none!important;opacity:1!important}rect.wipe{animation:none!important;transform:none!important}}`
  );

  const dots = theme.dots
    .map((fill, index) => `<circle cx="${22 + index * 20}" cy="18" r="6" fill="${fill}"/>`)
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}" overflow="hidden">
<!-- Generated by scripts/make-demo-svg.mjs. Edit the steps JSON and regenerate. -->
<style>
${css.join('\n')}
</style>
<rect width="${width}" height="${height}" rx="14" fill="${theme.background}"/>
<rect width="${width}" height="${TITLE_H}" rx="14" fill="${theme.chrome}"/><rect y="22" width="${width}" height="14" fill="${theme.chrome}"/>
<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="14" fill="none" stroke="${theme.border}"/>
${dots}
<text x="${width / 2}" y="23" text-anchor="middle" fill="${theme.title}" style="font-size:12.5px">${escapeXml(title)}</text>
${body.join('\n')}
</svg>
`;
}

function warnIfRepoDrift(steps) {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const expected = `> ${pkg.name}@${pkg.version} dev`;
  const lifecycle = steps.find(
    (step) => step.type === 'out' && step.text.startsWith(`> ${pkg.name}@`)
  );
  if (lifecycle && lifecycle.text !== expected) {
    console.warn(`warning: lifecycle line is "${lifecycle.text}", package.json is "${expected}"`);
  }
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
  const vite = lock.packages?.['node_modules/vite']?.version;
  const banner = steps.find((step) => step.type === 'out' && step.text.includes('VITE v'));
  if (vite && banner && !banner.text.includes(`VITE v${vite} `)) {
    console.warn(`warning: Vite banner does not name the locked Vite v${vite}`);
  }
}

function percent(ms, durationMs) {
  return (ms / durationMs) * 100;
}

function fmtPct(value) {
  return (Math.round(value * 1000) / 1000).toFixed(3);
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function isHex(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function fail(message) {
  console.error(`make-demo-svg: ${message}`);
  process.exit(1);
}

function channel(hex, index) {
  const byte = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return byte <= 0.04045 ? byte / 12.92 : ((byte + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

function contrast(foreground, background) {
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}
