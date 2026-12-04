// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import {
  computeTackleSuccessProb,
  isInTackleCone,
  speedForDistance,
  slideSpeedAt,
  slideStopDistance,
  circleVsSegment2D,
  computeFoulSeverity,
} from '../src/sim/defendMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('defendMath', () => {
  it('computes standing tackle success probability for 12 cases and clamps to [pMin, pMax]', () => {
    const s = tuning.defending.stand;
    const pp = tuning.defending.poke.pPenalty;
    expect(computeTackleSuccessProb(0.6, 0.6, false, false, false, false, false, false, s, pp)).toBeCloseTo(0.35, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, false, false, false, false, false, s, pp)).toBeCloseTo(0.55, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, true, false, false, false, false, s, pp)).toBeCloseTo(0.70, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, false, true, false, false, false, s, pp)).toBeCloseTo(0.35, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, false, false, true, false, false, s, pp)).toBeCloseTo(0.40, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, false, false, false, true, false, s, pp)).toBeCloseTo(0.65, 6);
    expect(computeTackleSuccessProb(0.6, 0.6, true, false, false, false, false, true, s, pp)).toBeCloseTo(0.40, 6);
    expect(computeTackleSuccessProb(1.0, 0.5, true, false, false, false, false, false, s, pp)).toBeCloseTo(0.70, 6);
    expect(computeTackleSuccessProb(0.5, 1.0, false, false, false, false, false, false, s, pp)).toBeCloseTo(0.20, 6);
    expect(computeTackleSuccessProb(1.0, 0.0, true, true, false, false, true, false, s, pp)).toBeCloseTo(s.pMax, 6);
    expect(computeTackleSuccessProb(0.0, 1.0, false, false, true, true, false, true, s, pp)).toBeCloseTo(s.pMin, 6);
    expect(computeTackleSuccessProb(0.8, 0.4, false, true, true, true, true, false, s, pp)).toBeCloseTo(0.37, 6);
  });

  it('checks reach cone geometry boundaries (distance, lateral halfWidth, angle)', () => {
    const cos55 = Math.cos(tuning.defendingRad.standCone);
    expect(isInTackleCone(0, 0, 0, 0, 1.09, 1.1, 0.7, cos55)).toBe(true);
    expect(isInTackleCone(0, 0, 0, 0, 1.11, 1.1, 0.7, cos55)).toBe(false);
    expect(isInTackleCone(0, 0, 0, 0.69, 0.8, 1.1, 0.7, cos55)).toBe(true);
    expect(isInTackleCone(0, 0, 0, 0.71, 0.8, 1.1, 0.7, cos55)).toBe(false);
    expect(isInTackleCone(0, 0, 0, 0.6, 0.2, 1.1, 0.7, cos55)).toBe(false);
  });

  it('computes slide speed profile and stopping distance', () => {
    expect(slideSpeedAt(7.0, 8.0, 0.5)).toBeCloseTo(3.0, 6);
    expect(slideSpeedAt(7.0, 8.0, 2.0)).toBe(0);
    expect(slideStopDistance(7.0, 8.0)).toBeCloseTo(3.0625, 4);
    expect(slideStopDistance(8.5, 8.0)).toBeCloseTo(4.515625, 4);
  });

  it('tests 2D circle-vs-segment and speedForDistance against real stepBall', () => {
    expect(circleVsSegment2D(0.5, 0.2, 0.25, 0, 0, 1.4, 0)).toBe(true);
    expect(circleVsSegment2D(0.5, 0.3, 0.25, 0, 0, 1.4, 0)).toBe(false);

    const dt = 1 / tuning.loop.physicsHz;
    for (const targetDist of [1.5, 3.0, 5.0, 8.0]) {
      const state = createMatchState(1, tuning, pitch);
      resetBall(state, tuning, 0, 0);
      const v0 = speedForDistance(targetDist, tuning);
      state.ball.vel[0] = v0;
      state.ball.angVel[2] = -v0 / tuning.ball.radius;
      state.ball.sleeping = 0;
      for (let t = 0; t < 1200 && state.ball.sleeping === 0; t++) {
        stepBall(state, dt, tuning, pitch);
      }
      expect(Math.abs(state.ball.pos[0] - targetDist) / targetDist).toBeLessThan(0.05);
    }
  });

  it('computes foul severity for reference cases', () => {
    const sl = tuning.defending.slide;
    expect(computeFoulSeverity(2.0, 0, true, sl)).toBeLessThan(0.55);
    expect(computeFoulSeverity(8.0, 170, true, sl)).toBeGreaterThan(0.85);
    expect(computeFoulSeverity(0, 0, false, sl)).toBe(0);
    expect(computeFoulSeverity(8.0, 150, true, sl)).toBe(1);
    expect(computeFoulSeverity(4.0, 105, false, sl)).toBeCloseTo(0.375, 4);
    expect(computeFoulSeverity(5.0, 90, true, sl)).toBeCloseTo(0.6167, 3);
  });
});
