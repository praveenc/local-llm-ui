#!/usr/bin/env node
/**
 * The diff report of `make verify`: what a branch adds to the product, compared with its base.
 *
 * - FAIL: new unused code (knip finds an unused file, export, type, or dependency that the base
 *   does not have). Existing findings do not count, so old debt does not block a change.
 * - WARN: product code grows with no test change; a refactor grows the product code; the first
 *   loaded bundle grows by more than 2% or 20 KB; a new dependency. A person decides.
 * - INFO: lines by area, new `shortcut:` comments.
 *
 * The diff includes changes that are not committed. Base: `VERIFY_BASE`, else `origin/main`.
 * Exit code 1 when a check fails. In GitHub Actions the report also goes to the job summary.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const run = (cmd, args, cwd = ROOT) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64e6,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const git = (...args) => run('git', args).trim();

const baseRef = process.env.VERIFY_BASE ?? 'origin/main';
const base = git('merge-base', 'HEAD', baseRef);
const branch = process.env.GITHUB_HEAD_REF || git('rev-parse', '--abbrev-ref', 'HEAD');

// ─── Lines by area ───────────────────────────────────────────────────────────

const area = (file) => {
  if (/(^|\/)(__tests__|e2e)\/|^src\/test\/|\.test\.tsx?$/.test(file)) return 'tests';
  if (file.startsWith('docs/') || file.endsWith('.md')) return 'docs';
  if (/^(src|server)\//.test(file) || file === 'vite.config.ts') return 'product';
  return 'other';
};

const lines = { product: [0, 0], tests: [0, 0], docs: [0, 0], other: [0, 0] };
const productFiles = [];
for (const row of git('diff', '--numstat', base).split('\n').filter(Boolean)) {
  const [added, removed, file] = row.split('\t');
  if (added === '-' || file === 'package-lock.json') continue;
  lines[area(file)][0] += Number(added);
  lines[area(file)][1] += Number(removed);
  if (area(file) === 'product' && Number(added) > 0) productFiles.push(file);
}
const untracked = git('ls-files', '--others', '--exclude-standard')
  .split('\n')
  .filter(Boolean)
  .map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }))
  // A binary file (an image) has no lines to count. Git also gives '-' for its numstat.
  .filter(({ text }) => !text.includes('\0'));
for (const { file, text } of untracked) {
  lines[area(file)][0] += text.split('\n').length;
  if (area(file) === 'product') productFiles.push(file);
}
const net = ([added, removed]) => added - removed;
const signed = (n) => (n > 0 ? `+${n}` : String(n));

// ─── New `shortcut:` comments ────────────────────────────────────────────────

// A line comment, block comment, or shell comment whose first word is the shortcut marker
const isShortcut = (line) => /(\/\/|\/\*|^\s*\*|#)\s*shortcut:/.test(line);
const shortcuts = git('diff', '-U0', base)
  .split('\n')
  .filter((l) => l.startsWith('+') && !l.startsWith('+++') && isShortcut(l.slice(1)))
  .map((l) => l.slice(1).trim());
for (const { text } of untracked) {
  for (const l of text.split('\n')) {
    if (isShortcut(l)) shortcuts.push(l.trim());
  }
}

// ─── New dependencies ────────────────────────────────────────────────────────

const depNames = (pkg) => [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
];
const baseDeps = new Set(depNames(JSON.parse(git('show', `${base}:package.json`))));
const newDeps = depNames(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))).filter(
  (d) => !baseDeps.has(d)
);

// ─── knip and bundle size, for HEAD and for the base ─────────────────────────

/** Each knip finding as one line, for example "exports: src/a.ts foo" */
function knipFindings(cwd) {
  const out = run('npx', ['knip', '--reporter', 'json', '--no-exit-code', '--no-progress'], cwd);
  const findings = new Set();
  for (const issue of JSON.parse(out).issues) {
    for (const [type, items] of Object.entries(issue)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const name = Array.isArray(item) ? item.map((i) => i.name).join(' = ') : item.name;
        findings.add(type === 'files' ? `files: ${issue.file}` : `${type}: ${issue.file} ${name}`);
      }
    }
  }
  return findings;
}

/**
 * Bytes of all built JS and CSS, and of the files that the page loads first. The check uses the
 * minified bytes: gzip bytes change by about 1 KB when the minifier only renames variables.
 */
