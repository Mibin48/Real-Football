// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { stepBall } from '../src/sim/ballPhysics.js';
import { createRng, nextFloat } from '../src/sim/rng.js';
import {
  evaluateTouchDistance,
  computeTouchInterval,
  computeTrapQuality,
  computeThighTrapForwardSpeed,
  computeChestTrapPop,
  rollingSpinFor,
  solveTouch,
} from '../src/sim/dribbleMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('dribbleMath', () => {
  it('interpolates and clamps touchDistanceAnchors', () => {
    const anchors = tuning.ballControl.touchDistanceAnchors;
    expect(evaluateTouchDistance(-1, anchors)).toBeCloseTo(anchors[0][1], 6);
    expect(evaluateTouchDistance(0, anchors)).toBeCloseTo(anchors[0][1], 6);
    expect(evaluateTouchDistance(1.8, anchors)).toBeCloseTo(anchors[1][1], 6);
    expect(evaluateTouchDistance(3.5, anchors)).toBeCloseTo((anchors[1][1] + anchors[2][1]) * 0.5, 6);
    expect(evaluateTouchDistance(5.2, anchors)).toBeCloseTo(anchors[2][1], 6);
    expect(evaluateTouchDistance(8.4, anchors)).toBeCloseTo(anchors[3][1], 6);
    expect(evaluateTouchDistance(12.0, anchors)).toBeCloseTo(anchors[3][1], 6);
  });

  it('computes touch interval T for N=1 and N=2 clamped to [min, max]', () => {
    const tJog = computeTouchInterval(5.2, 1, tuning);
    expect(tJog).toBeGreaterThanOrEqual(tuning.ballControl.touchIntervalMin);
    expect(tJog).toBeLessThanOrEqual(tuning.ballControl.touchIntervalMax);

    const tSprint = computeTouchInterval(8.4, 2, tuning);
    expect(tSprint).toBeGreaterThan(tJog);
    expect(tSprint).toBeLessThanOrEqual(tuning.ballControl.touchIntervalMax);
  });

  it('solveTouch lands ball within 0.05 m of target at T when simulated with real stepBall (noise off)', () => {
    const speeds = [1.8, 3.0, 5.2, 7.0, 8.4];
    const out = { vx: 0, vz: 0, targetX: 0, targetZ: 0 };
    const spin = { x: 0, y: 0, z: 0 };

    for (const spd of speeds) {
      const nSteps = spd >= 7.1 ? 2 : 1;
      const T = computeTouchInterval(spd, nSteps, tuning);
      const D = evaluateTouchDistance(spd, tuning.ballControl.touchDistanceAnchors);
      const s = createMatchState(100, tuning, pitch);
      resetBall(s, tuning, D * 0.6, 0);

      // Use high controlStat / uncapped check via moderate D, or test real D
      solveTouch(
        {
          px: 0,
          pz: 0,
          pvx: spd,
          pvz: 0,
          predVx: spd,
          predVz: 0,
          bx: s.ball.pos[0],
          bz: s.ball.pos[2],
          dirX: 1,
          dirZ: 0,
          speed: spd,
          sprintMax: 8.4,
          jogSpeed: tuning.player.jogSpeed,
          controlStat: 0.75,
          D,
          shieldOffsetX: 0,
          shieldOffsetZ: 0,
          T,
          isTurn: false,
          turnAngle: 0,
          ballTuning: tuning.ball,
          bc: tuning.ballControl,
        },
        out
      );

      s.ball.vel[0] = out.vx;
      s.ball.vel[2] = out.vz;
      rollingSpinFor(out.vx, out.vz, tuning.ball.radius, spin);
      s.ball.angVel[0] = spin.x;
      s.ball.angVel[1] = spin.y;
      s.ball.angVel[2] = spin.z;
      s.ball.sleeping = 0;

      const ticks = Math.round(T * tuning.loop.physicsHz);
      for (let k = 0; k < ticks; k++) {
        stepBall(s, dt, tuning, pitch);
      }

      const err = Math.hypot(s.ball.pos[0] - out.targetX, s.ball.pos[2] - out.targetZ);
      expect(err, `speed=${spd}`).toBeLessThan(0.05);
    }
  });

  it('respects relative-speed cap on solveTouch', () => {
    const out = { vx: 0, vz: 0, targetX: 0, targetZ: 0 };
    solveTouch(
      {
        px: 0,
        pz: 0,
        pvx: 5.2,
        pvz: 0,
        predVx: 5.2,
        predVz: 0,
        bx: -5,
        bz: 0,
        dirX: 1,
        dirZ: 0,
        speed: 5.2,
        sprintMax: 8.4,
        jogSpeed: 5.2,
        controlStat: 0.75,
        D: 5.0,
        shieldOffsetX: 0,
        shieldOffsetZ: 0,
        T: 0.35,
        isTurn: false,
        turnAngle: 0,
        ballTuning: tuning.ball,
        bc: tuning.ballControl,
      },
      out
    );
    const relSpd = Math.hypot(out.vx - 5.2, out.vz);
    const expectedCap = tuning.ballControl.touchDeltaVJog * (1.15 - 0.25 * 0.75);
    expect(relSpd).toBeLessThanOrEqual(expectedCap + 1e-6);
  });

  it('computes trap quality q accurately with and without pressure', () => {
    const qNoPress = computeTrapQuality(0.75, 15, false, tuning.ballControl);
    expect(qNoPress).toBeCloseTo(0.525, 4);

    const qPress = computeTrapQuality(0.75, 15, true, tuning.ballControl);
    expect(qPress).toBeCloseTo(0.3675, 4);
  });

  it('rollingSpinFor gives zero contact slip against ballPhysics pure-roll for 8 seeded directions', () => {
    const rng = createRng(4242);
    const spin = { x: 0, y: 0, z: 0 };
    const r = tuning.ball.radius;

    for (let i = 0; i < 8; i++) {
      const ang = nextFloat(rng) * Math.PI * 2;
      const spd = 2 + nextFloat(rng) * 8;
      const vx = Math.sin(ang) * spd;
      const vz = Math.cos(ang) * spd;
      rollingSpinFor(vx, vz, r, spin);

      const vcx = vx + spin.z * r;
      const vcz = vz - spin.x * r;
      expect(Math.hypot(vcx, vcz)).toBeLessThan(1e-6);

      // Verify next stepBall tick causes no slip-friction spin reversal
      const s = createMatchState(50 + i, tuning, pitch);
      resetBall(s, tuning, 0, 0);
      s.ball.vel[0] = vx;
      s.ball.vel[2] = vz;
      s.ball.angVel[0] = spin.x;
      s.ball.angVel[1] = spin.y;
      s.ball.angVel[2] = spin.z;
      s.ball.sleeping = 0;
      stepBall(s, dt, tuning, pitch);
      // After 1 tick, contact slip only differs by rolling resistance (~0.015), not large Coulomb slip
      const postVcx = s.ball.vel[0] + s.ball.angVel[2] * r;
      const postVcz = s.ball.vel[2] - s.ball.angVel[0] * r;
      expect(Math.hypot(postVcx, postVcz)).toBeLessThan(0.02);
    }
  });

  it('thigh and chest trap helpers hit target forward distances within 5% when simulated', () => {
    const bc = tuning.ballControl;
    const g = tuning.ball.gravity;

    // Thigh trap: over flightTime = 2 * thighHopVy / g (ball returns to trap height 0.7 m)
    const thighFwd = computeThighTrapForwardSpeed(bc.thighDropDistance, bc.thighHopVy, g);
    const sThigh = createMatchState(10, tuning, pitch);
    resetBall(sThigh, tuning, 0, 0);
    sThigh.ball.pos[1] = 0.7;
    sThigh.ball.vel[0] = thighFwd;
    sThigh.ball.vel[1] = bc.thighHopVy;
    sThigh.ball.contact = 0;
    sThigh.ball.sleeping = 0;
    const thighTicks = Math.round(((2 * bc.thighHopVy) / g) * tuning.loop.physicsHz);
    for (let k = 0; k < thighTicks; k++) {
      stepBall(sThigh, dt, tuning, pitch);
    }
    expect(Math.abs(sThigh.ball.pos[0] - bc.thighDropDistance) / bc.thighDropDistance).toBeLessThan(0.05);

    // Chest trap
    const chestOut = { vy: 0, forwardSpeed: 0 };
    computeChestTrapPop(bc.chestPopHeight, bc.chestForward, g, chestOut);
    const sChest = createMatchState(11, tuning, pitch);
    resetBall(sChest, tuning, 0, 0);
    sChest.ball.pos[1] = 1.4;
    sChest.ball.vel[0] = chestOut.forwardSpeed;
    sChest.ball.vel[1] = chestOut.vy;
    sChest.ball.contact = 0;
    sChest.ball.sleeping = 0;
    let peakY = 0;
    for (let k = 0; k < 240; k++) {
      stepBall(sChest, dt, tuning, pitch);
      if (sChest.ball.pos[1] > peakY) peakY = sChest.ball.pos[1];
      if (sChest.ball.bounceCount >= 1) break;
    }
    expect(Math.abs(peakY - (1.4 + bc.chestPopHeight))).toBeLessThan(0.03);
  });
});
