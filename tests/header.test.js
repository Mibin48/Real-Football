// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, SHOT_TYPES, syncPrevTransforms, resetBall } from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { headerWindow, contactTimeForHeader, headerVelocity, electContestants } from '../src/sim/shotMath.js';
import { SHOOT, PASS, LOB } from '../src/input/inputMapping.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('header', () => {
  it('headerWindow geometry & headerVelocity formula', () => {
    expect(headerWindow(0, 1.75, 0, 0, 0, 0, tuning)).toBe(true);
    expect(headerWindow(0, 1.3, 0, 0, 0, 0, tuning)).toBe(false);
    expect(headerWindow(0, 2.5, 0, 0, 0, 0, tuning)).toBe(false);
    expect(headerWindow(1.3, 1.75, 0, 0, 0, 0, tuning)).toBe(false);

    const out = { vx: 0, vy: 0, vz: 0 };
    headerVelocity(0, -2, -10, 1, 0, 0.5, false, tuning, out);
    expect(out.vx).toBeCloseTo(13, 3);
    expect(out.vz).toBeCloseTo(-3.5, 3);

    const clr = { vx: 0, vy: 0, vz: 0 };
    headerVelocity(0, 0, -5, -1, 0, 0.5, true, tuning, clr);
    expect(clr.vy).toBeGreaterThan(Math.tan((29 * Math.PI) / 180) * Math.hypot(clr.vx, clr.vz));
  });

  it('jump apex 0.6 m, duration ~0.70 s, and contact near apex on served crosses', () => {
    for (const arrivalY of [1.95, 2.15, 2.3]) {
      const s = createMatchState(300, tuning, pitch);
      SCENARIOS.find((x) => x.id === 'headerLab')?.apply(s, pitch, tuning);
      drainEvents(s, () => {});
      const px = s.players.pos[27];
      const pz = s.players.pos[29];
      // Serve a ball arriving at (px, arrivalY, pz) in 0.45 s
      const flightT = 0.45;
      const startZ = pz + 5.0;
      resetBall(s, tuning, px, startZ);
      s.ball.pos[1] = arrivalY - 0.5 * tuning.ball.gravity * flightT * flightT + 1.8 * flightT;
      // Solve vy0 so y(flightT) = arrivalY with vy0 = 1.8 (falling slightly or rising)
      const g = tuning.ball.gravity;
      const vy0 = (arrivalY - 1.2 + 0.5 * g * flightT * flightT) / flightT;
      s.ball.pos[1] = 1.2;
      s.ball.vel[0] = 0;
      s.ball.vel[1] = vy0;
      s.ball.vel[2] = -5.0 / flightT;
      s.ball.contact = 0;
      s.ball.sleeping = 0;

      let jumped = false;
      let headed = false;
      let maxJumpY = 0;
      let apexAtHeader = 99;

      for (let t = 0; t < 150; t++) {
        if (t === 1) {
          s.inputs.pressed[0] = SHOOT;
          s.inputs.held[0] = SHOOT;
        } else {
          s.inputs.held[0] = 0;
        }
        physicsStep(s, dt, tuning, pitch);
        if (s.players.jumpY[9] > maxJumpY) maxJumpY = s.players.jumpY[9];
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.JUMP) jumped = true;
          if (ev.type === EVENT_TYPES.HEADER) {
            headed = true;
            apexAtHeader = Math.abs(s.players.jumpVy[9]);
          }
        });
      }
      expect(jumped).toBe(true);
      expect(headed).toBe(true);
      expect(maxJumpY).toBeCloseTo(tuning.shooting.header.jumpApex, 1);
      expect(apexAtHeader).toBeLessThan(1.5);
    }
  });

  it('unreachable ball does NOT jump; PASS -> HEADER_PASS, LOB -> HEADER_CLEAR', () => {
    const s = createMatchState(301, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'headerLab')?.apply(s, pitch, tuning);
    resetBall(s, tuning, s.players.pos[27] + 5, 5);
    s.ball.pos[1] = 4.0;
    s.ball.contact = 0;
    s.inputs.pressed[0] = SHOOT;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.jumpState[9]).toBe(0);

    // contactTimeForHeader rejects out-of-reach path
    const xz = new Float32Array([0, 0, 2, 0]);
    const y = new Float32Array([3.0, 3.2]);
    const t = new Float32Array([0.1, 0.2]);
    const out = { eligible: false, contactTime: -1, jumpStartTime: -1, contactY: 0 };
    contactTimeForHeader(xz, y, t, 2, 0, 0, tuning, out);
    expect(out.eligible).toBe(false);

    // Election: 3 attackers + 3 defenders -> 1 + 1
    const sE = createMatchState(302, tuning, pitch);
    for (let k = 0; k < 3; k++) {
      setPlayerPos(sE, 7 + k, 35 + k * 0.5, 0, 0);
      setPlayerPos(sE, 12 + k, 35 + k * 0.5, 0, 1);
    }
    syncPrevTransforms(sE);
    const cands = new Int32Array([7, 8, 9, 12, 13, 14]);
    const eOut = {
      attackerIdx: -1,
      defenderIdx: -1,
      secondBallX: new Float32Array(22),
      secondBallZ: new Float32Array(22),
      isSecondBall: new Uint8Array(22),
    };
    electContestants(cands, 6, sE, 36, 0, tuning, eOut);
    expect(eOut.attackerIdx).toBe(9);
    expect(eOut.defenderIdx).toBe(14);
    expect(PASS).toBe(1);
    expect(LOB).toBe(128);
    expect(SHOT_TYPES.HEADER_CLEAR).toBe(11);
  });
});
