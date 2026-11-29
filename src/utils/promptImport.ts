/**
 * Saved prompts from files: each Markdown (`.md`, `.markdown`) or text (`.txt`) file becomes one
 * prompt.
 *
 * - The name is the `title` in the YAML front matter of the file, or else the file name without
 *   its extension.
 * - The front matter is not part of the prompt. Notes apps (Obsidian) put it at the top.
 * - A file that is only one fenced code block gives the text in the block. Notes apps keep a
 *   prompt in a fence, so that its line breaks and tags show as typed.
 *
 * Shared code: no DOM and no Node imports.
 */

/** The file types that the Import button accepts */
export const PROMPT_FILE_ACCEPT = '.md,.markdown,.txt,text/markdown,text/plain';

/** A larger file is not a prompt: it is a document */
export const PROMPT_FILE_MAX_BYTES = 256 * 1024;

export const PROMPT_NAME_MAX_LENGTH = 100;

/** The category of an imported prompt, so that you can find the imports with the filter */
export const IMPORTED_PROMPT_CATEGORY = 'imported';

export type PromptFileSkip = 'type' | 'size' | 'empty' | 'binary' | 'duplicate' | 'read';

/** Why a file did not become a prompt, in words */
export const PROMPT_FILE_SKIP_TEXT: Record<PromptFileSkip, string> = {
  type: 'not a .md or .txt file',
  size: 'larger than 256 KB',
  empty: 'no prompt text',
  binary: 'not a text file',
  duplicate: 'already saved',
  read: 'cannot read the file',
};

const EXTENSION = /\.(md|markdown|txt)$/i;

export const isPromptFileName = (fileName: string): boolean => EXTENSION.test(fileName);

export type ParsedPromptFile =
  | { ok: true; name: string; content: string }
  | { ok: false; reason: Extract<PromptFileSkip, 'empty' | 'binary'> };

export function parsePromptFile(fileName: string, text: string): ParsedPromptFile {
  // A NUL character does not occur in text
  if (text.includes('\u0000')) return { ok: false, reason: 'binary' };
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const { title, body } = splitFrontMatter(normalized);
  const content = unwrapFence(withoutLeadingRule(body).trim()).trim();
  if (!content) return { ok: false, reason: 'empty' };
  return { ok: true, name: promptName(title, fileName), content };
}

/** The YAML front matter (`---` lines at the top) apart from the text, and its title */
function splitFrontMatter(text: string): { title: string; body: string } {
  const match = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { title: '', body: text };
  const titleLine = /^title:[ \t]*(.*)$/m.exec(match[1] ?? '');
  return {
    title: titleLine ? unquote(titleLine[1].trim()) : '',
    body: text.slice(match[0].length),
  };
}

const unquote = (value: string): string => {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
};

/** A horizontal rule at the top (often right after the front matter) is not prompt text */
const withoutLeadingRule = (text: string): string =>
  text.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/, '');

/**
 * The text in the fence when the whole text is one fenced code block. A text with more than one
 * block, or with text out of the fence, stays as it is.
 */
function unwrapFence(text: string): string {
  const open = /^(`{3,}|~{3,})[^\n`]*\n/.exec(text);
  if (!open) return text;
  const marker = open[1];
  const lines = text.slice(open[0].length).split('\n');
  const closing = lines.pop()?.trim() ?? '';
  // The closing fence has the same character, at least as many times, and nothing else
  if (!new RegExp(`^\\${marker[0]}{${marker.length},}$`).test(closing)) return text;
  // A fence of the same character inside: the text has more than one block
  const sameFence = `${marker[0]}${marker[0]}${marker[0]}`;
  if (lines.some((line) => line.trimStart().startsWith(sameFence))) return text;
  return lines.join('\n');
}

function promptName(title: string, fileName: string): string {
  const stem = fileName.replace(/^.*[\\/]/, '').replace(EXTENSION, '');
  const name = (title || stem).replace(/\s+/g, ' ').trim() || 'Imported prompt';
  return name.slice(0, PROMPT_NAME_MAX_LENGTH).trimEnd();
}

export interface PromptImportResult {
  /** The names of the new prompts, in file order */
  imported: string[];
  skipped: Array<{ fileName: string; reason: PromptFileSkip }>;
}

const SKIPPED_NAMES_SHOWN = 3;

/** The toast after an import: a title, and the files that did not become prompts */
export function promptImportSummary(result: PromptImportResult): {
  title: string;
  description?: string;
} {
  const count = result.imported.length;
  const title =
    count === 0 ? 'No prompts imported' : `Imported ${count} ${count === 1 ? 'prompt' : 'prompts'}`;
  if (result.skipped.length === 0) return { title };
  const shown = result.skipped
    .slice(0, SKIPPED_NAMES_SHOWN)
    .map(({ fileName, reason }) => `${fileName} (${PROMPT_FILE_SKIP_TEXT[reason]})`);
  const more = result.skipped.length - shown.length;
  return {
    title,
    description: `Skipped ${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}.`,
  };
}
