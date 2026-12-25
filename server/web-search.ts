/**
 * Web search tool for the server proxies.
 *
 * One `webSearch` tool that calls Brave Search, Exa, or Tavily. It tries the providers in the
 * order that the browser sends. When a provider fails (no quota left, rate limit, bad key,
 * timeout, or outage), it tries the next one. The result has the same shape for all
 * providers, so the chat UI shows it the same way. Each failure gets a kind and a message
 * from the provider's documented error codes (see `toIssue`).
 *
 * API keys come from request headers. Do not log them.
 */
import { tool } from 'ai';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

import {
  WEB_SEARCH_KEY_HEADERS,
  WEB_SEARCH_ORDER_HEADER,
  WEB_SEARCH_PROVIDERS,
  WEB_SEARCH_PROVIDER_LABELS,
  isWebSearchProvider,
} from '../src/utils/webSearch.ts';
import type { WebSearchIssue, WebSearchProvider } from '../src/utils/webSearch.ts';

export interface WebSearchProviderKey {
  provider: WebSearchProvider;
  apiKey: string;
}

export type TimeRange = 'day' | 'week' | 'month' | 'year';

interface WebSearchResult {
  title: string;
  url: string;
  content: string;
  publishedDate?: string;
}

export interface WebSearchOutput {
  query: string;
  /** Provider that returned the results. Not set when all providers failed. */
  provider?: WebSearchProvider;
  results: WebSearchResult[];
  /** What Exa tells the model about these results, for example that it relaxed a restriction */
  notices?: string[];
  /** Providers that failed before a provider returned results, or all of them */
  failures?: string[];
  /** The same failures with their kind, for the browser's toasts */
  issues?: WebSearchIssue[];
  /** Set when all providers failed */
  error?: string;
}

export const WEB_SEARCH_KEY_REQUIRED_ERROR =
  'Web search needs an API key. Add a Brave Search, Exa, or Tavily key in Preferences > Web Search.';

const MAX_RESULTS = 5;
const MAX_CONTENT_CHARS = 1500;
const MAX_ERROR_CHARS = 200;
// Exa includes the text of 10 results in the price of a search, so 8 results cost the same as 5
const EXA_RESULTS = 8;
/** Exa sets the length of each excerpt. This is the limit for all of them, for small models. */
const EXA_TOTAL_CHARS = 12_000;
/** The limit of the Exa API */
const EXA_OBJECTIVE_CHARS = 4096;
const MAX_NOTICES = 3;
const REQUEST_TIMEOUT_MS = 15_000;

const TIME_RANGE_DAYS: Record<TimeRange, number> = { day: 1, week: 7, month: 31, year: 365 };
const BRAVE_FRESHNESS: Record<TimeRange, string> = {
  day: 'pd',
  week: 'pw',
  month: 'pm',
  year: 'py',
};

/**
 * Providers that have a key in the request headers, in the order the browser asked for.
 * Without an order header, uses the default order.
 */
export function getWebSearchProviders(headers: IncomingHttpHeaders): WebSearchProviderKey[] {
  const read = (name: string): string | undefined => {
    const value = headers[name.toLowerCase()];
    return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
  };

  const order = read(WEB_SEARCH_ORDER_HEADER)
    ?.split(',')
    .map((name) => name.trim()) ?? [...WEB_SEARCH_PROVIDERS];

  const providers: WebSearchProviderKey[] = [];
  for (const name of new Set(order)) {
    if (!isWebSearchProvider(name)) continue;
    const apiKey = read(WEB_SEARCH_KEY_HEADERS[name]);
    if (apiKey) providers.push({ provider: name, apiKey });
  }
  return providers;
}

interface WebSearchInput {
  query: string;
  timeRange?: TimeRange;
  objective?: string;
}

/**
 * The `webSearch` tool. Exa searches by meaning, so when Exa is the primary provider the model
 * gets the rules of https://exa.ai/docs/search/best-practices and an `objective` field. A
 * fallback provider gets the same query without the objective.
 */
