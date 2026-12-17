#!/usr/bin/env node
/**
 * Builds the landing page (site/) into dist-site/ for GitHub Pages (.github/workflows/pages.yml).
 *
 * - Copies site/ to dist-site/. The old dist-site/ goes first, so no stale file stays.
 * - Replaces __VERSION__ with the version in package.json in each .html file.
 * - Exits with code 1 if package.json has no version, or if a placeholder stays in a built .html
 *   or .js file.
 */
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'site');
const OUT = join(ROOT, 'dist-site');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
if (!version) {
  console.error('build-site: package.json has no version');
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
// .DS_Store and other dot files are local, not part of the site
cpSync(SRC, OUT, { recursive: true, filter: (src) => !/(^|[/\\])\.[^/\\]+$/.test(src) });

const files = readdirSync(OUT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));
for (const file of files.filter((f) => f.endsWith('.html'))) {
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('__VERSION__', version));
}

const left = files.filter(
  (f) => /\.(html|js)$/.test(f) && /__VERSION__/.test(readFileSync(f, 'utf8'))
);
if (left.length > 0) {
  console.error(`build-site: a placeholder stays in ${left.join(', ')}`);
  process.exit(1);
}
console.log(`build-site: dist-site/ with version ${version}, ${files.length} files`);
