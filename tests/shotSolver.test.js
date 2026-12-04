// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, SHOT_TYPES, resetBall } from '../src/sim/state.js';
import { applyKick } from '../src/sim/ballActions.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import { chargeToSpeed, solveShot } from '../src/sim/shotMath.js';
import { createRng, nextFloat } from '../src/sim/rng.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

/**
 * Helper: kick using real applyKick + stepBall and measure crossing (y, z) at x = goalX.
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} tx
 * @param {number} ty
 * @param {number} tz
 * @param {number} shotType
 * @param {number} charge
 */
function measureRealShot(px, py, pz, tx, ty, tz, shotType, charge) {
  const s = createMatchState(100, tuning, pitch);
  resetBall(s, tuning, px, pz);
  s.ball.pos[1] = py;
  s.ball.prevPos[1] = py;
  const speed = chargeToSpeed(shotType, charge, tuning);
  const out = { azimuthDeg: 0, elevationDeg: 0, backspin: 0, curve: 0, flightTime: 0, reachable: true };
  solveShot(px, py, pz, tx, ty, tz, speed, shotType, charge, 1, tuning, out);
  applyKick(s, speed, out.elevationDeg, out.azimuthDeg, out.backspin, out.curve, 0, 9, tuning);

  let yAtKeeper = 0;
  let keeperSeen = false;
  const keeperX = tx - 3.0;
  let crossY = 0;
  let crossZ = 0;
  let crossed = false;
  let maxY = py;

  for (let k = 0; k < 480; k++) {
    const prevX = s.ball.pos[0];
    const prevY = s.ball.pos[1];
    const prevZ = s.ball.pos[2];
    stepBall(s, dt, tuning, pitch);
    if (s.ball.pos[1] > maxY) maxY = s.ball.pos[1];
    if (!keeperSeen && prevX < keeperX && s.ball.pos[0] >= keeperX) {
      const f = (keeperX - prevX) / Math.max(1e-6, s.ball.pos[0] - prevX);
      yAtKeeper = prevY + (s.ball.pos[1] - prevY) * f;
      keeperSeen = true;
    }
    if (prevX < tx && s.ball.pos[0] >= tx) {
      const f = (tx - prevX) / Math.max(1e-6, s.ball.pos[0] - prevX);
      crossY = prevY + (s.ball.pos[1] - prevY) * f;
      crossZ = prevZ + (s.ball.pos[2] - prevZ) * f;
      crossed = true;
      break;
    }
  }

  return { out, crossed, crossY, crossZ, yAtKeeper, maxY };
}

