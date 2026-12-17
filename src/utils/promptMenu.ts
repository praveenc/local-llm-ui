/**
 * The saved-prompt menu of the message box: type "/" at the start of an empty message box, and
 * the menu shows the saved prompts. The text after "/" filters them by name and category.
 *
 * Shared code: no DOM and no Node imports.
 */

/** The fields of a saved prompt that the menu uses */
interface MenuPrompt {
  name: string;
  category: string;
}

/** The menu shows at most this many prompts; type more of the name to find the others */
export const PROMPT_MENU_LIMIT = 50;

/**
 * The text after "/" when the message box holds only "/" and a filter on one line, or `null`.
 * A new line ends the filter: the text is then a message.
 */
export const slashPromptQuery = (value: string): string | null => {
  const match = /^\/([^\n]*)$/.exec(value);
  return match ? match[1] : null;
};

/** True when the text has every word of the query, with no regard to case */
export const hasEveryWord = (text: string, query: string): boolean => {
  const lower = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => lower.includes(word));
};

/**
 * The prompts whose name or category has every word of the query. Names that start with the
 * query come first; the order is otherwise the order of the list (newest first).
 */
export function matchSavedPrompts<T extends MenuPrompt>(prompts: readonly T[], query: string): T[] {
  if (!query.trim()) return prompts.slice(0, PROMPT_MENU_LIMIT);
  const matches = prompts.filter((prompt) =>
    hasEveryWord(`${prompt.name} ${prompt.category}`, query)
  );
  const start = query.trim().toLowerCase();
  const startsWith = (prompt: T) => prompt.name.toLowerCase().startsWith(start);
  return [...matches.filter(startsWith), ...matches.filter((prompt) => !startsWith(prompt))].slice(
    0,
    PROMPT_MENU_LIMIT
  );
}

/** The first line of a prompt with text, for the second line of a menu item */
export const promptPreview = (content: string): string =>
  content
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? '';
