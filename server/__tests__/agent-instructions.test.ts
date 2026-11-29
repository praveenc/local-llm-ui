// @vitest-environment node
/**
 * AGENTS.md is the only copy of the instructions for coding agents (#135). These checks keep it
 * that way, and keep its references true: a path, a command, or a SEC number that it names must
 * exist. An agent follows a stale path or command without a question, so a stale line costs more
 * than a missing one.
 */
import { existsSync, readFileSync, readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

/** The docs that the checks read */
const AGENT_DOCS = ['AGENTS.md', 'docs/ARCHITECTURE.md'];

/** Folders that hold no project instructions */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

function findFiles(dir: string, names: ReadonlySet<string>, found: string[] = []): string[] {
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) findFiles(relative, names, found);
    } else if (names.has(entry.name)) {
      found.push(relative);
    }
  }
  return found;
}

/** Repository paths in a doc: relative Markdown links and code spans that start with a top folder */
function referencedPaths(doc: string, text: string): string[] {
  const docDir = path.dirname(doc);
  const links = [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
    .map((match) => match[1])
    .filter((target) => !/^[a-z]+:/i.test(target))
    .map((target) => path.normalize(path.join(docDir, target)));
  const spans = [...text.matchAll(/`([^`\s]+)`/g)]
    .map((match) => match[1])
    .filter((span) => /^(src|server|docs|scripts|public|\.kiro|\.husky)\//.test(span))
    // A glob or a shortened path is not one file
    .filter((span) => !/[*…{}]/.test(span));
  return [...new Set([...links, ...spans])];
}

describe('agent instructions', () => {
  it('keeps one copy: AGENTS.md at the root, and CLAUDE.md only imports it', () => {
    expect(existsSync(path.join(ROOT, 'AGENTS.md'))).toBe(true);
    expect(read('CLAUDE.md').trim()).toBe('@AGENTS.md');
    expect(findFiles('.', new Set(['AGENTS.md', 'CLAUDE.md'])).sort()).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
    ]);
  });

  it.each(AGENT_DOCS)('%s names only paths that exist', (doc) => {
    const missing = referencedPaths(doc, read(doc)).filter(
      (target) => !existsSync(path.join(ROOT, target))
    );
    expect(missing).toEqual([]);
  });

  it('names only make targets and npm scripts that exist', () => {
    const text = read('AGENTS.md');
    const makefile = read('Makefile');
    const scripts = Object.keys(
      (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
    );
    // Commands in a code span or at the start of a line of a code block, not words in the text
    const targets = [...text.matchAll(/(?:^|`)make ([a-z][\w-]*)/gm)].map((match) => match[1]);
    const runs = [...text.matchAll(/(?:^|`)npm run ([\w:-]+)/gm)].map((match) => match[1]);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.filter((target) => !new RegExp(`^${target}:`, 'm').test(makefile))).toEqual([]);
    expect(runs.filter((run) => !scripts.includes(run))).toEqual([]);
  });

  it('names only SEC rules that docs/SECURITY-LEARNINGS.md has', () => {
    const learnings = read('docs/SECURITY-LEARNINGS.md');
    const cited = [...new Set([...read('AGENTS.md').matchAll(/\bSEC-\d+\b/g)].map((m) => m[0]))];
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.filter((id) => !learnings.includes(`### ${id}:`))).toEqual([]);
  });

  it('keeps personal agent files out of Git', () => {
    const ignored = read('.gitignore').split('\n');
    expect(ignored).toContain('CLAUDE.local.md');
  });
});