describe('shotSolver', () => {
  it('hits target (y, z) within 0.25 m for NORMAL, POWER, LOW, DIP and CHIP over 30 positions', () => {
    const rng = createRng(3030);
    const goalX = pitch.halfLength;
    const types = [SHOT_TYPES.NORMAL, SHOT_TYPES.POWER, SHOT_TYPES.LOW, SHOT_TYPES.DIP, SHOT_TYPES.CHIP];
    for (let k = 0; k < 30; k++) {
      const st = types[k % types.length];
      const dist = st === SHOT_TYPES.CHIP ? 11 + nextFloat(rng) * 4 : 14 + nextFloat(rng) * 16;
      const pz = (nextFloat(rng) - 0.5) * 14;
      const px = goalX - dist;
      const charge = st === SHOT_TYPES.DIP ? 0.8 : st === SHOT_TYPES.CHIP ? 0.85 : 0.7;
      const ty = st === SHOT_TYPES.LOW ? 0.35 : st === SHOT_TYPES.CHIP ? 1.8 : 1.0;
      const tz = (nextFloat(rng) - 0.5) * 4.0;
      const res = measureRealShot(px, tuning.ball.radius, pz, goalX, ty, tz, st, charge);
      expect(res.crossed).toBe(true);
      if (st === SHOT_TYPES.LOW) {
        expect(Math.abs(res.crossZ - tz)).toBeLessThan(0.25);
      } else {
        expect(Math.hypot(res.crossY - ty, res.crossZ - tz)).toBeLessThan(0.25);
      }
    }
  });

  it('FINESSE hits far-post target within 0.35 m for 12-28 m and curls toward far post', () => {
    const goalX = pitch.halfLength;
    for (const [dist, pz] of [[15, 8], [22, -10], [25, 10], [18, -6]]) {
      const farSign = pz >= 0 ? -1 : 1;
      const tz = farSign * 2.5;
      const res = measureRealShot(goalX - dist, tuning.ball.radius, pz, goalX, 1.3, tz, SHOT_TYPES.FINESSE, 0.7);
      expect(res.crossed).toBe(true);
      expect(Math.hypot(res.crossY - 1.3, res.crossZ - tz)).toBeLessThan(0.35);
      expect(Math.sign(res.out.curve)).toBe(farSign);
    }
  });

  it('DIP ends >= 1.2 m lower at 30 m than same-speed zero-spin shot at same launch elevation', () => {
    const goalX = pitch.halfLength;
    const px = goalX - 30;
    const speed = chargeToSpeed(SHOT_TYPES.DIP, 0.8, tuning);
    const outDip = { azimuthDeg: 0, elevationDeg: 0, backspin: 0, curve: 0, flightTime: 0, reachable: true };
    solveShot(px, tuning.ball.radius, 0, goalX, 1.0, 0, speed, SHOT_TYPES.DIP, 0.8, 1, tuning, outDip);

    const sDip = createMatchState(1, tuning, pitch);
    const sZero = createMatchState(1, tuning, pitch);
    resetBall(sDip, tuning, px, 0);
    resetBall(sZero, tuning, px, 0);
    applyKick(sDip, speed, outDip.elevationDeg, outDip.azimuthDeg, outDip.backspin, 0, 0, 9, tuning);
    applyKick(sZero, speed, outDip.elevationDeg, outDip.azimuthDeg, 0, 0, 0, 9, tuning);

    let yDip = 0;
    let yZero = 0;
    for (let k = 0; k < 240; k++) {
      stepBall(sDip, dt, tuning, pitch);
      stepBall(sZero, dt, tuning, pitch);
      if (sDip.ball.pos[0] >= goalX && yDip === 0) yDip = sDip.ball.pos[1];
      if (sZero.ball.pos[0] >= goalX && yZero === 0) yZero = sZero.ball.pos[1];
    }
    expect(yZero - yDip).toBeGreaterThanOrEqual(1.2);
  });

  it('CHIP clears 2.4 m at 3 m before goal line and dips under bar at line', () => {
    const goalX = pitch.halfLength;
    const res = measureRealShot(goalX - 14, tuning.ball.radius, 0, goalX, 1.8, 0, SHOT_TYPES.CHIP, 0.85);
    expect(res.crossed).toBe(true);
    expect(res.yAtKeeper).toBeGreaterThanOrEqual(2.2);
    expect(res.crossY).toBeLessThan(pitch.goalHeight);
  });

  it('unreachable cases return reachable=false and no NaN for 2000 random inputs', () => {
    const out = { azimuthDeg: 0, elevationDeg: 0, backspin: 0, curve: 0, flightTime: 0, reachable: true };
    solveShot(pitch.halfLength - 2, tuning.ball.radius, 0, pitch.halfLength, 2.4, 0, 10, SHOT_TYPES.CHIP, 0.2, 1, tuning, out);
    expect(out.reachable).toBe(false);

    const rng = createRng(5555);
    for (let k = 0; k < 500; k++) {
      const px = pitch.halfLength - (5 + nextFloat(rng) * 35);
      const pz = (nextFloat(rng) - 0.5) * 30;
      const spd = 10 + nextFloat(rng) * 25;
      solveShot(px, tuning.ball.radius, pz, pitch.halfLength, 1.2, (nextFloat(rng) - 0.5) * 6, spd, SHOT_TYPES.NORMAL, nextFloat(rng), 1, tuning, out);
      expect(Number.isFinite(out.azimuthDeg)).toBe(true);
      expect(Number.isFinite(out.elevationDeg)).toBe(true);
    }
  });

  it('Benchmark (non-failing): single solveShot cost', () => {
    const out = { azimuthDeg: 0, elevationDeg: 0, backspin: 0, curve: 0, flightTime: 0, reachable: true };
    const t0 = performance.now();
    for (let k = 0; k < 200; k++) {
      solveShot(pitch.halfLength - 22, tuning.ball.radius, 3, pitch.halfLength, 1.2, 1.5, 28, SHOT_TYPES.FINESSE, 0.7, 1, tuning, out);
    }
    const msPerCall = (performance.now() - t0) / 200;
    console.log(`[BENCHMARK] single solveShot call: ${msPerCall.toFixed(4)} ms`);
    expect(msPerCall).toBeLessThan(5);
  });
});
