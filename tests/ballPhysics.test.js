// @ts-check
import { describe, it, expect } from 'vitest';
import rawTuning from '../src/config/tuning.json' with { type: 'json' };
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import { applyKick } from '../src/sim/ballActions.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { nextRange } from '../src/sim/rng.js';

const tuning = loadTuning({
  ...rawTuning,
  defending: { ...rawTuning.defending, enabled: false },
  goalkeeper: { ...rawTuning.goalkeeper, enabled: false },
});
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

/**
 * @param {number} [seed]
 */
function makeFresh(seed = 12345) {
  return createMatchState(seed, tuning, pitch);
}

describe('ballPhysics', () => {
  it('1. Free fall from 10 m: rebound apex in [3.5, 4.0] m and sleeps within 25 s', () => {
    const s = makeFresh();
    s.ball.pos[1] = 10;
    s.ball.prevPos[1] = 10;
    s.ball.contact = 0;
    s.ball.sleeping = 0;

    let bouncedOnce = false;
    let firstApex = 0;
    let prevVy = 0;
    const totalSteps = 25 * tuning.loop.physicsHz;

    for (let i = 0; i < totalSteps; i++) {
      physicsStep(s, dt, tuning, pitch);
      if (s.ball.bounceCount === 1) {
        bouncedOnce = true;
        if (s.ball.pos[1] > firstApex) firstApex = s.ball.pos[1];
      }
      if (bouncedOnce && prevVy > 0 && s.ball.vel[1] <= 0 && firstApex > 0) {
        // Peak reached
      }
      prevVy = s.ball.vel[1];
      if (s.ball.sleeping === 1) {
        expect(s.ball.pos[1]).toBe(tuning.ball.radius);
      }
    }

    expect(firstApex).toBeGreaterThanOrEqual(3.5);
    expect(firstApex).toBeLessThanOrEqual(4.0);
    expect(s.ball.sleeping).toBe(1);
    expect(s.ball.pos[1]).toBe(tuning.ball.radius);
  });

  it('2. Drag: one airborne step at v=30 m/s horizontal decelerates by 0.013*900 = 11.7 m/s^2 within 2%', () => {
    const s = makeFresh();
    s.ball.pos[1] = 5;
    s.ball.vel[0] = 30;
    s.ball.vel[1] = 0;
    s.ball.vel[2] = 0;
    s.ball.contact = 0;
    s.ball.sleeping = 0;

    stepBall(s, dt, tuning, pitch);
    const decel = (30 - s.ball.vel[0]) / dt;
    const expected = tuning.ball.dragK * 900;
    expect(Math.abs(decel - expected) / expected).toBeLessThan(0.02);
  });

  it('3. Magnus directions: zero spin straight, +/- curve signs, backspin higher, topspin lower', () => {
    const runKick = (/** @type {number} */ backspin, /** @type {number} */ curve) => {
      const s = makeFresh();
      applyKick(s, 24, 8, 0, backspin, curve, 0, 9, tuning);
      let maxY = 0;
      for (let i = 0; i < 120; i++) {
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.pos[1] > maxY) maxY = s.ball.pos[1];
      }
      return { z: s.ball.pos[2], maxY };
    };

    const zero = runKick(0, 0);
    const posCurve = runKick(0, 50);
    const negCurve = runKick(0, -50);
    const back = runKick(50, 0);
    const top = runKick(-50, 0);

    expect(Math.abs(zero.z)).toBeLessThan(1e-9);
    expect(posCurve.z).toBeGreaterThan(0);
    expect(negCurve.z).toBeLessThan(0);
    expect(back.maxY).toBeGreaterThan(zero.maxY);
    expect(top.maxY).toBeLessThan(zero.maxY);
  });

  it('4. Spin-ratio saturation: Finesse lateral accel > Power shot with accidental spin', () => {
    const measureLatAccel = (/** @type {number} */ speed, /** @type {number} */ curve) => {
      const s = makeFresh();
      applyKick(s, speed, 8, 0, 0, curve, 0, 9, tuning);
      stepBall(s, dt, tuning, pitch);
      return Math.abs(s.ball.vel[2]) / dt;
    };

    const finesse = measureLatAccel(22, 70);
    const power = measureLatAccel(34, 40);
    expect(finesse).toBeGreaterThan(power);
  });

  it('5. Skim: 25 m/s at -8 deg from y=0.5 bounces 2..11 times, then locks cleanly for 5s', () => {
    const s = makeFresh();
    s.ball.pos[1] = 0.5;
    s.ball.prevPos[1] = 0.5;
    applyKick(s, 25, -8, 0, 0, 0, 0, 9, tuning);
    drainEvents(s, () => {});

    for (let i = 0; i < 4 * tuning.loop.physicsHz; i++) {
      physicsStep(s, dt, tuning, pitch);
      if (s.ball.contact === 1) break;
    }

    expect(s.ball.bounceCount).toBeGreaterThanOrEqual(2);
    expect(s.ball.bounceCount).toBeLessThan(12);
    expect(s.ball.contact).toBe(1);

    drainEvents(s, () => {});
    let postLockBounces = 0;
    for (let i = 0; i < 5 * tuning.loop.physicsHz; i++) {
      physicsStep(s, dt, tuning, pitch);
      expect(s.ball.pos[1]).toBe(tuning.ball.radius);
      expect(s.ball.vel[1]).toBe(0);
      drainEvents(s, (slot) => {
        if (slot.type === EVENT_TYPES.BALL_BOUNCED) postLockBounces++;
      });
    }
    expect(postLockBounces).toBe(0);
  });

  it('7. Pure roll fixed point: w = v / r loses/gains < 1e-6 spin from slip friction', () => {
    const s = makeFresh();
    const v = 10;
    const r = tuning.ball.radius;
    s.ball.pos[1] = r;
    s.ball.vel[0] = v;
    s.ball.angVel[2] = -v / r; // pure roll along +X: vc_x = vx + wz * r = 0
    s.ball.contact = 1;
    s.ball.sleeping = 0;

    const wzBefore = s.ball.angVel[2];
    stepBall(s, dt, tuning, pitch);
    expect(Math.abs(s.ball.angVel[2] - wzBefore)).toBeLessThan(1e-6);
  });

  it('11. Energy sanity & 100k random kicks stability', () => {
    // Zero-spin free ball never gains KE + PE beyond 1e-6 relative
    const s = makeFresh();
    applyKick(s, 25, 30, 15, 0, 0, 0, 9, tuning);
    const m = tuning.ball.mass;
    const g = tuning.ball.gravity;
    const r = tuning.ball.radius;

    const energy = () => {
      const vSq = s.ball.vel[0] ** 2 + s.ball.vel[1] ** 2 + s.ball.vel[2] ** 2;
      return 0.5 * m * vSq + m * g * Math.max(0, s.ball.pos[1] - r);
    };

    let prevE = energy();
    for (let i = 0; i < 600; i++) {
      physicsStep(s, dt, tuning, pitch);
      const curE = energy();
      expect(curE).toBeLessThanOrEqual(prevE * (1 + 1e-6) + 1e-9);
      prevE = curE;
    }

    // 100,000 steps with seeded random kicks
    const sRand = makeFresh(777);
    let allFinite = true;
    let inWorld = true;
    for (let step = 0; step < 100_000; step++) {
      if (step % 250 === 0) {
        resetBall(sRand, tuning, 0, 0);
        applyKick(
          sRand,
          nextRange(sRand.rng, 5, 38),
          nextRange(sRand.rng, -5, 50),
          nextRange(sRand.rng, -80, 80),
          nextRange(sRand.rng, -60, 60),
          nextRange(sRand.rng, -80, 80),
          0,
          9,
          tuning
        );
      }
      physicsStep(sRand, dt, tuning, pitch);
      drainEvents(sRand, () => {});
      const x = sRand.ball.pos[0];
      const y = sRand.ball.pos[1];
      const z = sRand.ball.pos[2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        allFinite = false;
      }
      if (
        Math.abs(x) > tuning.ball.outOfWorldX + 1 ||
        Math.abs(z) > tuning.ball.outOfWorldZ + 1
      ) {
        inWorld = false;
      }
    }
    expect(allFinite).toBe(true);
    expect(inWorld).toBe(true);
  }, 15000);

  it('15. Determinism over 5000 ticks and mid-flight snapshot restore (including post jitter)', () => {
    const runSequence = (/** @type {number} */ seed) => {
      const s = makeFresh(seed);
      const xStart = pitch.halfLength - 20;
      resetBall(s, tuning, xStart, 0);
      const az = (Math.atan2(pitch.halfGoalWidth, 20) * 180) / Math.PI;
      applyKick(s, 34, 4, az, -10, 15, 0, 9, tuning);
      for (let i = 0; i < 2000; i++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, () => {});
      }
      resetBall(s, tuning, 0, 0);
      applyKick(s, 26, 18, -12, 30, -45, 1, 20, tuning);
      for (let i = 0; i < 3000; i++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, () => {});
      }
      return s;
    };

    expect(stateEquals(runSequence(4242), runSequence(4242))).toBe(true);

    // Mid-flight snapshot at tick 30
    const sFull = makeFresh(9001);
    const sSnap = makeFresh(9001);
    const az = (Math.atan2(pitch.halfGoalWidth, 20) * 180) / Math.PI;
    resetBall(sFull, tuning, pitch.halfLength - 20, 0);
    resetBall(sSnap, tuning, pitch.halfLength - 20, 0);
    applyKick(sFull, 34, 3, az, 0, 0, 0, 9, tuning);
    applyKick(sSnap, 34, 3, az, 0, 0, 0, 9, tuning);

    for (let i = 0; i < 30; i++) {
      physicsStep(sFull, dt, tuning, pitch);
      physicsStep(sSnap, dt, tuning, pitch);
      drainEvents(sFull, () => {});
      drainEvents(sSnap, () => {});
    }

    const restored = deserializeState(JSON.parse(JSON.stringify(serializeState(sSnap))));
    for (let i = 0; i < 500; i++) {
      physicsStep(sFull, dt, tuning, pitch);
      physicsStep(restored, dt, tuning, pitch);
      drainEvents(sFull, () => {});
      drainEvents(restored, () => {});
    }
    expect(stateEquals(sFull, restored)).toBe(true);
  });
});
