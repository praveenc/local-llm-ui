/** The arguments that hold a file path */
const PATH_KEYS: ReadonlySet<string> = new Set(['path', 'file_path']);

/** The text after the last `/` or backslash. A path with only separators stays as it is. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? path;
}

/**
 * One line that says what a tool call did, for the header. Web search shows its query; other
 * tools show the first string argument that looks like a target (url, path, query, name), else
 * the first string argument. A path shows its base name only: the folders can hold the home
 * folder and session ids, and the end of the path is the useful part.
 */
export function argsSummary(args: Record<string, unknown> | undefined): string | undefined {
  if (!args) return undefined;
  const preferred = ['query', 'url', 'path', 'file_path', 'name', 'command', 'prompt'];
  for (const key of preferred) {
    if (typeof args[key] === 'string' && args[key].trim()) {
      const value = args[key].trim();
      return PATH_KEYS.has(key) ? baseName(value) : value;
    }
  }
  const first = Object.values(args).find((v) => typeof v === 'string' && v.trim());
  return typeof first === 'string' ? first.trim() : undefined;
}
