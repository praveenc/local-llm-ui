import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notifyWebSearch } from '../webSearchNotices';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), warning: vi.fn() } }));

const MINUTE = 60_000;
// The service keeps its cooldown for the whole file: each test starts one day later
let now = 0;

const quota = {
  provider: 'brave',
  kind: 'quota',
  message: 'The monthly quota is used up. It resets on 1 Jan.',
};
const rateLimited = {
  provider: 'exa',
  kind: 'rate-limited',
  message: 'Too many requests at a time. Try again in a moment.',
};
const timeout = { provider: 'brave', kind: 'timeout', message: 'No answer in 15 s.' };

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
  now += 24 * 60 * MINUTE;
});

describe('notifyWebSearch', () => {
  it('shows an error with each reason when all providers fail', () => {
    notifyWebSearch({ results: [], issues: [quota, timeout] }, now);
    expect(toast.error).toHaveBeenCalledWith('Web search failed', {
      id: 'web-search',
      description:
        'Brave Search: The monthly quota is used up. It resets on 1 Jan. ' +
        'Brave Search: No answer in 15 s.',
    });
  });

  it('warns when a fallback hides a quota or rate-limit problem', () => {
    notifyWebSearch({ provider: 'tavily', results: [], issues: [quota, rateLimited] }, now);
    expect(toast.warning).toHaveBeenCalledWith('Web search used Tavily', {
      id: 'web-search',
      description: expect.stringContaining('Exa: Too many requests'),
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows no toast when a fallback covers a timeout', () => {
    notifyWebSearch({ provider: 'exa', results: [], issues: [timeout] }, now);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows the same problem once in 10 minutes', () => {
    const output = { provider: 'tavily', results: [], issues: [quota] };
    notifyWebSearch(output, now);
    notifyWebSearch(output, now + 9 * MINUTE);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    notifyWebSearch(output, now + 10 * MINUTE);
    expect(toast.warning).toHaveBeenCalledTimes(2);
  });

  it('ignores output with no issues, and issues that are not valid', () => {
    notifyWebSearch({ provider: 'brave', results: [] }, now);
    notifyWebSearch(
      { results: [], issues: [{ provider: 'bing', kind: 'quota', message: 'x' }] },
      now
    );
    notifyWebSearch(null, now);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
