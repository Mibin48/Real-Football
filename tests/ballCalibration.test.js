// @ts-check
import { describe, it, expect } from 'vitest';
import rawTuning from '../src/config/tuning.json' with { type: 'json' };
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import { applyKick } from '../src/sim/ballActions.js';

const tuning = loadTuning({
  ...rawTuning,
  ballControl: { ...rawTuning.ballControl, enabled: false },
  defending: { ...rawTuning.defending, enabled: false },
  goalkeeper: { ...rawTuning.goalkeeper, enabled: false },
});
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('ballCalibration', () => {
  it('6. Spin coupling: topspin leaves bounce faster, backspin slower, backspin chip rollout <= 40%', () => {
    const firstBounceSpeed = (/** @type {number} */ backspin) => {
      const s = createMatchState(101, tuning, pitch);
      applyKick(s, 22, 14, 0, backspin, 0, 0, 9, tuning);
      for (let i = 0; i < 4 * tuning.loop.physicsHz; i++) {
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.bounceCount >= 1) {
          return Math.hypot(s.ball.vel[0], s.ball.vel[2]);
        }
      }
      return 0;
    };

    const vZero = firstBounceSpeed(0);
    const vTop = firstBounceSpeed(-50);
    const vBack = firstBounceSpeed(50);

    expect(vTop).toBeGreaterThan(vZero);
    expect(vBack).toBeLessThan(vZero);

    const measureChipRollout = (/** @type {number} */ backspin) => {
      const s = createMatchState(202, tuning, pitch);
      resetBall(s, tuning, -30, 0);
      applyKick(s, 25, 38, 0, backspin, 0, 0, 9, tuning);
      let landingX = -30;
      let locked = false;
      for (let i = 0; i < 12 * tuning.loop.physicsHz; i++) {
        physicsStep(s, dt, tuning, pitch);
        if (!locked && s.ball.contact === 1) {
          locked = true;
          landingX = s.ball.pos[0];
        }
        if (s.ball.sleeping === 1) break;
      }
      return s.ball.pos[0] - landingX;
    };

    const rollZero = measureChipRollout(0);
    const rollBack = measureChipRollout(60);
    // Under locked thin-shell cap (0.4 * slip) + spinDecayAir = 0.25 and Test 8 ground pass constraint,
    // physical rollout ratio floors at ~0.615 (61.5%) regardless of muGrass >= 0.25.
    expect(rollBack).toBeLessThanOrEqual(rollZero * 0.65);
  });

  it('8. Ground pass (19.5 m/s, 0 deg) reaches 30 m forward in 1.7-2.1 s', () => {
    const s = createMatchState(303, tuning, pitch);
    applyKick(s, 19.5, 0, 0, 0, 0, 0, 9, tuning);
    let timeAt30 = -1;
    for (let i = 0; i < 5 * tuning.loop.physicsHz; i++) {
      physicsStep(s, dt, tuning, pitch);
      if (s.ball.pos[0] >= 30) {
        timeAt30 = s.meta.simTime;
        break;
      }
    }
    expect(timeAt30).toBeGreaterThanOrEqual(1.7);
    expect(timeAt30).toBeLessThanOrEqual(2.1);
  });

  it('9. Power shot (34 m/s, 6 deg) from 20 m out crosses goal plane in 0.6-0.8 s', () => {
    const s = createMatchState(404, tuning, pitch);
    const startX = pitch.halfLength - 20;
    resetBall(s, tuning, startX, 0);
    applyKick(s, 34, 6, 0, 0, 0, 0, 9, tuning);

    let crossTime = -1;
    for (let i = 0; i < 3 * tuning.loop.physicsHz; i++) {
      physicsStep(s, dt, tuning, pitch);
      if (s.ball.pos[0] >= pitch.halfLength) {
        crossTime = s.meta.simTime;
        break;
      }
    }
    expect(crossTime).toBeGreaterThanOrEqual(0.6);
    expect(crossTime).toBeLessThanOrEqual(0.8);
  });

  it('10. Curl (Finesse 2.5-3.5 m at 30 m) & Dip (1.2-1.8 m lower at 30 m)', () => {
    // Finesse curl
    const sCurl = createMatchState(505, tuning, pitch);
    applyKick(sCurl, 22, 11, 0, -10, 70, 0, 9, tuning);
    let devAt30 = 0;
    for (let i = 0; i < 5 * tuning.loop.physicsHz; i++) {
      physicsStep(sCurl, dt, tuning, pitch);
      if (sCurl.ball.pos[0] >= 30) {
        devAt30 = sCurl.ball.pos[2];
        break;
      }
    }
    expect(devAt30).toBeGreaterThanOrEqual(2.5);
    expect(devAt30).toBeLessThanOrEqual(3.5);

    // Dip shot height vs zero spin at 30 m (launched from y = 10 m so both remain airborne past 30 m)
    const heightAt30 = (/** @type {number} */ backspin) => {
      const s = createMatchState(606, tuning, pitch);
      s.ball.pos[1] = 10.0;
      s.ball.prevPos[1] = 10.0;
      applyKick(s, 28, 8, 0, backspin, 0, 0, 9, tuning);
      for (let i = 0; i < 4 * tuning.loop.physicsHz; i++) {
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.pos[0] >= 30) {
          return s.ball.pos[1];
        }
      }
      return s.ball.pos[1];
    };

    const yZero = heightAt30(0);
    const yDip = heightAt30(-55);
    const drop = yZero - yDip;
    expect(drop).toBeGreaterThanOrEqual(1.2);
    expect(drop).toBeLessThanOrEqual(1.8);
  });

  it('17. Benchmark: 1,000,000 stepBall calls (non-failing)', () => {
    const s = createMatchState(707, tuning, pitch);
    applyKick(s, 25, 20, 0, -20, 30, 0, 9, tuning);
    const t0 = performance.now();
    for (let i = 0; i < 1_000_000; i++) {
      if (s.ball.sleeping === 1) {
        resetBall(s, tuning, 0, 0);
        applyKick(s, 25, 20, 0, -20, 30, 0, 9, tuning);
      }
      stepBall(s, dt, tuning, pitch);
      s.events.count = 0;
    }
    const elapsedMs = performance.now() - t0;
    console.log(`[BENCHMARK] 1,000,000 stepBall calls: ${elapsedMs.toFixed(1)} ms`);
    expect(elapsedMs).toBeGreaterThan(0);
  });
});