function bundleSize(cwd) {
  const out = mkdtempSync(join(tmpdir(), 'verify-dist-'));
  try {
    run('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'silent'], cwd);
    const assets = join(out, 'assets');
    let all = 0;
    for (const f of readdirSync(assets)) {
      if (/\.(js|css)$/.test(f)) all += statSync(join(assets, f)).size;
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    let entry = 0;
    let entryGzip = 0;
    for (const [, path] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)) {
      const bytes = readFileSync(join(out, path));
      entry += bytes.length;
      entryGzip += gzipSync(bytes).length;
    }
    return { all, entry, entryGzip };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const head = { knip: knipFindings(ROOT), size: bundleSize(ROOT) };
const baseDir = mkdtempSync(join(tmpdir(), 'verify-base-'));
let baseResult;
let added = false;
try {
  git('worktree', 'add', '--detach', baseDir, base);
  added = true;
  // The base uses this checkout's packages: an install would take minutes
  symlinkSync(join(ROOT, 'node_modules'), join(baseDir, 'node_modules'));
  let size = null;
  try {
    size = bundleSize(baseDir);
  } catch {
    // The base imports a package that this branch removed, so it does not build here
  }
  baseResult = { knip: knipFindings(baseDir), size };
} finally {
  // If `worktree add` fails, its error is the one to show, not an error of `worktree remove`
  if (added) git('worktree', 'remove', '--force', baseDir);
  rmSync(baseDir, { recursive: true, force: true });
}
const newFindings = [...head.knip].filter((f) => !baseResult.knip.has(f)).sort();

// ─── Report ──────────────────────────────────────────────────────────────────

const rows = [];
const add = (check, result, detail) => rows.push({ check, result, detail });
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

add(
  'New unused code (knip)',
  newFindings.length ? 'FAIL' : 'PASS',
  newFindings.length
    ? `${newFindings.length} new (listed below)`
    : `none new (${head.knip.size} old)`
);

const productGrowth = net(lines.product);
const testsAdded = lines.tests[0];
add(
  'Tests for product changes',
  lines.product[0] > 0 && testsAdded === 0 ? 'WARN' : 'PASS',
  lines.product[0] > 0 && testsAdded === 0
    ? `product code changed, no test changed: ${productFiles.slice(0, 5).join(', ')}${productFiles.length > 5 ? ` and ${productFiles.length - 5} more` : ''}`
    : `tests +${testsAdded} lines`
);

if (branch.startsWith('refactor/')) {
  add(
    'Refactor does not grow the product',
    productGrowth > 0 ? 'WARN' : 'PASS',
    `product ${signed(productGrowth)} lines`
  );
}

const bytesDelta = (n) =>
  Math.abs(n) < 1024 ? `${signed(n)} B` : `${signed(Math.round(n / 102.4) / 10)} KB`;
if (baseResult.size) {
  const entryDelta = head.size.entry - baseResult.size.entry;
  const entryGrew = entryDelta > Math.max(20 * 1024, baseResult.size.entry * 0.02);
  add(
    'First-load bundle',
    entryGrew ? 'WARN' : 'PASS',
    `${kb(head.size.entry)} (${bytesDelta(entryDelta)}), ${kb(head.size.entryGzip)} gzip; all JS and CSS ${kb(head.size.all)} (${bytesDelta(head.size.all - baseResult.size.all)})`
  );
} else {
  add(
    'First-load bundle',
    'WARN',
    `${kb(head.size.entry)}, ${kb(head.size.entryGzip)} gzip; no comparison: the base does not build with the packages of this checkout (a removed package?)`
  );
}

add('New dependencies', newDeps.length ? 'WARN' : 'PASS', newDeps.join(', ') || 'none');

const fmtLines = (k) => `${k} +${lines[k][0]} −${lines[k][1]} (${signed(net(lines[k]))})`;
add('Lines changed', 'INFO', ['product', 'tests', 'docs', 'other'].map(fmtLines).join('; '));
add('New `shortcut:` comments', 'INFO', String(shortcuts.length));

const report = [
  `## Verification report: ${branch} (base ${base.slice(0, 7)})`,
  '',
  '| Check | Result | Detail |',
  '|---|---|---|',
  ...rows.map((r) => `| ${r.check} | ${r.result} | ${r.detail} |`),
  ...(newFindings.length
    ? ['', '**New unused code**', '', ...newFindings.map((f) => `- ${f}`)]
    : []),
  ...(shortcuts.length ? ['', '**New shortcuts**', '', ...shortcuts.map((s) => `- \`${s}\``)] : []),
  '',
].join('\n');

console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
process.exit(rows.some((r) => r.result === 'FAIL') ? 1 : 0);
