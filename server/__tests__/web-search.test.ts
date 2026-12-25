// @vitest-environment node
import { asSchema } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SearchError,
  createWebSearchTool,
  getWebSearchProviders,
  nextMonthlyReset,
  searchWeb,
  toIssue,
} from '../web-search';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const BRAVE_OK = {
  web: {
    results: [
      {
        title: 'Brave result',
        url: 'https://example.com/a',
        description: 'Snippet',
        extra_snippets: ['More'],
        page_age: '2026-11-01T00:00:00',
      },
      { title: 'No URL' },
    ],
  },
};

const EXA_OK = {
  results: [
    {
      title: null,
      url: 'https://example.com/b',
      publishedDate: '2026-10-01T00:00:00.000Z',
      highlights: ['Highlight one', 'Highlight two'],
    },
  ],
};

const TAVILY_OK = {
  results: [{ title: 'Tavily result', url: 'https://example.com/c', content: 'Content' }],
};

describe('getWebSearchProviders', () => {
  it('follows the order header and skips providers with no key', () => {
    expect(
      getWebSearchProviders({
        'x-web-search-order': 'exa, brave,tavily,unknown,exa',
        'x-exa-api-key': 'e',
        'x-tavily-api-key': ' t ',
      })
    ).toEqual([
      { provider: 'exa', apiKey: 'e' },
      { provider: 'tavily', apiKey: 't' },
    ]);
  });

  it('uses the default order without an order header', () => {
    expect(
      getWebSearchProviders({ 'x-tavily-api-key': 't', 'x-brave-api-key': 'b' }).map(
        (p) => p.provider
      )
    ).toEqual(['brave', 'tavily']);
  });
});

