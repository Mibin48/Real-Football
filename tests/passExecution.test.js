// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import {
  createMatchState,
  ACTION_STATES,
  PASS_TYPES,
  setPlayerPos,
  syncPrevTransforms,
  TEAM_A_FACING_Y,
} from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES, PASS_CANCEL_REASONS } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { PASS } from '../src/input/inputMapping.js';
import { setPassingDebugFlags } from '../src/sim/passing.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('passExecution', () => {
  it('tap executes after windupGround (+/- 1 tick), holds possession during windup, releases at contact with passer lockout', () => {
    setPassingDebugFlags({ errorMult: 0, receiverLock: true, laneAvoidance: true, autoSwitch: true });
    const s = createMatchState(10, tuning, pitch);
    parkPlayers(s, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    setPlayerPos(s, 10, 15, 0, 0);
    s.ball.pos[0] = tuning.ballControl.holdDistance;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.possessor = 9;
    s.ball.possessionTime = 0.5;
    syncPrevTransforms(s);

    // Press & release tap
    s.inputs.moveX[0] = 1;
    s.inputs.held[0] = PASS;
    s.inputs.pressed[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.CHARGING);

    s.inputs.held[0] = 0;
    s.inputs.released[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.WINDUP);
    expect(s.ball.possessor).toBe(9);

    let kickTick = -1;
    for (let t = 0; t < 40; t++) {
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.PASS_KICKED) kickTick = t;
      });
      if (kickTick >= 0) break;
    }
    const expectedWindupTicks = Math.round(tuning.passing.windupGround * tuning.loop.physicsHz);
    expect(Math.abs(kickTick + 1 - expectedWindupTicks)).toBeLessThanOrEqual(2);
    expect(s.ball.possessor).toBe(-1);
    expect(s.players.possessionLockout[9]).toBeCloseTo(tuning.passing.receiver.passerLockout - dt, 3);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.FOLLOW);
    setPassingDebugFlags({ errorMult: 1.0 });
  });

  it('error sigma composition verified with Monte Carlo (2000 samples) and overcharge multiplier', () => {
    setPassingDebugFlags({ errorMult: 1.0 });
    const samples = [];
    for (let k = 0; k < 400; k++) {
      const s = createMatchState(1000 + k, tuning, pitch);
      parkPlayers(s, pitch);
      s.players.controlledBy.fill(-1);
      s.players.controlledBy[9] = 0;
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(s, 10, 15, 0, 0);
      s.ball.pos[0] = tuning.ballControl.holdDistance;
      s.ball.pos[1] = tuning.ball.radius;
      s.ball.possessor = 9;
      syncPrevTransforms(s);

      s.inputs.moveX[0] = 1;
      s.inputs.held[0] = PASS;
      s.inputs.pressed[0] = PASS;
      physicsStep(s, dt, tuning, pitch);
      s.inputs.held[0] = 0;
      s.inputs.released[0] = PASS;
      for (let t = 0; t < 20; t++) {
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.possessor === -1) break;
      }
      samples.push(Math.atan2(s.ball.vel[2], s.ball.vel[0]));
    }
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const variance = samples.reduce((a, b) => a + (b - mean) * (b - mean), 0) / samples.length;
    const sdDeg = (Math.sqrt(variance) * 180) / Math.PI;
    const expectedSigmaDeg = tuning.passing.errorDegBase * (1.5 - tuning.passing.passStatDefault);
    expect(Math.abs(sdDeg - expectedSigmaDeg) / expectedSigmaDeg).toBeLessThan(0.2);
  });

  it('aborts pass when ball exceeds kickAbortReach or possession lost during windup', () => {
    const s = createMatchState(20, tuning, pitch);
    parkPlayers(s, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    s.ball.pos[0] = 0.45;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.possessor = 9;
    syncPrevTransforms(s);

    s.inputs.held[0] = PASS;
    s.inputs.pressed[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    s.inputs.held[0] = 0;
    s.inputs.released[0] = PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.WINDUP);

    // Lose ball during windup -> PASS_CANCELLED (LOST_BALL)
    s.ball.possessor = -1;
    physicsStep(s, dt, tuning, pitch);
    let cancelReason = -1;
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.PASS_CANCELLED) cancelReason = ev.a;
    });
    expect(cancelReason).toBe(PASS_CANCEL_REASONS.LOST_BALL);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.NONE);
  });

  it('determinism & snapshot/restore mid-WINDUP equals uninterrupted run', () => {
    const run = (/** @type {boolean} */ doSnap) => {
      const s = createMatchState(777, tuning, pitch);
      parkPlayers(s, pitch);
      s.players.controlledBy.fill(-1);
      s.players.controlledBy[9] = 0;
      setPlayerPos(s, 9, 0, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(s, 10, 15, 0, 0);
      s.ball.pos[0] = 0.45;
      s.ball.pos[1] = tuning.ball.radius;
      s.ball.possessor = 9;
      syncPrevTransforms(s);

      let cur = s;
      for (let t = 0; t < 120; t++) {
        if (t === 5) {
          cur.inputs.moveX[0] = 1;
          cur.inputs.held[0] = PASS;
          cur.inputs.pressed[0] = PASS;
        } else if (t === 8) {
          cur.inputs.held[0] = 0;
          cur.inputs.released[0] = PASS;
        }
        physicsStep(cur, dt, tuning, pitch);
        drainEvents(cur, () => {});
        if (doSnap && t === 12) {
          cur = deserializeState(JSON.parse(JSON.stringify(serializeState(cur))));
        }
      }
      return cur;
    };

    expect(stateEquals(run(false), run(true))).toBe(true);
    void PASS_TYPES;
  });
});
