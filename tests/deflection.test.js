// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { stepBallControl } from '../src/sim/ballControl.js';
import { drainEvents, EVENT_TYPES, TOUCH_TYPES } from '../src/sim/events.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('deflection', () => {
  it('applies restitution + carry formula and cooldown prevents double hits within 0.25 s', () => {
    const s = createMatchState(1, tuning, pitch);
    parkPlayers(s, pitch);
    const idx = 9;
    setPlayerPos(s, idx, 0, 0, 0);
    s.players.rotY[idx] = TEAM_A_FACING_Y; // facing +x
    s.players.vel[idx * 3 + 2] = 4.0; // moving +z

    // Ball coming into player's back (-x) at 10 m/s
    s.ball.pos[0] = -0.25;
    s.ball.pos[1] = 0.8;
    s.ball.pos[2] = 0;
    s.ball.prevPos[0] = -0.5;
    s.ball.prevPos[1] = 0.8;
    s.ball.prevPos[2] = 0;
    s.ball.vel[0] = 10;
    s.ball.vel[1] = 0;
    s.ball.vel[2] = 0;
    s.ball.contact = 0;
    s.ball.sleeping = 0;

    stepBallControl(s, dt, tuning, pitch);

    let deflectCount = 0;
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DEFLECT) deflectCount++;
    });
    expect(deflectCount).toBe(1);
    expect(s.ball.vel[0]).toBeLessThan(0); // bounced back (-x)
    expect(s.ball.vel[2]).toBeGreaterThan(0); // carry from +z player vel
    expect(s.players.deflectCooldown[idx]).toBeCloseTo(tuning.ballControl.deflectCooldown, 4);

    // Immediate second check within cooldown does not deflect again
    s.ball.vel[0] = 10;
    stepBallControl(s, dt, tuning, pitch);
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DEFLECT) deflectCount++;
    });
    expect(deflectCount).toBe(1);
  });

  it('dribbler own ball is never deflected by its possessor', () => {
    const s = createMatchState(2, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    s.ball.possessor = 9;
    s.ball.pos[0] = 0.1;
    s.ball.pos[1] = 0.2;
    s.ball.pos[2] = 0;
    s.ball.vel[0] = -2;
    syncPrevTransforms(s);

    let deflects = 0;
    for (let k = 0; k < 30; k++) {
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DEFLECT) deflects++;
      });
    }
    expect(deflects).toBe(0);
  });

  it('energy sanity: KE after <= KE before + carry term', () => {
    const s = createMatchState(3, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y; // facing +x, ball hits back (-x)
    s.players.vel[9 * 3] = 0;
    s.players.vel[9 * 3 + 2] = 0;

    s.ball.pos[0] = -0.3;
    s.ball.pos[1] = 0.8;
    s.ball.pos[2] = 0;
    s.ball.prevPos[0] = -0.5;
    s.ball.prevPos[1] = 0.8;
    s.ball.prevPos[2] = 0;
    s.ball.vel[0] = 18;
    s.ball.vel[1] = 0;
    s.ball.vel[2] = 0;

    const spdBefore = Math.hypot(s.ball.vel[0], s.ball.vel[1], s.ball.vel[2]);
    stepBallControl(s, dt, tuning, pitch);
    const spdAfter = Math.hypot(s.ball.vel[0], s.ball.vel[1], s.ball.vel[2]);
    expect(spdAfter * spdAfter).toBeLessThanOrEqual(spdBefore * spdBefore + 1e-6);
  });
});
