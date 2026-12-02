/**
 * Toasts for web search failures.
 *
 * - All providers failed: an error toast with the reason of each provider.
 * - A fallback answered: a warning toast, but only for a rate limit, no quota left, or a bad
 *   key. The search worked, so the user would not see these problems otherwise. A timeout or
 *   an outage that a fallback covers gets no toast: it usually passes.
 *
 * The same provider and kind gets one toast in 10 minutes. A provider with no quota left
 * fails on each search, and a toast on each search is noise.
 */
import { toast } from 'sonner';

import {
  WEB_SEARCH_PROVIDER_LABELS,
  isWebSearchProvider,
  parseWebSearchIssues,
} from '../utils/webSearch';
import type { WebSearchIssue, WebSearchIssueKind } from '../utils/webSearch';

const COOLDOWN_MS = 10 * 60_000;
const FALLBACK_NOTICE_KINDS: readonly WebSearchIssueKind[] = ['rate-limited', 'quota', 'auth'];
const lastShown = new Map<string, number>();

const issueKey = (issue: WebSearchIssue) => `${issue.provider}:${issue.kind}`;
const issueText = (issue: WebSearchIssue) =>
  `${WEB_SEARCH_PROVIDER_LABELS[issue.provider]}: ${issue.message}`;

/** Shows the toast for a web search tool output, when it needs one */
export function notifyWebSearch(output: unknown, now = Date.now()): void {
  if (!output || typeof output !== 'object') return;
  const { provider, issues: raw } = output as { provider?: unknown; issues?: unknown };
  const answeredBy = isWebSearchProvider(provider) ? provider : undefined;
  const issues = parseWebSearchIssues(raw).filter(
    (issue) => !answeredBy || FALLBACK_NOTICE_KINDS.includes(issue.kind)
  );

  const fresh = issues.filter((issue) => {
    const shown = lastShown.get(issueKey(issue));
    return shown === undefined || now - shown >= COOLDOWN_MS;
  });
  if (fresh.length === 0) return;
  for (const issue of fresh) lastShown.set(issueKey(issue), now);

  const description = issues.map(issueText).join(' ');
  // One toast at a time: a newer search replaces the older toast
  if (answeredBy) {
    toast.warning(`Web search used ${WEB_SEARCH_PROVIDER_LABELS[answeredBy]}`, {
      id: 'web-search',
      description,
    });
  } else {
    toast.error('Web search failed', { id: 'web-search', description });
  }
}