describe('searchWeb', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The messages give the next reset date
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads Retry-After from the response', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('{}', { status: 429, headers: { 'Retry-After': '12' } })
    );
    const output = await searchWeb([{ provider: 'tavily', apiKey: 't' }], 'test');
    expect(output.failures).toEqual(['Tavily: Too many requests at a time. Try again in 12 s.']);
  });

  it('logs the kind and the status, not the provider text', async () => {
    fetchMock.mockResolvedValueOnce(
      json(401, { error: 'Key sk-secret is bad', tag: 'INVALID_API_KEY' })
    );
    await searchWeb([{ provider: 'exa', apiKey: 'sk-secret' }], 'test');
    expect(console.warn).toHaveBeenCalledWith('[web search] Exa: auth (HTTP 401)');
  });

  it('calls Brave with the subscription token and maps the results', async () => {
    fetchMock.mockResolvedValueOnce(json(200, BRAVE_OK));

    const output = await searchWeb([{ provider: 'brave', apiKey: 'b-key' }], 'test', 'week');

    const [url, init] = fetchMock.mock.calls[0];
    const requestUrl = new URL(String(url));
    expect(requestUrl.origin + requestUrl.pathname).toBe(
      'https://api.search.brave.com/res/v1/web/search'
    );
    expect(requestUrl.searchParams.get('q')).toBe('test');
    expect(requestUrl.searchParams.get('freshness')).toBe('pw');
    expect((init?.headers as Record<string, string>)['X-Subscription-Token']).toBe('b-key');
    expect(output).toEqual({
      query: 'test',
      provider: 'brave',
      results: [
        {
          title: 'Brave result',
          url: 'https://example.com/a',
          content: 'Snippet\nMore',
          publishedDate: '2026-11-01T00:00:00',
        },
      ],
    });
  });

  it('calls Exa with highlights and maps the results', async () => {
    fetchMock.mockResolvedValueOnce(json(200, EXA_OK));

    const output = await searchWeb([{ provider: 'exa', apiKey: 'e-key' }], 'test');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.exa.ai/search');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('e-key');
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      query: 'test',
      type: 'auto',
      numResults: 8,
      contents: { highlights: true },
    });
    expect(output.results).toEqual([
      {
        title: 'https://example.com/b',
        url: 'https://example.com/b',
        content: 'Highlight one\nHighlight two',
        publishedDate: '2026-10-01T00:00:00.000Z',
      },
    ]);
  });

  it('sends the objective to Exa, and not to the fallback provider', async () => {
    fetchMock.mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(200, TAVILY_OK));
    const { execute } = createWebSearchTool([
      { provider: 'exa', apiKey: 'e' },
      { provider: 'tavily', apiKey: 't' },
    ]);
    await execute?.(
      { query: 'test', objective: ` ${'x'.repeat(5000)}` },
      { toolCallId: 'c1', messages: [], context: {} }
    );
    const [exa, tavily] = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(exa.objective).toBe('x'.repeat(4096));
    expect(tavily).not.toHaveProperty('objective');
  });

  it('limits the Exa text of all results together, and keeps short excerpts whole', async () => {
    const result = (id: string, length: number) => ({
      url: `https://example.com/${id}`,
      highlights: [id.repeat(length)],
    });
    fetchMock.mockResolvedValueOnce(
      json(200, { results: [result('a', 20_000), result('b', 1000), result('c', 9000)] })
    );
    const output = await searchWeb([{ provider: 'exa', apiKey: 'e' }], 'test');
    expect(output.results.map((r) => [r.url.at(-1), r.content.length])).toEqual([
      ['a', 5500],
      ['b', 1000],
      ['c', 5500],
    ]);
  });

  it('gives the notices of Exa to the model, and not the warnings', async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, {
        ...EXA_OK,
        notices: [{ code: 'RESTRICTIONS_RELAXED', message: 'The quotes were removed.' }, {}],
        warnings: [{ code: 'IGNORED_FIELD', message: 'For the developer' }],
      })
    );
    const output = await searchWeb([{ provider: 'exa', apiKey: 'e' }], 'test');
    expect(output.notices).toEqual(['The quotes were removed.']);
    expect(JSON.stringify(output)).not.toContain('For the developer');
  });

  it('uses the Exa text when the highlights are empty', async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, { results: [{ url: 'https://example.com/d', highlights: [], text: 'Page text' }] })
    );
    const output = await searchWeb([{ provider: 'exa', apiKey: 'e-key' }], 'test');
    expect(output.results[0].content).toBe('Page text');
  });

  it('tries the next provider when one answers 200 with a body that is not JSON', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('<html>maintenance</html>', { status: 200 }))
      .mockResolvedValueOnce(json(200, TAVILY_OK));
    const output = await searchWeb(
      [
        { provider: 'brave', apiKey: 'b' },
        { provider: 'tavily', apiKey: 't' },
      ],
      'test'
    );
    expect(output.provider).toBe('tavily');
    expect(output.issues?.map((i) => [i.provider, i.kind])).toEqual([['brave', 'other']]);
  });

  it('calls Tavily with a bearer token', async () => {
    fetchMock.mockResolvedValueOnce(json(200, TAVILY_OK));

    const output = await searchWeb([{ provider: 'tavily', apiKey: 't-key' }], 'test', 'day');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.tavily.com/search');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer t-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({ time_range: 'day', max_results: 5 });
    expect(output.provider).toBe('tavily');
    expect(output.results[0].content).toBe('Content');
  });

  it('falls back to the next provider when one fails', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json(429, { error: { code: 'RATE_LIMITED', detail: 'Too many requests' } })
      )
      .mockResolvedValueOnce(json(402, { error: 'No more credits', tag: 'NO_MORE_CREDITS' }))
      .mockResolvedValueOnce(json(200, TAVILY_OK));

    const output = await searchWeb(
      [
        { provider: 'brave', apiKey: 'b' },
        { provider: 'exa', apiKey: 'e' },
        { provider: 'tavily', apiKey: 't' },
      ],
      'test'
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(output.provider).toBe('tavily');
    expect(output.issues?.map((i) => [i.provider, i.kind])).toEqual([
      ['brave', 'rate-limited'],
      ['exa', 'quota'],
    ]);
    expect(output.failures).toEqual([
      'Brave Search: Too many requests at a time. Try again in a moment.',
      'Exa: No credits are left. The free credits renew on 1 Jan.',
    ]);
  });

  it('returns the errors when all providers fail', async () => {
    fetchMock
      .mockResolvedValueOnce(json(432, { detail: { error: 'Plan limit exceeded' } }))
      .mockRejectedValueOnce(new TypeError('fetch failed'));

    const output = await searchWeb(
      [
        { provider: 'tavily', apiKey: 't' },
        { provider: 'brave', apiKey: 'b' },
      ],
      'test'
    );

    expect(output.provider).toBeUndefined();
    expect(output.results).toEqual([]);
    expect(output.error).toBe(
      'Web search failed. Tavily: No credits are left. The free credits renew on 1 Jan. ' +
        'Brave Search: Could not connect. Check the network connection.'
    );
    expect(output.issues?.map((i) => i.kind)).toEqual(['quota', 'unavailable']);
  });

  it('does not try the next provider when the request is cancelled', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(async () => {
      controller.abort();
      throw new DOMException('Aborted', 'AbortError');
    });

    await expect(
      searchWeb(
        [
          { provider: 'brave', apiKey: 'b' },
          { provider: 'exa', apiKey: 'e' },
        ],
        'test',
        undefined,
        controller.signal
      )
    ).rejects.toThrow('Aborted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('createWebSearchTool', () => {
  const now = new Date(2026, 11, 24, 12);
  const exa = { provider: 'exa', apiKey: 'e' } as const;
  const brave = { provider: 'brave', apiKey: 'b' } as const;

  it('tells the model the date with each provider', () => {
    expect(createWebSearchTool([brave], now).description).toContain('Today is 24 December 2026.');
    expect(createWebSearchTool([exa], now).description).toContain('Today is 24 December 2026.');
  });

  it('asks for an objective only when Exa is the primary provider', async () => {
    const schema = (tool: ReturnType<typeof createWebSearchTool>) =>
      asSchema(tool.inputSchema).jsonSchema;
    expect(await schema(createWebSearchTool([exa, brave], now))).toMatchObject({
      required: ['query', 'objective'],
    });
    const other = await schema(createWebSearchTool([brave, exa], now));
    expect(other).toMatchObject({ required: ['query'] });
    expect(other.properties).not.toHaveProperty('objective');
  });

  it('accepts a call with no objective from a small model', async () => {
    const { validate } = asSchema(createWebSearchTool([exa], now).inputSchema);
    expect(await validate?.({ query: 'test' })).toMatchObject({ success: true });
    expect(await validate?.({ query: 'test', objective: null })).toMatchObject({ success: true });
  });
});

