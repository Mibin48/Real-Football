// @ts-check
import { describe, it, expect } from 'vitest';
import {
  createRng,
  nextFloat,
  nextRange,
  nextInt,
  nextGaussian,
} from '../src/sim/rng.js';

describe('rng (Mulberry32)', () => {
  it('produces identical first 1000 floats for the same seed', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    for (let i = 0; i < 1000; i++) {
      const fa = nextFloat(a);
      const fb = nextFloat(b);
      expect(fa).toBe(fb);
      expect(fa).toBeGreaterThanOrEqual(0);
      expect(fa).toBeLessThan(1);
    }
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng(12345);
    const b = createRng(54321);
    let diffs = 0;
    for (let i = 0; i < 50; i++) {
      if (nextFloat(a) !== nextFloat(b)) {
        diffs++;
      }
    }
    expect(diffs).toBeGreaterThan(40);
  });

  it('respects nextRange and nextInt bounds', () => {
    const rng = createRng(999);
    for (let i = 0; i < 2000; i++) {
      const r = nextRange(rng, -3.5, 7.25);
      expect(r).toBeGreaterThanOrEqual(-3.5);
      expect(r).toBeLessThan(7.25);

      const n = nextInt(rng, 2, 9);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThan(9);
    }
  });

  it('produces standard normal Gaussian samples (mean ~0, sd ~1 over 100k)', () => {
    const rng = createRng(42);
    const count = 100_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < count; i++) {
      const g = nextGaussian(rng);
      sum += g;
      sumSq += g * g;
    }
    const mean = sum / count;
    const variance = sumSq / count - mean * mean;
    const sd = Math.sqrt(variance);
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(Math.abs(sd - 1)).toBeLessThan(0.02);
  });

  it('preserves exact continuation across JSON.stringify / JSON.parse mid-sequence', () => {
    const rng = createRng(777);
    for (let i = 0; i < 25; i++) {
      nextFloat(rng);
    }
    // Draw one Gaussian so hasSpare === true
    const g1 = nextGaussian(rng);
    expect(rng.hasSpare).toBe(true);

    const restored = JSON.parse(JSON.stringify(rng));

    // Next Gaussian (consumes spare) and subsequent floats/Gaussians must match exactly
    expect(nextGaussian(restored)).toBe(nextGaussian(rng));
    expect(g1).toBeTypeOf('number');

    for (let i = 0; i < 100; i++) {
      expect(nextFloat(restored)).toBe(nextFloat(rng));
      expect(nextGaussian(restored)).toBe(nextGaussian(rng));
    }
  });
});
