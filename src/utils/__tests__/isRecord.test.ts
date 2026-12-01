import { describe, expect, it } from 'vitest';

import { isRecord } from '../isRecord';

describe('isRecord', () => {
  it('is true for an object', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
  });

  it('is false for null, an array, and a value that is not an object', () => {
    for (const value of [null, undefined, [], [1], 'x', 0, true]) {
      expect(isRecord(value)).toBe(false);
    }
  });
});
