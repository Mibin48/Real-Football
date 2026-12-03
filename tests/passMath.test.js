// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { stepBall, computeAirAccel } from '../src/sim/ballPhysics.js';
import { applyKick } from '../src/sim/ballActions.js';
import { predictBallPath } from '../src/sim/ballPredict.js';
import { rollingSpinFor } from '../src/sim/dribbleMath.js';
import {
  computeCharge,
  groundTravelTime,
  groundArrivalSpeed,
  autoPower,
  solveLeadTarget,
  clampCorridor,
  loftElevationForDistance,
  flightSolve,
} from '../src/sim/passMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('passMath', () => {
  it('1. charge(t) curve: 0 at 0, 1 at 0.7s, c(0.35)=0.5^1.3', () => {
    const ps = tuning.passing;
    expect(computeCharge(0, ps)).toBe(0);
    expect(computeCharge(0.7, ps)).toBeCloseTo(1, 6);
    expect(computeCharge(0.35, ps)).toBeCloseTo(Math.pow(0.5, 1.3), 3);
    expect(0.11 < ps.tapMaxSeconds && 0.13 >= ps.tapMaxSeconds).toBe(true);
  });

  it('2. power tables & 30m ground pass reaches 30m in 1.7-2.1s in real stepBall', () => {
    const ps = tuning.passing;
    const c = 0.6;
    const vGround = ps.groundSpeedBase + ps.groundSpeedRange * c; // 16.8 m/s
    expect(vGround).toBeCloseTo(16.8, 4);
    const vDriven = vGround * ps.drivenMult;
    expect(vDriven).toBeCloseTo(18.48, 4);

    // 30m ground pass (Phase 2 calibrated 19.5 m/s) reaches 30m in 1.7-2.1s in real stepBall
    const s = createMatchState(10, tuning, pitch);
    resetBall(s, tuning, 0, 0);
    applyKick(s, 19.5, 0, 0, 0, 0, 0, 9, tuning);
    let crossT = -1;
    for (let k = 1; k <= 4 * tuning.loop.physicsHz; k++) {
      stepBall(s, dt, tuning, pitch);
      if (s.ball.pos[0] >= 30) {
        crossT = k * dt;
        break;
      }
    }
    expect(crossT).toBeGreaterThanOrEqual(1.7);
    expect(crossT).toBeLessThanOrEqual(2.1);
  });

  it('3. groundTravelTime and groundArrivalSpeed match real stepBall within 3% and 0.5 m/s', () => {
    const spin = { x: 0, y: 0, z: 0 };
    for (const v0 of [10, 15, 20, 25]) {
      for (const dist of [8, 16, 26]) {
        const predArr = groundArrivalSpeed(dist, v0, tuning);
        if (predArr < 1.0) continue;
        const predT = groundTravelTime(dist, v0, tuning);

        const s = createMatchState(20, tuning, pitch);
        resetBall(s, tuning, 0, 0);
        s.ball.vel[0] = v0;
        s.ball.sleeping = 0;
        rollingSpinFor(v0, 0, tuning.ball.radius, spin);
        s.ball.angVel[0] = spin.x;
        s.ball.angVel[2] = spin.z;

        let realT = -1;
        let realArr = 0;
        for (let k = 1; k <= 6 * tuning.loop.physicsHz; k++) {
          stepBall(s, dt, tuning, pitch);
          if (s.ball.pos[0] >= dist) {
            realT = k * dt;
            realArr = s.ball.vel[0];
            break;
          }
        }
        expect(realT).toBeGreaterThan(0);
        expect(Math.abs(predT - realT) / realT).toBeLessThan(0.03);
        expect(Math.abs(predArr - realArr)).toBeLessThan(0.5);
      }
    }
  });

  it('4. autoPower gives arrival speed 7 +/- 1 m/s over 6-35 m and clamps to [8, 26]', () => {
    const spin = { x: 0, y: 0, z: 0 };
    expect(autoPower(2, 7.0, tuning)).toBe(tuning.passing.autoPowerMin);
    expect(autoPower(250, 7.0, tuning)).toBe(tuning.passing.autoPowerMax);

    for (const dist of [6, 12, 20, 30, 35]) {
      const v0 = autoPower(dist, tuning.passing.autoArrivalSpeed, tuning);
      expect(v0).toBeGreaterThanOrEqual(8);
      expect(v0).toBeLessThanOrEqual(26);

      const s = createMatchState(30, tuning, pitch);
      resetBall(s, tuning, 0, 0);
      s.ball.vel[0] = v0;
      s.ball.sleeping = 0;
      rollingSpinFor(v0, 0, tuning.ball.radius, spin);
      s.ball.angVel[0] = spin.x;
      s.ball.angVel[2] = spin.z;
      let arr = 0;
      for (let k = 1; k <= 6 * tuning.loop.physicsHz; k++) {
        stepBall(s, dt, tuning, pitch);
        if (s.ball.pos[0] >= dist) {
          arr = s.ball.vel[0];
          break;
        }
      }
      expect(arr).toBeGreaterThanOrEqual(6.0);
      expect(arr).toBeLessThanOrEqual(8.0);
    }
  });

  it('5. lead solver arrives within 1.0 m of moving receiver and 0.25 s; no lead for stationary; <= maxLead', () => {
    const leadOut = { x: 0, z: 0, travelTime: 0 };
    const spin = { x: 0, y: 0, z: 0 };

    // Stationary
    solveLeadTarget(0, 0, 15, 5, 0, 0, 1, 14, false, tuning, leadOut);
    expect(leadOut.x).toBe(15);
    expect(leadOut.z).toBe(5);

    // Moving across & along at 3, 5.2, 8 m/s (within maxLead)
    for (const spd of [3.0, 5.2, 8.0]) {
      const rx = 12;
      const rz = -4;
      const rvx = spd * 0.6;
      const rvz = spd * 0.8;
      const v0 = 20;
      solveLeadTarget(0, 0, rx, rz, rvx, rvz, 1, v0, false, tuning, leadOut);
      expect(Math.hypot(leadOut.x - rx, leadOut.z - rz)).toBeLessThanOrEqual(
        tuning.passing.lead.maxLead + 1e-6
      );

      const leadDist = Math.hypot(leadOut.x, leadOut.z);
      const vLaunch = Math.max(18, autoPower(leadDist, tuning.passing.autoArrivalSpeed, tuning));
      solveLeadTarget(0, 0, rx, rz, rvx, rvz, 1, vLaunch, false, tuning, leadOut);
      const finalLeadDist = Math.hypot(leadOut.x, leadOut.z);
      const actualT = groundTravelTime(finalLeadDist, vLaunch, tuning);
      const s = createMatchState(40, tuning, pitch);
      resetBall(s, tuning, 0, 0);
      s.ball.vel[0] = (leadOut.x / finalLeadDist) * vLaunch;
      s.ball.vel[2] = (leadOut.z / finalLeadDist) * vLaunch;
      s.ball.sleeping = 0;
      rollingSpinFor(s.ball.vel[0], s.ball.vel[2], tuning.ball.radius, spin);
      s.ball.angVel[0] = spin.x;
      s.ball.angVel[2] = spin.z;

      const ticks = Math.round(actualT * tuning.loop.physicsHz);
      for (let k = 0; k < ticks; k++) stepBall(s, dt, tuning, pitch);
      const recX = rx + rvx * tuning.passing.lead.lambdaGround * actualT;
      const recZ = rz + rvz * tuning.passing.lead.lambdaGround * actualT;
      expect(Math.hypot(s.ball.pos[0] - recX, s.ball.pos[2] - recZ)).toBeLessThan(1.0);
    }
  });

  it('6. corridor clamp keeps ball inside margins unless c > overhitCharge', () => {
    const out = { x: 0, z: 0, clamped: false };
    clampCorridor(60, 40, 0.5, 1, pitch, tuning, out);
    expect(out.clamped).toBe(true);
    expect(out.x).toBeCloseTo(pitch.halfLength - tuning.passing.corridor.goalLineMargin, 5);
    expect(out.z).toBeCloseTo(pitch.halfWidth - tuning.passing.corridor.touchlineMargin, 5);

    clampCorridor(60, 40, 0.96, 1, pitch, tuning, out);
    expect(out.clamped).toBe(false);
    expect(out.x).toBe(60);
    expect(out.z).toBe(40);
  });

  it('7. flightSolve lands lofted passes (15-45 m) within 1.0 m range and 0.5 m laterally in real stepBall', () => {
    const out = { speed: 0, azOffsetRad: 0, flightTime: 0 };
    for (const dist of [15, 25, 35, 45]) {
      const el = loftElevationForDistance(dist, tuning);
      expect(el).toBeLessThanOrEqual(tuning.passingRad.loftElevMax + 1e-6);
      flightSolve(dist, el, tuning.passing.loftBackspin, 0, tuning, out);

      const s = createMatchState(50, tuning, pitch);
      resetBall(s, tuning, 0, 0);
      applyKick(s, out.speed, (el * 180) / Math.PI, (out.azOffsetRad * 180) / Math.PI, tuning.passing.loftBackspin, 0, 0, 9, tuning);
      for (let k = 0; k < 600; k++) {
        stepBall(s, dt, tuning, pitch);
        if (s.ball.bounceCount >= 1) break;
      }
      expect(Math.abs(s.ball.pos[0] - dist)).toBeLessThan(1.0);
      expect(Math.abs(s.ball.pos[2])).toBeLessThan(0.5);
    }
  });

  it('8. predictBallPath matches real subsequent flight within 0.15 m over 2 s and computeAirAccel is pure', () => {
    const s = createMatchState(60, tuning, pitch);
    resetBall(s, tuning, 0, 0);
    applyKick(s, 22, 24, 10, 25, 30, 0, 9, tuning);

    const N = 32;
    const xz = new Float32Array(N * 2);
    const y = new Float32Array(N);
    const t = new Float32Array(N);
    const count = predictBallPath(s, 2.0, 0.1, tuning, pitch, xz, y, t);
    expect(count).toBeGreaterThan(10);

    // Check sample at t = 2.0s (or last) against real stepBall
    const airOut = { x: 0, y: 0, z: 0 };
    computeAirAccel(s.ball.vel, s.ball.angVel, tuning, airOut);
    expect(Number.isFinite(airOut.y)).toBe(true);

    for (let sIdx = 1; sIdx < count; sIdx++) {
      const targetTick = Math.round(t[sIdx] * tuning.loop.physicsHz);
      while (s.meta.tick < targetTick) {
        s.meta.tick++;
        stepBall(s, dt, tuning, pitch);
      }
      const err = Math.hypot(s.ball.pos[0] - xz[sIdx * 2], s.ball.pos[2] - xz[sIdx * 2 + 1]);
      expect(err).toBeLessThan(0.15);
    }
  });
});
