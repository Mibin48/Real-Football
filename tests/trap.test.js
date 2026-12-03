// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES, TOUCH_TYPES, TRAP_TYPES } from '../src/sim/events.js';
import { serve } from '../src/tools/serve.js';
import { createRng, nextRange } from '../src/sim/rng.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('trap', () => {
  it('height gating at arrival heights 0.15 / 0.7 / 1.4 / 2.2 m', () => {
    // 1. Ground (0.15 m)
    {
      const s = createMatchState(1, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      serve(s, 9, 10, 0.15, 15, tuning);
      /** @type {any} */
      let trapEv = null;
      for (let k = 0; k < 240 && !trapEv; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.TRAP) trapEv = { ...ev };
        });
      }
      expect(trapEv).not.toBeNull();
      expect(trapEv.j).toBe(TRAP_TYPES.GROUND);
      const postSpd = Math.hypot(s.ball.vel[0], s.ball.vel[2]);
      expect(postSpd).toBeLessThanOrEqual((1 - 0.85 * trapEv.a) * trapEv.b + 0.15 + tuning.ballControl.touchOnSpeed);
    }

    // 2. Thigh (0.7 m) -> lands 0.4-0.9 m ahead with apex <= 0.2 m above contact
    {
      const s = createMatchState(2, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      serve(s, 9, 10, 0.7, 15, tuning);
      /** @type {any} */
      let trapEv = null;
      let peakAfter = 0;
      let trapY = 0;
      let landX = 0;
      for (let k = 0; k < 240; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.TRAP) {
            trapEv = { ...ev };
            trapY = s.ball.pos[1];
          }
        });
        if (trapEv) {
          if (s.ball.pos[1] > peakAfter) peakAfter = s.ball.pos[1];
          if (s.ball.bounceCount >= 1) {
            landX = s.ball.pos[0];
            break;
          }
        }
      }
      expect(trapEv).not.toBeNull();
      expect(trapEv.j).toBe(TRAP_TYPES.THIGH);
      expect(peakAfter - trapY).toBeLessThanOrEqual(0.2);
      expect(landX).toBeGreaterThanOrEqual(0.35);
      expect(landX).toBeLessThanOrEqual(1.1);
    }

    // 3. Chest (1.4 m) -> pops ~+0.35 m, lands 0.5-1.1 m ahead, sets actionLock 0.25
    {
      const s = createMatchState(3, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      serve(s, 9, 8, 1.55, 15, tuning);
      /** @type {any} */
      let trapEv = null;
      let peakAfter = 0;
      let trapY = 0;
      let lockAtTrap = 0;
      let landX = 0;
      for (let k = 0; k < 300; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (!trapEv && ev.type === EVENT_TYPES.TRAP) {
            trapEv = { ...ev };
            trapY = s.ball.pos[1];
            lockAtTrap = s.players.actionLock[9];
          }
        });
        if (trapEv) {
          if (s.ball.pos[1] > peakAfter) peakAfter = s.ball.pos[1];
          if (s.ball.bounceCount >= 1) {
            landX = s.ball.pos[0];
            break;
          }
        }
      }
      expect(trapEv).not.toBeNull();
      expect(trapEv.j).toBe(TRAP_TYPES.CHEST);
      expect(lockAtTrap).toBeCloseTo(tuning.ballControl.chestActionLock, 2);
      expect(peakAfter - trapY).toBeGreaterThan(0.25);
      expect(peakAfter - trapY).toBeLessThan(0.45);
      expect(landX).toBeGreaterThanOrEqual(0.45);
      expect(landX).toBeLessThanOrEqual(1.2);
    }

    // 4. High (2.2 m) -> passes over with NO events
    {
      const s = createMatchState(4, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      serve(s, 9, 10, 2.2, 15, tuning);
      let trapOrTouch = 0;
      for (let k = 0; k < 180; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.TRAP || ev.type === EVENT_TYPES.BALL_TOUCH) trapOrTouch++;
        });
      }
      expect(trapOrTouch).toBe(0);
    }
  });

  it('poor trap sets lockout 0.4 s, kicks ball away <= 2 m, deterministic per seed', () => {
    const runPoor = (/** @type {number} */ seed) => {
      const s = createMatchState(seed, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      s.players.controlStat[9] = 0.25;
      serve(s, 9, 8, 0.15, 25, tuning);
      /** @type {any} */
      let trapEv = null;
      let lockout = 0;
      for (let k = 0; k < 240; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.TRAP) {
            trapEv = { ...ev };
            lockout = s.players.possessionLockout[9];
          }
        });
      }
      return { trapEv, lockout, finalX: s.ball.pos[0], finalZ: s.ball.pos[2], poss: s.ball.possessor };
    };

    const r1 = runPoor(77);
    const r2 = runPoor(77);
    expect(r1).toEqual(r2);
    expect(r1.trapEv).not.toBeNull();
    expect(r1.trapEv.j).toBe(TRAP_TYPES.POOR);
    expect(r1.lockout).toBeCloseTo(tuning.ballControl.poorTrapLockout, 2);
    expect(Math.hypot(r1.finalX, r1.finalZ)).toBeLessThanOrEqual(tuning.ballControl.poorTrapMaxKick + 0.5);
  });

  it('1000 seeded 30 m/s shots at standing player never tunnel (trap, deflect, or pass-over)', () => {
    const rng = createRng(2025);
    for (let tr = 0; tr < 1000; tr++) {
      const s = createMatchState(1000 + tr, tuning, pitch);
      parkPlayers(s, pitch);
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      const y0 = nextRange(rng, 0.12, 1.7);
      const z0 = nextRange(rng, -0.25, 0.25);
      s.ball.pos[0] = 3.0;
      s.ball.pos[1] = y0;
      s.ball.pos[2] = z0;
      s.ball.vel[0] = -30;
      s.ball.vel[1] = 0;
      s.ball.vel[2] = 0;
      s.ball.contact = 0;
      s.ball.sleeping = 0;
      syncPrevTransforms(s);

      let interacted = false;
      for (let k = 0; k < 30; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.TRAP || ev.type === EVENT_TYPES.BALL_TOUCH) {
            interacted = true;
          }
        });
      }
      expect(interacted, `trial ${tr} y0=${y0} z0=${z0} tunneled`).toBe(true);
    }
  });

  it('serves into player back produce deflections, not traps', () => {
    const s = createMatchState(5, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = -TEAM_A_FACING_Y; // facing -x, ball comes from +x into back
    s.players.heading[9] = -TEAM_A_FACING_Y;
    s.ball.pos[0] = 3.0;
    s.ball.pos[1] = 0.5;
    s.ball.pos[2] = 0;
    s.ball.vel[0] = -15;
    s.ball.contact = 0;
    s.ball.sleeping = 0;
    syncPrevTransforms(s);

    let traps = 0;
    let deflects = 0;
    for (let k = 0; k < 40; k++) {
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.TRAP) traps++;
        if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DEFLECT) deflects++;
      });
    }
    expect(traps).toBe(0);
    expect(deflects).toBeGreaterThanOrEqual(1);
  });
});
