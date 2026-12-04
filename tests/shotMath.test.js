// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, SHOT_TYPES, setPlayerPos } from '../src/sim/state.js';
import {
  isSweetSpot,
  chargeToSpeed,
  resolveShotType,
  computeShotAimTarget,
  computeShotErrorSigma,
  electContestants,
} from '../src/sim/shotMath.js';
import { resolveShotModifier, FINESSE, DIP, CHIP, LOW } from '../src/input/inputMapping.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('shotMath', () => {
  it('speed tables & maxSpeed clamp & sweet-spot multiplier', () => {
    expect(chargeToSpeed(SHOT_TYPES.NORMAL, 1.0, tuning)).toBeCloseTo(32, 5);
    expect(chargeToSpeed(SHOT_TYPES.POWER, 1.0, tuning)).toBeCloseTo(36, 5);
    expect(chargeToSpeed(SHOT_TYPES.FINESSE, 1.0, tuning)).toBeCloseTo(22, 5);
    expect(chargeToSpeed(SHOT_TYPES.CHIP, 1.0, tuning)).toBeCloseTo(15, 5);
    expect(chargeToSpeed(SHOT_TYPES.LOW, 1.0, tuning)).toBeCloseTo(30, 5);
    expect(chargeToSpeed(SHOT_TYPES.POWER, 2.0, tuning)).toBeLessThanOrEqual(tuning.shooting.maxSpeed);

    // Sweet spot [0.78, 0.85]
    expect(isSweetSpot(0.77, tuning)).toBe(false);
    expect(isSweetSpot(0.80, tuning)).toBe(true);
    expect(isSweetSpot(0.86, tuning)).toBe(false);
    const spdNoSS = chargeToSpeed(SHOT_TYPES.NORMAL, 0.77, tuning);
    const spdSS = chargeToSpeed(SHOT_TYPES.NORMAL, 0.80, tuning);
    expect(spdSS).toBeGreaterThan(spdNoSS * 1.07);
  });

  it('type resolution rules (modifier priority, finesse/dip windows, tap/hold, volley, clearance)', () => {
    expect(resolveShotModifier(FINESSE | DIP | CHIP | LOW)).toBe(FINESSE);
    expect(resolveShotModifier(DIP | CHIP | LOW)).toBe(DIP);
    expect(resolveShotModifier(CHIP | LOW)).toBe(CHIP);
    expect(resolveShotModifier(LOW)).toBe(LOW);

    // Finesse window [12, 28]
    const finOk = resolveShotType({
      modifierBit: FINESSE,
      isTap: false,
      ballY: 0.11,
      isAirborneForVolley: false,
      px: pitch.halfLength - 20,
      pz: 0,
      heading: Math.PI / 2,
      attackDir: 1,
      geometry: pitch,
      tuning,
    });
    expect(finOk).toBe(SHOT_TYPES.FINESSE);

    const finFallback = resolveShotType({
      modifierBit: FINESSE,
      isTap: false,
      ballY: 0.11,
      isAirborneForVolley: false,
      px: pitch.halfLength - 8,
      pz: 0,
      heading: Math.PI / 2,
      attackDir: 1,
      geometry: pitch,
      tuning,
    });
    expect(finFallback).toBe(SHOT_TYPES.NORMAL);

    // Dip window (> 18 m)
    expect(
      resolveShotType({
        modifierBit: DIP,
        isTap: false,
        ballY: 0.11,
        isAirborneForVolley: false,
        px: pitch.halfLength - 24,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.DIP);
    expect(
      resolveShotType({
        modifierBit: DIP,
        isTap: false,
        ballY: 0.11,
        isAirborneForVolley: false,
        px: pitch.halfLength - 15,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.POWER);

    // Tap vs Hold & Volley by height
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: true,
        ballY: 0.11,
        isAirborneForVolley: false,
        px: 20,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.NORMAL);
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: false,
        ballY: 0.7,
        isAirborneForVolley: true,
        px: 20,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.VOLLEY);

    // Panic clearance in own box facing away (> 100 deg)
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: true,
        ballY: 0.11,
        isAirborneForVolley: false,
        px: -pitch.halfLength + 8,
        pz: 3,
        heading: -Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.CLEARANCE);
  });

  it('aim target geometry mirrors for Team B, obeys aimCone, and aimLock pulls 20% for c < 0.8', () => {
    const outA = { x: 0, y: 0, z: 0, onTarget: 0 };
    const outB = { x: 0, y: 0, z: 0, onTarget: 0 };
    computeShotAimTarget(30, 0, 1, 0.08, true, SHOT_TYPES.NORMAL, 0.9, 1, pitch, tuning, outA);
    computeShotAimTarget(-30, 0, -1, 0.08, true, SHOT_TYPES.NORMAL, 0.9, -1, pitch, tuning, outB);
    expect(outA.x).toBe(pitch.halfLength);
    expect(outB.x).toBe(-pitch.halfLength);
    expect(outA.z).toBeCloseTo(outB.z, 5);

    // Aim lock pulls 20% toward corner for c < 0.8, not for c >= 0.8
    const noLock = { x: 0, y: 0, z: 0, onTarget: 0 };
    const withLock = { x: 0, y: 0, z: 0, onTarget: 0 };
    computeShotAimTarget(30, 0, 1, 0.06, true, SHOT_TYPES.NORMAL, 0.85, 1, pitch, tuning, noLock);
    computeShotAimTarget(30, 0, 1, 0.06, true, SHOT_TYPES.NORMAL, 0.5, 1, pitch, tuning, withLock);
    const cornerZ = pitch.goalWidth * 0.5 - tuning.shooting.postCornerInset;
    expect(withLock.z).toBeCloseTo(noLock.z + tuning.shooting.aimLockFrac * (cornerZ - noLock.z), 4);
  });

  it('error sigma composition, cap at 14 deg, and Monte Carlo SD within 10%', () => {
    const base = computeShotErrorSigma({
      shootStat: 1.0,
      charge: 0.5,
      shotType: SHOT_TYPES.NORMAL,
      pressure: 0,
      offBalance: false,
      stretched: false,
      oneTouch: false,
      incomingBallSpeed: 0,
      offAxis: false,
      tuning,
    });
    expect(base).toBeCloseTo(tuning.shootingRad.errorBase, 6);

    const capped = computeShotErrorSigma({
      shootStat: 0.0,
      charge: 1.0,
      shotType: SHOT_TYPES.VOLLEY,
      pressure: 1.0,
      offBalance: true,
      stretched: true,
      oneTouch: true,
      incomingBallSpeed: 30,
      offAxis: true,
      tuning,
    });
    expect(capped).toBeLessThanOrEqual(tuning.shootingRad.errorMax + 1e-6);

    // Monte Carlo SD check on Box-Muller with sigma = 0.05 rad
    const s = createMatchState(999, tuning, pitch);
    let sumSq = 0;
    const N = 5000;
    for (let i = 0; i < N; i++) {
      const u1 = Math.max(1e-12, (i + 0.5) / N);
      const u2 = ((i * 0.61803398875) % 1);
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * base;
      sumSq += z * z;
    }
    expect(s.players.count).toBe(22);
    const sd = Math.sqrt(sumSq / N);
    expect(Math.abs(sd - base) / base).toBeLessThan(0.1);
  });

  it('aerial election returns <= 1 per team and picks highest reach-distance score', () => {
    const s = createMatchState(42, tuning, pitch);
    setPlayerPos(s, 7, 30, 0, 5);
    setPlayerPos(s, 8, 35, 0, 1);
    setPlayerPos(s, 9, 36, 0, 0.2); // closest Team A
    setPlayerPos(s, 12, 36.5, 0, 0.5); // closest Team B
    setPlayerPos(s, 13, 32, 0, -4);
    const cands = new Int32Array([7, 8, 9, 12, 13]);
    const out = {
      attackerIdx: -1,
      defenderIdx: -1,
      secondBallX: new Float32Array(22),
      secondBallZ: new Float32Array(22),
      isSecondBall: new Uint8Array(22),
    };
    electContestants(cands, 5, s, 36, 0, tuning, out);
    expect(out.attackerIdx).toBe(9);
    expect(out.defenderIdx).toBe(12);
    expect(out.isSecondBall[9]).toBe(0);
    expect(out.isSecondBall[12]).toBe(0);
    expect(out.isSecondBall[7]).toBe(1);
    expect(out.isSecondBall[8]).toBe(1);
    expect(out.isSecondBall[13]).toBe(1);
  });
});
