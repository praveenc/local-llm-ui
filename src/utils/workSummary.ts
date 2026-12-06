/**
 * What the work row says: the step that runs now, or a summary when the reply is done.
 *
 * Keep this file free of DOM and Node imports.
 */
import type { Provider } from '../db/types';
import type { ToolCallPart } from '../types/ai-messages';
import { ASK_USER_TOOL, openAskUser } from './askUser';
import { otherCallLabel } from './kiroOtherCall';
import { approvalOutcome, openQuestion } from './kiroPermissions';
import { argsSummary } from './toolCallSummary';
import { isToolCallFailed, isWebSearchTool, parseSearchResults, toolLabel } from './toolResults';

export interface WorkSummary {
  /** Parts of the summary line, for example ["Thought 4 s", "3 searches", "18 sources"] */
  parts: string[];
  /** Tool calls that failed; shown as "1 failed" */
  failed: number;
  /** Kiro tool calls that the user denied; shown as "1 denied" (not an error) */
  denied: number;
  /** Kiro tool calls whose question ended without an answer; shown as "1 not answered" */
  notAnswered: number;
}

/** The most distinct tool names listed one by one; more are counted as "N tool calls" */
const MAX_NAMED_TOOLS = 2;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Thought 4 s", "Thought 1 min 5 s", or "Thought" when the time is not known */
export function thoughtLabel(reasoningMs?: number): string {
  if (!reasoningMs || reasoningMs < 1000) return 'Thought';
  const seconds = Math.round(reasoningMs / 1000);
  if (seconds < 60) return `Thought ${seconds} s`;
  return `Thought ${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * What the summary counts a call as, for example "fetch call". A Kiro call of the kind `other`
 * has no name of its own: it counts as a "tool load", a "skill load", or a "tool call".
 */
function callNoun(t: ToolCallPart, provider?: Provider): string {
  if (t.toolName === ASK_USER_TOOL) return 'question set';
  if (t.toolName !== 'other') return `${toolLabel(t.toolName, provider)} call`;
  const { name } = otherCallLabel(t.args);
  if (name === 'Load tool') return 'tool load';
  if (name === 'Use skill') return 'skill load';
  return 'tool call';
}

export function summarizeWork({
  hasReasoning,
  reasoningMs,
  toolCalls,
  provider,
}: {
  hasReasoning: boolean;
  reasoningMs?: number;
  toolCalls: ToolCallPart[];
  /** The provider of the reply; Kiro's tool names read as words */
  provider?: Provider;
}): WorkSummary {
  const parts: string[] = [];
  if (hasReasoning) parts.push(thoughtLabel(reasoningMs));

  const searches = toolCalls.filter((t) => isWebSearchTool(t.toolName));
  if (searches.length) {
    parts.push(plural(searches.length, 'search', 'searches'));
    const urls = new Set(
      searches.flatMap((s) => (parseSearchResults(s.result) ?? []).map((r) => r.url))
    );
    if (urls.size) parts.push(plural(urls.size, 'source'));
  }

  const others = toolCalls.filter((t) => !isWebSearchTool(t.toolName));
  const byName = new Map<string, number>();
  for (const t of others) {
    const noun = callNoun(t, provider);
    byName.set(noun, (byName.get(noun) ?? 0) + 1);
  }
  if (byName.size > MAX_NAMED_TOOLS) {
    parts.push(plural(others.length, 'tool call'));
  } else {
    for (const [noun, count] of byName) parts.push(plural(count, noun));
  }

  const outcomes = toolCalls.map((t) => approvalOutcome(t.approvals));
  return {
    parts,
    failed: toolCalls.filter(isToolCallFailed).length,
    denied: outcomes.filter((o) => o === 'denied').length,
    notAnswered: outcomes.filter((o) => o === 'not-answered').length,
  };
}

const shorten = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * The step that runs now, while the reply streams: Kiro's open question, else the tool that waits
 * for its result, else "Thinking…" before any answer text. Undefined once the answer text streams
 * and no question is open.
 */
export function currentStep({
  hasReasoning,
  hasText,
  toolCalls,
  provider,
}: {
  hasReasoning: boolean;
  hasText: boolean;
  toolCalls: ToolCallPart[];
  provider?: Provider;
}): string | undefined {
  for (const t of toolCalls) {
    const open = openQuestion(t.approvals) ?? openAskUser(t);
    // The question shows once, under the tool's line (permission-question.tsx, ask-user.tsx)
    if (open) return 'Waiting for your answer';
  }
  const pending = [...toolCalls].reverse().find((t) => t.status === 'pending');
  if (pending) {
    const target = argsSummary(pending.args);
    if (isWebSearchTool(pending.toolName)) {
      return target ? `Searching “${shorten(target)}”` : 'Searching';
    }
    if (pending.toolName === 'other') {
      // The same words as the row: "Load tool · <tool>", "Use skill · <skill>", "Tool"
      const label = otherCallLabel(pending.args);
      const detail = label.detail ?? target;
      return detail ? `${label.name} · ${shorten(detail)}` : label.name;
    }
    const name = toolLabel(pending.toolName, provider);
    return target ? `Running ${name} · ${shorten(target)}` : `Running ${name}`;
  }
  if (hasText) return undefined;
  return hasReasoning && toolCalls.length === 0 ? 'Thinking…' : 'Working…';
}
