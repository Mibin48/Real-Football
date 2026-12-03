// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createRng, nextRange } from '../src/sim/rng.js';
import {
  computeLocoWeights,
  computeStrafeWeights,
  clipPhase,
  interpolatePhase,
  smoothWeights,
} from '../src/anim/blendMath.js';

const tuning = loadTuning();

describe('blendMath', () => {
  it('computeLocoWeights sums to 1, has <= 2 non-zeros, is continuous, and hits pure breakpoints', () => {
    const rng = createRng(42);
    const out = { idle: 0, walk: 0, jog: 0, sprint: 0 };
    const sprintMax = 8.4;

    for (let i = 0; i < 10_000; i++) {
      const spd = nextRange(rng, 0, 10);
      computeLocoWeights(spd, sprintMax, tuning.player, out);
      const sum = out.idle + out.walk + out.jog + out.sprint;
      expect(sum).toBeCloseTo(1.0, 6);
      const nonZero = [out.idle, out.walk, out.jog, out.sprint].filter((w) => w > 1e-9).length;
      expect(nonZero).toBeLessThanOrEqual(2);
    }

    // Continuity
    let prev = computeLocoWeights(0, sprintMax, tuning.player, { idle: 0, walk: 0, jog: 0, sprint: 0 });
    for (let s = 0.01; s <= 9.0; s += 0.01) {
      const cur = computeLocoWeights(s, sprintMax, tuning.player, { idle: 0, walk: 0, jog: 0, sprint: 0 });
      expect(Math.abs(cur.idle - prev.idle)).toBeLessThan(0.01);
      expect(Math.abs(cur.walk - prev.walk)).toBeLessThan(0.01);
      expect(Math.abs(cur.jog - prev.jog)).toBeLessThan(0.01);
      expect(Math.abs(cur.sprint - prev.sprint)).toBeLessThan(0.01);
      prev = cur;
    }

    // Pure breakpoints
    expect(computeLocoWeights(0, sprintMax, tuning.player)).toEqual({ idle: 1, walk: 0, jog: 0, sprint: 0 });
    expect(computeLocoWeights(tuning.player.walkSpeed, sprintMax, tuning.player)).toEqual({ idle: 0, walk: 1, jog: 0, sprint: 0 });
    expect(computeLocoWeights(tuning.player.jogSpeed, sprintMax, tuning.player)).toEqual({ idle: 0, walk: 0, jog: 1, sprint: 0 });
    expect(computeLocoWeights(sprintMax + 1, sprintMax, tuning.player)).toEqual({ idle: 0, walk: 0, jog: 0, sprint: 1 });
  });

  it('computeStrafeWeights sums to 1 and hits pure clips at 0/90/180/270 deg', () => {
    expect(computeStrafeWeights(0)).toEqual({ forward: 1, right: 0, back: 0, left: 0 });
    const l = computeStrafeWeights(Math.PI / 2);
    expect(l.left).toBeCloseTo(1, 6);
    const b = computeStrafeWeights(Math.PI);
    expect(b.back).toBeCloseTo(1, 6);
    const r = computeStrafeWeights((Math.PI * 3) / 2);
    expect(r.right).toBeCloseTo(1, 6);

    const mid = computeStrafeWeights(Math.PI / 4);
    expect(mid.forward + mid.right + mid.back + mid.left).toBeCloseTo(1, 6);
  });

  it('clipPhase, interpolatePhase, and smoothWeights behave wrap-safely and frame-rate independently', () => {
    expect(clipPhase(0, 0.25)).toBeCloseTo(0.25, 6);
    expect(clipPhase(0.9, 0.25)).toBeCloseTo(0.15, 6);
    expect(interpolatePhase(0.95, 0.05, 0.5)).toBeCloseTo(0.0, 6);

    const runSmooth = (/** @type {number} */ fps) => {
      const cur = { idle: 1, walk: 0, jog: 0, sprint: 0 };
      const target = { idle: 0, walk: 0, jog: 1, sprint: 0 };
      const dt = 1 / fps;
      for (let i = 0; i < fps; i++) {
        smoothWeights(cur, target, dt, 0.2, cur);
      }
      return cur;
    };
    const w60 = runSmooth(60);
    const w144 = runSmooth(144);
    expect(w60.idle + w60.walk + w60.jog + w60.sprint).toBeCloseTo(1, 6);
    expect(Math.abs(w60.jog - w144.jog)).toBeLessThan(0.01);
  });
});
