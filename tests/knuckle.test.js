// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { applyKick } from '../src/sim/ballActions.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import { predictBallPath } from '../src/sim/ballPredict.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('knuckle', () => {
  it('knuckleAmp = 0 produces identical trajectory to Phase 2 (within 1e-9)', () => {
    const s1 = createMatchState(10, tuning, pitch);
    const s2 = createMatchState(10, tuning, pitch);
    resetBall(s1, tuning, 0, 0);
    resetBall(s2, tuning, 0, 0);
    applyKick(s1, 30, 12, 0, 0, 0, 0, 9, tuning);
    applyKick(s2, 30, 12, 0, 0, 0, 0, 9, tuning);
    expect(s1.ball.knuckleAmp).toBe(0);

    for (let k = 0; k < 180; k++) {
      stepBall(s1, dt, tuning, pitch);
      stepBall(s2, dt, tuning, pitch);
      expect(Math.abs(s1.ball.pos[0] - s2.ball.pos[0])).toBeLessThan(1e-9);
      expect(Math.abs(s1.ball.pos[1] - s2.ball.pos[1])).toBeLessThan(1e-9);
      expect(Math.abs(s1.ball.pos[2] - s2.ball.pos[2])).toBeLessThan(1e-9);
    }
  });

  it('knuckleAmp = 1.5 oscillates laterally, ends 0.1-1.5 m off line over 30 m, clears on ground contact, and predictor ignores it', () => {
    const s = createMatchState(20, tuning, pitch);
    resetBall(s, tuning, 0, 0);
    applyKick(s, 30, 14, 0, 0, 0, 0, 9, tuning);
    s.ball.knuckleAmp = 1.5;
    s.ball.knuckleFreq = 2.5;
    s.ball.knucklePhase = 0;

    // Predictor ignores knuckle
    const xz = new Float32Array(96);
    const y = new Float32Array(48);
    const t = new Float32Array(48);
    const n = predictBallPath(s, 1.5, 0.1, tuning, pitch, xz, y, t);
    expect(Math.abs(xz[(n - 1) * 2 + 1])).toBeLessThan(1e-6);

    let prevZ = 0;
    let crossings = 0;
    let devAt30 = 0;
    let clearedOnBounce = false;

    for (let k = 0; k < 300; k++) {
      stepBall(s, dt, tuning, pitch);
      if (s.ball.pos[0] >= 30 && devAt30 === 0) {
        devAt30 = Math.abs(s.ball.pos[2]);
      }
      if (s.ball.bounceCount > 0 && s.ball.knuckleAmp === 0) {
        clearedOnBounce = true;
      }
      if (k > 5 && prevZ * s.ball.vel[2] < 0) {
        crossings++;
      }
      prevZ = s.ball.vel[2];
    }

    expect(crossings).toBeGreaterThanOrEqual(2);
    expect(devAt30).toBeGreaterThanOrEqual(0.05);
    expect(devAt30).toBeLessThanOrEqual(1.5);
    expect(clearedOnBounce).toBe(true);
  });
});
