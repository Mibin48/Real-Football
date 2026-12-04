// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, TACKLE_STATES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { stepAutoSwitch } from '../src/sim/defending.js';
import { EVENT_TYPES, drainEvents } from '../src/sim/events.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('autoSwitch', () => {
  it('switches to lower-ETA teammate when opponent possesses, respects hysteresis & lock, and zeroes old inputs', () => {
    const s = createMatchState(21, tuning, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, -20, 0, 0);
    setPlayerPos(s, 8, 0, 0, 0);
    setPlayerPos(s, 14, 1, 0, 0);
    s.ball.pos[0] = 1;
    s.ball.pos[2] = 0;
    s.ball.possessor = 14;
    s.inputs.moveX[0] = 0.8;
    s.meta.tick = 100;
    syncPrevTransforms(s);

    stepAutoSwitch(s, tuning);
    expect(s.players.controlledBy[8]).toBe(0);
    expect(s.players.controlledBy[9]).toBe(-1);
    expect(s.inputs.moveX[0]).toBe(0);

    let switched = false;
    drainEvents(s, (e) => {
      if (e.type === EVENT_TYPES.PLAYER_SWITCHED) switched = true;
    });
    expect(switched).toBe(true);

    // Lock prevents immediate switch back
    setPlayerPos(s, 9, 0.8, 0, 0);
    setPlayerPos(s, 8, -20, 0, 0);
    s.meta.tick = 110;
    stepAutoSwitch(s, tuning);
    expect(s.players.controlledBy[8]).toBe(0);
  });

  it('does not switch during WINDUP/SLIDE or when disabled', () => {
    const s = createMatchState(22, tuning, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    s.players.tackleState[9] = TACKLE_STATES.SLIDE;
    setPlayerPos(s, 9, -20, 0, 0);
    setPlayerPos(s, 8, 0, 0, 0);
    s.ball.pos[0] = 1;
    s.ball.possessor = 14;
    s.meta.tick = 200;

    stepAutoSwitch(s, tuning);
    expect(s.players.controlledBy[9]).toBe(0);

    s.players.tackleState[9] = TACKLE_STATES.NONE;
    const disabledTuning = loadTuning({
      ...tuning,
      defending: { ...tuning.defending, autoSwitch: { ...tuning.defending.autoSwitch, enabled: false } },
    });
    stepAutoSwitch(s, disabledTuning);
    expect(s.players.controlledBy[9]).toBe(0);
  });
});
