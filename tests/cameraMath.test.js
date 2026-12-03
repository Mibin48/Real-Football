// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import {
  stepSpring,
  computeFocus,
  applyLeash,
  computeLookAhead,
  computeTargetDistance,
  clampTrackedBounds,
  cameraPositionFor,
} from '../src/camera/cameraMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const camCfg = tuning.camera;

describe('cameraMath', () => {
  it('stepSpring converges without overshoot > 0.1% from rest and respects maxSpeed', () => {
    const s = { x: 0, v: 0 };
    const target = 10;
    let maxSeen = 0;
    for (let i = 0; i < 300; i++) {
      stepSpring(s, target, 4.0, 1 / 60, 0);
      if (s.x > maxSeen) maxSeen = s.x;
    }
    expect(s.x).toBeCloseTo(target, 4);
    expect(maxSeen).toBeLessThanOrEqual(target * 1.001);

    const capped = { x: 0, v: 0 };
    stepSpring(capped, 100, 10.0, 1 / 60, 5.0);
    expect(Math.abs(capped.v)).toBeLessThanOrEqual(5.0 + 1e-9);
  });

  it('stepSpring is frame-rate independent across 30, 60, and 144 fps within 1%', () => {
    const runAtFps = (/** @type {number} */ fps) => {
      const s = { x: 0, v: 0 };
      const steps = fps * 2;
      const dt = 2 / steps;
      for (let i = 0; i < steps; i++) {
        const target = 15 * ((i + 1) / steps);
        stepSpring(s, target, camCfg.omegaPosX, dt, 0);
      }
      return s.x;
    };

    const x30 = runAtFps(30);
    const x60 = runAtFps(60);
    const x144 = runAtFps(144);

    expect(Math.abs(x30 - x144) / x144).toBeLessThan(0.01);
    expect(Math.abs(x60 - x144) / x144).toBeLessThan(0.01);
  });

  it('applyLeash ignores movement inside deadRadius and pulls to exact deadRadius outside', () => {
    const out = { x: 0, y: 0, z: 0 };
    applyLeash({ x: 0, z: 0 }, { x: 2, z: 1 }, camCfg.deadRadius, out);
    expect(out.x).toBe(0);
    expect(out.z).toBe(0);

    const focus = { x: 10, z: 6 };
    applyLeash({ x: 0, z: 0 }, focus, camCfg.deadRadius, out);
    const dist = Math.hypot(focus.x - out.x, focus.z - out.z);
    expect(Math.abs(dist - camCfg.deadRadius)).toBeLessThan(1e-6);
  });

  it('computeFocus weights ball, possessor, and outfield centroid excluding GKs', () => {
    const players = {
      count: 22,
      pos: new Float64Array(66),
    };
    // Put all outfield players far away (> centroidRadius) so centroid falls back to ball
    for (let i = 0; i < 22; i++) {
      players.pos[i * 3] = 100;
      players.pos[i * 3 + 2] = 100;
    }
    // Put GK (0) right at ball; should be excluded from centroid
    players.pos[0] = 5;
    players.pos[2] = 5;

    const out = { x: 0, y: 0, z: 0 };
    computeFocus({ x: 0, z: 0 }, players, -1, pitch, camCfg, out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });

    // Put possessor (index 9) 10 m away on X (within centroidRadius, so also shifts centroid)
    // Test possessor weight with centroid isolated by putting possessor at (10, 0) and another player at (-10, 0) so centroid = 0
    players.pos[9 * 3] = 10;
    players.pos[9 * 3 + 2] = 0;
    players.pos[10 * 3] = -10;
    players.pos[10 * 3 + 2] = 0;

    computeFocus({ x: 0, z: 0 }, players, 9, pitch, camCfg, out);
    // 0.65 * 0 + 0.20 * 10 + 0.15 * 0 = 2.0
    expect(out.x).toBeCloseTo(2.0, 6);
    expect(out.y).toBe(0);
    expect(out.z).toBeCloseTo(0, 6);

    // Controlled followMode uses anchorPos when lastTouchPlayer < 0
    computeFocus({ x: 15, z: -4 }, players, -1, pitch, camCfg, out, 'controlled');
    expect(out.x).toBeGreaterThan(0);
    expect(out.z).toBeCloseTo(-4 * 0.85, 5);
  });

  it('computeLookAhead handles possession, thirds, max clamp, and smooth sign blend', () => {
    const blend = { b: 0 };
    expect(
      computeLookAhead(
        { ballPos: { x: 30, z: 0 }, ballVel: { x: 10, z: 0 }, lastTouchTeam: -1 },
        blend,
        1.0,
        pitch,
        camCfg
      )
    ).toBe(0);

    // Side A in attacking third -> positive lookAhead
    blend.b = 1;
    const laA = computeLookAhead(
      { ballPos: { x: 40, z: 0 }, ballVel: { x: 12, z: 0 }, lastTouchTeam: 0 },
      blend,
      0.1,
      pitch,
      camCfg
    );
    expect(laA).toBeGreaterThan(0);
    expect(laA).toBeLessThanOrEqual(camCfg.lookAheadMax);

    // Side B in attacking third (-x) -> negative lookAhead
    blend.b = -1;
    const laB = computeLookAhead(
      { ballPos: { x: -40, z: 0 }, ballVel: { x: -12, z: 0 }, lastTouchTeam: 1 },
      blend,
      0.1,
      pitch,
      camCfg
    );
    expect(laB).toBeLessThan(0);
    expect(Math.abs(laB)).toBeLessThanOrEqual(camCfg.lookAheadMax);

    // Defensive third -> 0 attackProgress, 0 speed -> 0 lookAhead
    blend.b = 1;
    const laDef = computeLookAhead(
      { ballPos: { x: -30, z: 0 }, ballVel: { x: 0, z: 0 }, lastTouchTeam: 0 },
      blend,
      0.1,
      pitch,
      camCfg
    );
    expect(laDef).toBe(0);

    // Smooth blend from 0 -> +1: ~50% at 0.6 s, complete at 1.2 s
    blend.b = 0;
    computeLookAhead(
      { ballPos: { x: 40, z: 0 }, ballVel: { x: 0, z: 0 }, lastTouchTeam: 0 },
      blend,
      0.6,
      pitch,
      camCfg
    );
    expect(blend.b).toBeCloseTo(0.5, 5);
    computeLookAhead(
      { ballPos: { x: 40, z: 0 }, ballVel: { x: 0, z: 0 }, lastTouchTeam: 0 },
      blend,
      0.6,
      pitch,
      camCfg
    );
    expect(blend.b).toBeCloseTo(1.0, 5);
  });

  it('computeTargetDistance clamps to bounds, zooms in when slow/isolated, and adds fastBallExtra', () => {
    const players = { count: 22, pos: new Float64Array(66) };
    // Put 2 outfield players 40 m apart within spread radius (30 m of ball at 0)
    for (let i = 0; i < 22; i++) {
      players.pos[i * 3] = 200;
      players.pos[i * 3 + 2] = 200;
    }
    players.pos[1 * 3] = -25;
    players.pos[1 * 3 + 2] = 0;
    players.pos[2 * 3] = 25;
    players.pos[2 * 3 + 2] = 0;

    const dSpread = computeTargetDistance({ x: 0, z: 0 }, 10, players, pitch, camCfg);
    expect(dSpread).toBeGreaterThanOrEqual(camCfg.baseDistance);
    expect(dSpread).toBeLessThanOrEqual(camCfg.maxDistance);

    // Fast ball adds fastBallExtra (still <= maxDistance)
    const dFast = computeTargetDistance({ x: 0, z: 0 }, 25, players, pitch, camCfg);
    expect(dFast).toBeLessThanOrEqual(camCfg.maxDistance);
    expect(dFast).toBeGreaterThanOrEqual(dSpread);

    // Slow ball with <3 close players and no wide spread zooms in, respecting minDistance
    players.pos[1 * 3] = 200;
    players.pos[2 * 3] = 200;
    const dSlow = computeTargetDistance({ x: 0, z: 0 }, 0.5, players, pitch, camCfg);
    expect(dSlow).toBeGreaterThanOrEqual(camCfg.minDistance);
    expect(dSlow).toBeLessThan(camCfg.baseDistance);
  });

  it('clampTrackedBounds and cameraPositionFor respect bounds and pitch angle', () => {
    const out = { x: 0, y: 0, z: 0 };
    clampTrackedBounds({ x: 999, z: -999 }, pitch, camCfg, out);
    expect(out.x).toBe(pitch.halfLength + camCfg.edgeMargin);
    expect(out.z).toBe(-pitch.halfWidth);

    cameraPositionFor({ x: 10, z: 10 }, 40, 30, out);
    expect(out.x).toBe(10);
    expect(out.y).toBeCloseTo(20, 5);
    expect(out.z).toBeCloseTo(3 - 40 * Math.cos(Math.PI / 6), 5);
  });

  it('PitchGeometry.getPenaltyArcPoints returns exterior arc points at penaltyArcRadius and mirrors B from A', () => {
    const ptsA = pitch.getPenaltyArcPoints('A', 24);
    const ptsB = pitch.getPenaltyArcPoints('B', 24);
    const spotA = pitch.getPenaltySpot('A');
    const spotB = pitch.getPenaltySpot('B');

    expect(ptsA.length).toBe(25);
    expect(ptsB.length).toBe(25);

    for (let i = 0; i < ptsA.length; i++) {
      const distA = Math.hypot(ptsA[i].x - spotA.x, ptsA[i].z - spotA.z);
      const distB = Math.hypot(ptsB[i].x - spotB.x, ptsB[i].z - spotB.z);
      expect(distA).toBeCloseTo(tuning.pitch.penaltyArcRadius, 5);
      expect(distB).toBeCloseTo(tuning.pitch.penaltyArcRadius, 5);

      // Interior points (strictly between endpoints) must be outside penalty box
      if (i > 0 && i < ptsA.length - 1) {
        expect(pitch.isInsidePenaltyBox(ptsA[i], 'A')).toBe(false);
        expect(pitch.isInsidePenaltyBox(ptsB[i], 'B')).toBe(false);
      }

      // Side B mirrors Side A (-x, -z)
      expect(ptsB[i].x).toBeCloseTo(-ptsA[i].x, 6);
      expect(ptsB[i].z).toBeCloseTo(-ptsA[i].z, 6);
    }
  });
});
