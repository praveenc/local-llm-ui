import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SavedPrompt } from '../../db';
import { seedRows, withInMemoryStorage } from '../../test/storageHarness';
import { useSavedPrompts } from '../useSavedPrompts';

const harness = withInMemoryStorage();

const prompt = (id: string, category: string, day: number): SavedPrompt => ({
  id,
  name: `Prompt ${id}`,
  content: `Content ${id}`,
  category,
  createdAt: new Date(Date.UTC(2025, 0, day)),
  updatedAt: new Date(Date.UTC(2025, 0, day)),
});

describe('useSavedPrompts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is loading before the first read and not after it', async () => {
    await seedRows({ prompts: [prompt('a', 'Writing', 1)] });
    const { result } = renderHook(() => useSavedPrompts());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.prompts).toEqual([]);
    expect(result.current.categories).toEqual([]);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.prompts.map((p) => p.id)).toEqual(['a']);
  });

  it('returns the prompts newest first and the sorted unique categories', async () => {
    await seedRows({
      prompts: [prompt('a', 'Writing', 1), prompt('b', 'Coding', 2), prompt('c', 'Writing', 3)],
    });
    const { result } = renderHook(() => useSavedPrompts());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.prompts.map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(result.current.categories).toEqual(['Coding', 'Writing']);
  });

  it('reads the prompts once, not once more for the categories', async () => {
    await seedRows({ prompts: [prompt('a', 'Writing', 1), prompt('b', 'Coding', 2)] });
    const handle = vi.spyOn(harness.storage, 'handle');
    const { result } = renderHook(() => useSavedPrompts());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.categories).toEqual(['Coding', 'Writing']);
    // The old code read the whole table a second time for the categories
    expect(handle.mock.calls.map(([op]) => op)).toEqual(['prompts.list']);
  });

  it('updates the prompts and the categories together after a write', async () => {
    await seedRows({ prompts: [prompt('a', 'Writing', 1)] });
    const { result } = renderHook(() => useSavedPrompts());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await seedRows({ prompts: [prompt('b', 'Analysis', 2)] });
    });
    await waitFor(() => expect(result.current.prompts).toHaveLength(2));
    // The same result gives both, so they never differ for one render
    expect(result.current.categories).toEqual(['Analysis', 'Writing']);
  });

  it('keeps the same categories array while the prompts do not change', async () => {
    await seedRows({ prompts: [prompt('a', 'Writing', 1)] });
    const { result, rerender } = renderHook(() => useSavedPrompts());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const first = result.current.categories;
    rerender();
    expect(result.current.categories).toBe(first);
  });
});