export function createWebSearchTool(providers: WebSearchProviderKey[], now = new Date()) {
  const exaFirst = providers[0]?.provider === 'exa';
  const today = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const base = z.object({
    query: z
      .string()
      .min(1)
      .max(400)
      .describe(
        exaFirst
          ? 'One natural-language sentence that describes the web page to find: the subject, the type of source, and the time period if it matters. Example: "Release notes of the latest Node.js LTS version on the official Node.js website". Do not write a list of keywords or search operators.'
          : 'The search query'
      ),
    timeRange: z
      .enum(['day', 'week', 'month', 'year'])
      .optional()
      .describe(
        exaFirst
          ? 'Removes all pages published before this recent time range. Use it only when older pages are of no use. If new pages are only better, write the time period in the query instead.'
          : 'Only return results published within this recent time range'
      ),
  });
  const inputSchema: z.ZodType<WebSearchInput> = exaFirst
    ? base.extend({
        // The schema says "required", but a small model that leaves it out still gets its search
        objective: z
          .preprocess((value) => (typeof value === 'string' ? value : ''), z.string())
          .describe(
            'The goal of this search, in one to three sentences: which sources to rank first, which to leave out, and which facts or numbers to find. Do not include personal details of the user.'
          ),
      })
    : base;
  return tool({
    description:
      `Search the web for current information. Today is ${today}. Returns the top results, each with a title, URL, and text excerpt.` +
      (exaFirst
        ? ' Start with one search. If the question has separate parts, make one search for each part. Search again only when a necessary fact is missing. Do not repeat a search in other words.'
        : ''),
    inputSchema,
    execute: ({ query, timeRange, objective }, { abortSignal }) =>
      searchWeb(providers, query, timeRange, abortSignal, objective),
  });
}

/**
 * Search with each provider in turn until one returns results. Does not throw when all
 * providers fail: returns the errors, so the model and the UI can show them. Throws only
 * when the request is cancelled.
 */
export async function searchWeb(
  providers: WebSearchProviderKey[],
  query: string,
  timeRange?: TimeRange,
  abortSignal?: AbortSignal,
  /** The goal of the search. Only Exa gets it. */
  objective?: string
): Promise<WebSearchOutput> {
  const issues: WebSearchIssue[] = [];

  for (const { provider, apiKey } of providers) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout;
    try {
      const found = await SEARCHERS[provider](apiKey, query, timeRange, signal, objective);
      return { query, provider, ...found, ...(issues.length > 0 && failureFields(issues)) };
    } catch (error) {
      if (abortSignal?.aborted) throw error;
      const issue = toIssue(provider, error);
      // The kind and the status only: the message can hold text from the provider
      console.warn(
        `[web search] ${WEB_SEARCH_PROVIDER_LABELS[provider]}: ${issue.kind}` +
          (error instanceof SearchError ? ` (HTTP ${error.status})` : '')
      );
      issues.push(issue);
    }
  }

  const { failures } = failureFields(issues);
  return {
    query,
    results: [],
    ...(issues.length > 0 && { failures, issues }),
    error:
      issues.length > 0
        ? `Web search failed. ${failures.join(' ')}`
        : 'Web search failed: no provider has an API key.',
  };
}

type Searcher = (
  apiKey: string,
  query: string,
  timeRange: TimeRange | undefined,
  signal: AbortSignal,
  objective?: string
) => Promise<Pick<WebSearchOutput, 'results' | 'notices'>>;

// ─── Brave Search ────────────────────────────────────────────────────────────
// https://api-dashboard.search.brave.com/api-reference/web/search/get

interface BraveResponse {
  web?: {
    results?: Array<{
      title?: string;
      url?: string;
      description?: string;
      page_age?: string;
      extra_snippets?: string[];
    }>;
  };
}

const searchBrave: Searcher = async (apiKey, query, timeRange, signal) => {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(MAX_RESULTS));
  url.searchParams.set('result_filter', 'web');
  url.searchParams.set('extra_snippets', 'true');
  url.searchParams.set('text_decorations', 'false');
  if (timeRange) url.searchParams.set('freshness', BRAVE_FRESHNESS[timeRange]);

  const body = (await requestJson(
    url,
    { headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey } },
    signal
  )) as BraveResponse | undefined;

  const results = toResults(body?.web?.results, (r) => ({
    title: r.title,
    url: r.url,
    content: [r.description, ...(r.extra_snippets ?? [])],
    publishedDate: r.page_age,
  }));
  return { results };
};

// ─── Exa ─────────────────────────────────────────────────────────────────────
// https://exa.ai/docs/reference/search

interface ExaResponse {
  results?: Array<{
    title?: string | null;
    url?: string;
    publishedDate?: string;
    highlights?: string[];
    text?: string;
  }>;
  /** Written for the model. `warnings` are for the developer, so they do not go to the model. */
  notices?: Array<{ message?: string }>;
}

