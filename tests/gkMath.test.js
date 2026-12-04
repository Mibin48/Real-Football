// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import {
  computeGkPosition,
  computeReactionDelay,
  computeCatchProb,
  diveCoverageAt,
  computeParryVel,
  segmentToSegmentDistSq,
} from '../src/sim/gkMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('gkMath', () => {
  it('computes bisector position, near-post bias > 45 deg, and offset endpoints', () => {
    const posCfg = tuning.goalkeeper.position;
    const npAng = tuning.goalkeeperRad.nearPostAngle;
    const goalX = pitch.halfLength;
    const out = { x: 0, z: 0, offset: 0 };

    // Central ball at 30 m -> offset = 0.9, z = 0
    computeGkPosition(goalX - 30, 0, goalX, -1, pitch.goalWidth, pitch.penaltyAreaWidth * 0.5, posCfg, npAng, out);
    expect(out.offset).toBeCloseTo(0.9, 2);
    expect(out.z).toBeCloseTo(0, 3);

    // Ball very close (0.5 m) -> offset clamped to 4.5
    computeGkPosition(goalX - 0.5, 0, goalX, -1, pitch.goalWidth, pitch.penaltyAreaWidth * 0.5, posCfg, npAng, out);
    expect(out.offset).toBeCloseTo(4.5, 2);

    // Wide ball (> 45 deg) -> near-post bias pulls z toward +z
    computeGkPosition(goalX - 10, 20, goalX, -1, pitch.goalWidth, pitch.penaltyAreaWidth * 0.5, posCfg, npAng, out);
    expect(out.z).toBeGreaterThan(0);
  });

  it('computes reaction delay, catch prob, dive coverage at 0.5 s, outward parry, and 3D segment distance', () => {
    const react = tuning.goalkeeper.react;
    expect(computeReactionDelay(1.0, 0, react)).toBeCloseTo(0.22, 4);
    expect(computeReactionDelay(0.75, 0, react)).toBeCloseTo(0.275, 4);
    expect(computeReactionDelay(0.0, 0, react)).toBeCloseTo(0.44, 4);
    expect(computeReactionDelay(0.75, 1.0, react)).toBeCloseTo(0.4125, 4);
    expect(computeReactionDelay(1.0, 0, react, 32)).toBeLessThan(computeReactionDelay(1.0, 0, react, 14));

    const cov = diveCoverageAt(0.5, 1.0, tuning.goalkeeper.dive);
    expect(cov).toBeGreaterThanOrEqual(2.5);
    expect(cov).toBeLessThanOrEqual(3.3);

    const pOut = { s: 0, t: 0 };
    expect(segmentToSegmentDistSq(-1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 2, 0, pOut)).toBeCloseTo(0, 6);
    expect(pOut.s).toBeCloseTo(0.5, 4);
    expect(pOut.t).toBeCloseTo(0.5, 4);
    expect(segmentToSegmentDistSq(-1, 1, 0.5, 1, 1, 0.5, 0, 0, 0, 0, 2, 0)).toBeCloseTo(0.25, 6);

    const catchCfg = tuning.goalkeeper.catch;
    expect(computeCatchProb(14, 0.2, 1.2, 0, 0.75, catchCfg)).toBeGreaterThan(0.5);
    expect(computeCatchProb(25, 0.2, 1.2, 0, 0.75, catchCfg)).toBe(0);

    const parryOut = { vx: 0, vy: 0, vz: 0 };
    computeParryVel(25, 2, 1.5, -1, tuning.goalkeeperRad.parryAngleMin, 0, 0.45, 0.3, parryOut);
    expect(parryOut.vx).toBeLessThan(0); // away from goalB (+x)
    expect(parryOut.vz).toBeGreaterThan(0); // toward +z touchline
  });
});
