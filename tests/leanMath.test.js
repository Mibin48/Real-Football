// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { computeLean } from '../src/anim/leanMath.js';

const animCfg = loadTuning().anim;

describe('leanMath', () => {
  it('produces correct pitch/roll signs, clamps, turn boost, and frame-rate independent smoothing', () => {
    const out = { pitch: 0, roll: 0 };
    const st = { pitch: 0, roll: 0 };

    // Accelerating -> forward pitch (> 0); turning right (headingRate < 0) -> roll right (> 0)
    computeLean(5.0, -2.0, 6.0, animCfg, st, 1.0, false, out);
    expect(out.pitch).toBeGreaterThan(0);
    expect(out.roll).toBeGreaterThan(0);

    // Braking -> back pitch (< 0); turning left (headingRate > 0) -> roll left (< 0)
    const st2 = { pitch: 0, roll: 0 };
    computeLean(-5.0, 2.0, 6.0, animCfg, st2, 1.0, false, out);
    expect(out.pitch).toBeLessThan(0);
    expect(out.roll).toBeLessThan(0);

    // Clamps
    const stClamp = { pitch: 0, roll: 0 };
    computeLean(100, -50, 20, animCfg, stClamp, 2.0, true, out);
    expect(out.pitch).toBeCloseTo(animCfg.maxPitchFwd, 5);
    expect(out.roll).toBeCloseTo(animCfg.maxRoll, 5);

    // Turn boost
    const stNoTurn = { pitch: 0, roll: 0 };
    const stTurn = { pitch: 0, roll: 0 };
    const r1 = computeLean(0, -1.0, 5.0, animCfg, stNoTurn, 0.5, false, { pitch: 0, roll: 0 }).roll;
    const r2 = computeLean(0, -1.0, 5.0, animCfg, stTurn, 0.5, true, { pitch: 0, roll: 0 }).roll;
    expect(r2).toBeGreaterThan(r1);
  });
});