const searchExa: Searcher = async (apiKey, query, timeRange, signal, objective) => {
  const goal = objective?.trim().slice(0, EXA_OBJECTIVE_CHARS);
  const body = (await requestJson(
    'https://api.exa.ai/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({
        query,
        ...(goal && { objective: goal }),
        type: 'auto',
        numResults: EXA_RESULTS,
        contents: { highlights: true },
        ...(timeRange && { startPublishedDate: startOf(timeRange) }),
      }),
    },
    signal
  )) as ExaResponse | undefined;

  const results = toResults(
    body?.results,
    (r) => ({
      title: r.title,
      url: r.url,
      content: r.highlights?.length ? r.highlights : [r.text],
      publishedDate: r.publishedDate,
    }),
    EXA_TOTAL_CHARS
  );
  const notices = (Array.isArray(body?.notices) ? body.notices : [])
    .map((n) => n?.message)
    .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    .slice(0, MAX_NOTICES)
    .map((m) => m.slice(0, MAX_ERROR_CHARS));
  return {
    results: shareContent(results, EXA_TOTAL_CHARS),
    ...(notices.length > 0 && { notices }),
  };
};

// ─── Tavily ──────────────────────────────────────────────────────────────────
// https://docs.tavily.com/documentation/api-reference/endpoint/search

interface TavilyResponse {
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
    published_date?: string | null;
  }>;
}

const searchTavily: Searcher = async (apiKey, query, timeRange, signal) => {
  const body = (await requestJson(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        max_results: MAX_RESULTS,
        search_depth: 'basic',
        ...(timeRange && { time_range: timeRange }),
      }),
    },
    signal
  )) as TavilyResponse | undefined;

  const results = toResults(body?.results, (r) => ({
    title: r.title,
    url: r.url,
    content: [r.content],
    publishedDate: r.published_date ?? undefined,
  }));
  return { results };
};

const SEARCHERS: Record<WebSearchProvider, Searcher> = {
  brave: searchBrave,
  exa: searchExa,
  tavily: searchTavily,
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

interface RawResult {
  title?: string | null;
  url?: string;
  content: Array<string | undefined>;
  publishedDate?: string;
}

/** Map provider results to the shared shape. Drops results that have no URL. */
function toResults<T>(
  items: T[] | undefined,
  map: (item: T) => RawResult,
  maxChars = MAX_CONTENT_CHARS
): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  for (const item of items ?? []) {
    const { title, url, content, publishedDate } = map(item);
    if (typeof url !== 'string' || !url) continue;
    const text = content
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .join('\n');
    results.push({
      title: title?.trim() || url,
      url,
      content: text.slice(0, maxChars),
      ...(publishedDate && { publishedDate }),
    });
  }
  return results;
}

/**
 * Cut the content of the results to `total` characters together. A short excerpt stays whole,
 * and the long ones share what is left, so no result loses all its text.
 */
function shareContent(results: WebSearchResult[], total: number): WebSearchResult[] {
  const limits = new Map<WebSearchResult, number>();
  let left = total;
  const shortestFirst = results.toSorted((a, b) => a.content.length - b.content.length);
  shortestFirst.forEach((result, i) => {
    const limit = Math.min(result.content.length, Math.floor(left / (results.length - i)));
    limits.set(result, limit);
    left -= limit;
  });
  return results.map((r) => ({ ...r, content: r.content.slice(0, limits.get(r)) }));
}

async function requestJson(
  url: string | URL,
  init: RequestInit,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetch(url, { ...init, signal });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    throw new SearchError(
      response.status,
      errorCode(body),
      errorDetail(body),
      retryAfterSeconds(response.headers)
    );
  }
  // A 200 that is not JSON is a failure, so that the next provider gets the query
  if (body === undefined) throw new SearchError(response.status, undefined, 'not valid JSON');
  return body;
}

/** An answer with an error status from a search provider */
export class SearchError extends Error {
  readonly status: number;
  /** Brave `error.code` or Exa `tag`, for example `QUOTA_LIMITED` */
  readonly code: string | undefined;
  readonly retryAfter: number | undefined;

