// @ts-check
import { describe, it, expect } from 'vitest';
import { formatClock, formatHalf } from '../src/ui/formatClock.js';

describe('formatClock', () => {
  it('formats standard and stoppage match clock strings accurately', () => {
    expect(formatClock(0, 1, 0)).toBe('00:00');
    expect(formatClock(2699, 1, 0)).toBe('44:59');
    expect(formatClock(2700, 1, 2)).toBe('45:00 +2');
    expect(formatClock(2765, 1, 2)).toBe('45:00 +2');
    expect(formatClock(5399, 2, 0)).toBe('89:59');
    expect(formatClock(5400, 2, 3)).toBe('90:00 +3');
    expect(formatHalf(1)).toBe('1ST');
    expect(formatHalf(2)).toBe('2ND');
  });
});
