/**
 * The label of a Kiro tool call of the kind `other`. Kiro (kiro-cli 3.8.0) sends two such calls
 * with an id in `rawInput.id`: a tool load (`tool::<server>::<tool>`) and a skill load
 * (`skill::<name>`). The work row shows a short label for them instead of the raw id.
 *
 * Keep this file free of DOM and Node imports.
 */

export interface OtherCallLabel {
  /** The label of the row, for example "Load tool" */
  name: string;
  /** The text after the label, for example the tool name. Absent: the row keeps its own summary. */
  detail?: string;
  /** The tooltip of the row. Absent: the row keeps its own tooltip. */
  tooltip?: string;
}

const TOOL_PREFIX = 'tool::';
const SKILL_PREFIX = 'skill::';
const SEPARATOR = '::';

/**
 * The label for the arguments of a call of the kind `other`. An id that is not one of the two
 * known forms gets the label "Tool" and no detail: the row then shows its own summary.
 */
export function otherCallLabel(args: Record<string, unknown> | undefined): OtherCallLabel {
  const id = typeof args?.id === 'string' ? args.id.trim() : '';

  if (id.startsWith(TOOL_PREFIX)) {
    const rest = id.slice(TOOL_PREFIX.length);
    const cut = rest.indexOf(SEPARATOR);
    const server = cut > 0 ? rest.slice(0, cut) : '';
    const tool = cut > 0 ? rest.slice(cut + SEPARATOR.length) : '';
    if (server && tool) {
      return { name: 'Load tool', detail: tool, tooltip: `MCP server: ${server}` };
    }
  }

  if (id.startsWith(SKILL_PREFIX)) {
    const skill = id.slice(SKILL_PREFIX.length);
    if (skill) return { name: 'Use skill', detail: skill };
  }

  return { name: 'Tool' };
}