  constructor(status: number, code?: string, detail?: string, retryAfter?: number) {
    super(`HTTP ${status}${detail ? ` (${detail})` : ''}`);
    this.name = 'SearchError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Brave `{ error: { code } }` or Exa `{ tag }` */
function errorCode(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const { error, tag } = body as Record<string, unknown>;
  if (error && typeof error === 'object') {
    const { code } = error as Record<string, unknown>;
    if (typeof code === 'string') return code;
  }
  return typeof tag === 'string' ? tag : undefined;
}

/** `Retry-After` in seconds. Exa and Tavily can send it; Brave does not. */
function retryAfterSeconds(headers: Headers): number | undefined {
  const value = Number(headers.get('retry-after'));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
}

/** The error text from a Brave, Exa, or Tavily error body */
function errorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const { error, tag, detail } = body as Record<string, unknown>;
  let text: string | undefined;
  if (error && typeof error === 'object') {
    // Brave: { error: { code, detail } }
    const { code, detail: braveDetail } = error as Record<string, unknown>;
    text = [code, braveDetail].filter((s) => typeof s === 'string').join(': ');
  } else if (typeof error === 'string') {
    // Exa: { error, tag }
    text = typeof tag === 'string' ? `${tag}: ${error}` : error;
  } else if (detail && typeof detail === 'object' && 'error' in detail) {
    // Tavily: { detail: { error } }
    const tavilyError = (detail as { error?: unknown }).error;
    if (typeof tavilyError === 'string') text = tavilyError;
  } else if (typeof detail === 'string') {
    text = detail;
  }
  return text ? text.slice(0, MAX_ERROR_CHARS) : undefined;
}

/** The failure text for the model and the tool row: "Exa: No credits are left. ..." */
function failureFields(issues: WebSearchIssue[]): { failures: string[]; issues: WebSearchIssue[] } {
  return {
    failures: issues.map((i) => `${WEB_SEARCH_PROVIDER_LABELS[i.provider]}: ${i.message}`),
    issues,
  };
}

/** "1 Jan": the free credits and monthly quotas of all three providers reset on the 1st (UTC) */
export function nextMonthlyReset(now = new Date()): string {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return reset.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const KEY_MESSAGE = 'The API key is not valid. Check it in Preferences > Web Search.';

/**
 * The kind and the message of a failure. The codes come from the providers' docs:
 * - Brave: https://api-dashboard.search.brave.com/documentation/guides/rate-limiting
 * - Exa: https://exa.ai/docs/admin/error-codes.md
 * - Tavily: https://docs.tavily.com/documentation/rate-limits (429). The docs read on
 *   2026-12-01 do not list 432 and 433; Tavily sends them when the plan credits or the
 *   pay-as-you-go limit run out.
 */
export function toIssue(provider: WebSearchProvider, error: unknown): WebSearchIssue {
  const issue = (kind: WebSearchIssue['kind'], message: string): WebSearchIssue => ({
    provider,
    kind,
    message,
  });
  // AbortSignal.timeout() rejects with a DOMException, which is not always an Error
  if ((error as { name?: unknown } | null)?.name === 'TimeoutError') {
    return issue('timeout', `No answer in ${REQUEST_TIMEOUT_MS / 1000} s.`);
  }
  if (!(error instanceof SearchError)) {
    return issue('unavailable', 'Could not connect. Check the network connection.');
  }

  const { status, code, retryAfter } = error;
  if (status === 429 && code === 'QUOTA_LIMITED') {
    return issue('quota', `The monthly quota is used up. It resets on ${nextMonthlyReset()}.`);
  }
  if (status === 429) {
    const wait = retryAfter ? `in ${retryAfter} s` : 'in a moment';
    return issue('rate-limited', `Too many requests at a time. Try again ${wait}.`);
  }
  if (status === 401 || status === 403) return issue('auth', KEY_MESSAGE);
  if (status === 402 || status === 432 || status === 433) {
    switch (code) {
      case 'CREDIT_EXHAUSTED':
        return issue(
          'quota',
          `The credit is used up. The free credit renews on ${nextMonthlyReset()}. To search before then, add credit in the ${WEB_SEARCH_PROVIDER_LABELS[provider]} dashboard.`
        );
      case 'USAGE_LIMIT_EXCEEDED':
        return issue(
          'quota',
          `The monthly usage limit that you set is reached. It resets on ${nextMonthlyReset()}.`
        );
      case 'API_KEY_BUDGET_EXCEEDED':
        return issue('quota', 'The spending limit of this API key is reached.');
      case 'TEAM_BUDGET_EXCEEDED':
        return issue('quota', 'The spending limit of the team is reached.');
    }
    if (status === 433) return issue('quota', 'The pay-as-you-go limit is reached.');
    return issue('quota', `No credits are left. The free credits renew on ${nextMonthlyReset()}.`);
  }
  if (status >= 500) {
    return issue('unavailable', `The service is not available (HTTP ${status}). Try again later.`);
  }
  return issue('other', `${error.message}.`);
}

function startOf(timeRange: TimeRange): string {
  return new Date(Date.now() - TIME_RANGE_DAYS[timeRange] * 86_400_000).toISOString();
}
