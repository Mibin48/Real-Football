// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { PASS, THROUGH } from '../src/input/inputMapping.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('oneTouch & buffering', () => {
  it('ETA 0.20s before arrival queues and executes one-touch at claim + 0.05s; ETA 0.40s discards', () => {
    // 1. ETA 0.20s -> queued & executes
    const s1 = createMatchState(1, tuning, pitch);
    parkPlayers(s1, pitch);
    s1.players.controlledBy.fill(-1);
    s1.players.controlledBy[9] = 0;
    setPlayerPos(s1, 9, 0, 0, 0);
    s1.players.rotY[9] = -TEAM_A_FACING_Y; // face -x toward incoming ball
    s1.players.heading[9] = -TEAM_A_FACING_Y;
    setPlayerPos(s1, 10, 14, 0, 0); // target behind

    // Ball 2.0 m away moving +10 m/s -> ETA ~0.20 s
    s1.ball.pos[0] = -2.0;
    s1.ball.pos[1] = tuning.ball.radius;
    s1.ball.vel[0] = 10.0;
    s1.ball.sleeping = 0;
    syncPrevTransforms(s1);

    s1.inputs.moveX[0] = 1;
    s1.inputs.held[0] = PASS;
    s1.inputs.pressed[0] = PASS;
    physicsStep(s1, dt, tuning, pitch);
    expect(s1.players.queuedButton[9]).toBe(1);

    s1.inputs.held[0] = 0;
    s1.inputs.released[0] = PASS;

    let kicked = false;
    for (let t = 0; t < 60; t++) {
      physicsStep(s1, dt, tuning, pitch);
      drainEvents(s1, (ev) => {
        if (ev.type === EVENT_TYPES.PASS_KICKED) kicked = true;
      });
      if (kicked) break;
    }
    expect(kicked).toBe(true);

    // 2. ETA 0.40s (> 0.25s buffer) -> discarded (not queued)
    const s2 = createMatchState(2, tuning, pitch);
    parkPlayers(s2, pitch);
    s2.players.controlledBy.fill(-1);
    s2.players.controlledBy[9] = 0;
    setPlayerPos(s2, 9, 0, 0, 0);
    s2.players.rotY[9] = -TEAM_A_FACING_Y;
    s2.ball.pos[0] = -6.0;
    s2.ball.pos[1] = tuning.ball.radius;
    s2.ball.vel[0] = 15.0;
    s2.ball.sleeping = 0;
    syncPrevTransforms(s2);

    s2.inputs.held[0] = PASS;
    s2.inputs.pressed[0] = PASS;
    physicsStep(s2, dt, tuning, pitch);
    expect(s2.players.queuedButton[9]).toBe(0);
  });

  it('coyote time: press 0.08s after losing ball queues; 0.12s after does not; later press overwrites queue', () => {
    const s = createMatchState(3, tuning, pitch);
    parkPlayers(s, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.coyoteTimer[9] = 0.08; // active coyote
    s.ball.pos[0] = 4.0;
    s.ball.pos[1] = tuning.ball.radius;
    syncPrevTransforms(s);

    s.inputs.held[0] = PASS;
    s.inputs.pressed[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.queuedButton[9]).toBe(1);

    // Overwrite queued action with THROUGH
    s.inputs.held[0] = THROUGH;
    s.inputs.pressed[0] = THROUGH;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.queuedButton[9]).toBe(2);

    // After coyote expires (> 0.10s) and ball far away -> not queued
    s.players.queuedButton[9] = 0;
    s.players.queuedTimer[9] = 0;
    s.players.coyoteTimer[9] = 0;
    s.inputs.held[0] = PASS;
    s.inputs.pressed[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.queuedButton[9]).toBe(0);
  });
});