describe('toIssue', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const err = (status: number, code?: string, retryAfter?: number) =>
    new SearchError(status, code, 'detail', retryAfter);

  it.each([
    ['brave', err(429, 'RATE_LIMITED'), 'rate-limited', 'Try again in a moment.'],
    ['exa', err(429, 'RATE_LIMIT_EXCEEDED', 30), 'rate-limited', 'Try again in 30 s.'],
    ['tavily', err(429, undefined, 60), 'rate-limited', 'Try again in 60 s.'],
    ['brave', err(429, 'QUOTA_LIMITED'), 'quota', 'monthly quota is used up. It resets on 1 Jan.'],
    ['brave', err(402, 'CREDIT_EXHAUSTED'), 'quota', 'add credit in the Brave Search dashboard'],
    ['exa', err(402, 'CREDIT_EXHAUSTED'), 'quota', 'add credit in the Exa dashboard'],
    ['brave', err(402, 'USAGE_LIMIT_EXCEEDED'), 'quota', 'limit that you set is reached'],
    ['exa', err(402, 'NO_MORE_CREDITS'), 'quota', 'free credits renew on 1 Jan.'],
    ['exa', err(402, 'API_KEY_BUDGET_EXCEEDED'), 'quota', 'spending limit of this API key'],
    ['exa', err(402, 'TEAM_BUDGET_EXCEEDED'), 'quota', 'spending limit of the team'],
    ['tavily', err(432), 'quota', 'No credits are left.'],
    ['tavily', err(433), 'quota', 'pay-as-you-go limit'],
    ['exa', err(401, 'INVALID_API_KEY'), 'auth', 'Preferences > Web Search'],
    ['brave', err(403), 'auth', 'API key is not valid'],
    ['exa', err(503, 'SERVICE_OVERLOADED'), 'unavailable', 'not available (HTTP 503)'],
    ['brave', err(400), 'other', 'HTTP 400 (detail).'],
  ] as const)('%s %o is %s', (provider, error, kind, text) => {
    const issue = toIssue(provider, error);
    expect(issue).toMatchObject({ provider, kind });
    expect(issue.message).toContain(text);
  });

  it('reads a timeout and a network error', () => {
    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    expect(toIssue('exa', timeout)).toMatchObject({
      kind: 'timeout',
      message: 'No answer in 15 s.',
    });
    expect(toIssue('exa', new TypeError('fetch failed')).kind).toBe('unavailable');
  });

  it('gives the first day of the next month in UTC', () => {
    expect(nextMonthlyReset(new Date('2026-12-31T23:30:00Z'))).toBe('1 Jan');
    expect(nextMonthlyReset(new Date('2027-02-28T12:00:00Z'))).toBe('1 Mar');
    expect(nextMonthlyReset(new Date('2027-03-01T00:00:00Z'))).toBe('1 Apr');
  });
});
