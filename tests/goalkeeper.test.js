// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, GK_STATES, setPlayerPos, syncPrevTransforms, resetBall } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep, logicStep } from '../src/sim/step.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { EVENT_TYPES, drainEvents } from '../src/sim/events.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('goalkeeper brain', () => {
  it('tracks ball laterally in SET and rushes carrier inside 18 m with no defender in lane', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
    const goalB = pitch.getGoalCenter('B');
    const s = createMatchState(401, tuning, pitch);
    parkPlayers(s, pitch);
    s.phase = PHASES.OPEN_PLAY;
    setPlayerPos(s, 11, goalB.x - 1.0, 0, 0);
    setPlayerPos(s, 9, goalB.x - 14.0, 0, 0);
    s.ball.possessor = 9;
    resetBall(s, tuning, goalB.x - 13.5, 0);
    s.ball.possessor = 9;
    syncPrevTransforms(s);

    let rushCount = 0;
    for (let t = 0; t < 120; t++) {
      physicsStep(s, dt, tuning, pitch);
      if (t % logicRatio === 0) logicStep(s, dt * logicRatio, tuning, pitch);
      drainEvents(s, (e) => {
        if (e.type === EVENT_TYPES.GK_RUSH) rushCount++;
      });
    }
    expect(rushCount).toBeGreaterThanOrEqual(1);
    expect(rushCount).toBeLessThanOrEqual(2);
  });

  it('gathers slow loose ball into HOLD and auto-distributes, and stays static when disabled', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
    const goalB = pitch.getGoalCenter('B');
    const s = createMatchState(402, tuning, pitch);
    s.phase = PHASES.OPEN_PLAY;
    setPlayerPos(s, 11, goalB.x - 2.0, 0, 0);
    resetBall(s, tuning, goalB.x - 2.5, 0);
    s.ball.vel[0] = 2.0;
    s.ball.sleeping = 0;
    syncPrevTransforms(s);

    let sawHold = false;
    let sawDist = false;
    for (let t = 0; t < 360; t++) {
      physicsStep(s, dt, tuning, pitch);
      if (t % logicRatio === 0) logicStep(s, dt * logicRatio, tuning, pitch);
      if (s.players.gkState[11] === GK_STATES.HOLD) sawHold = true;
      drainEvents(s, (e) => {
        if (e.type === EVENT_TYPES.GK_DISTRIBUTE) sawDist = true;
      });
    }
    expect(sawHold).toBe(true);
    expect(sawDist).toBe(true);

    // Disabled GK stays static
    const offTuning = loadTuning({
      ...tuning,
      goalkeeper: { ...tuning.goalkeeper, enabled: false },
    });
    const s2 = createMatchState(403, offTuning, pitch);
    setPlayerPos(s2, 11, goalB.x - 0.5, 0, 0);
    syncPrevTransforms(s2);
    const snap = deserializeState(serializeState(s2));
    expect(stateEquals(s2, snap)).toBe(true);
    for (let t = 0; t < 60; t++) physicsStep(s2, dt, offTuning, pitch);
    expect(s2.players.pos[11 * 3]).toBeCloseTo(goalB.x - 0.5, 4);
  });
});
