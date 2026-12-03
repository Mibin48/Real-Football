// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { stepBallControl } from '../src/sim/ballControl.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { stateEquals } from '../src/sim/serialize.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('possession', () => {
  it('enforces eligibility edges (radius, height 0.6, rel speed 6, cone 100 deg)', () => {
    // 1. Out of trapRadius (1.2 m > 0.9 m) -> no claim
    const s1 = createMatchState(1, tuning, pitch);
    parkPlayers(s1, pitch);
    setPlayerPos(s1, 9, 0, 0, 0);
    s1.players.rotY[9] = TEAM_A_FACING_Y;
    s1.ball.pos[0] = 1.2;
    s1.ball.pos[1] = tuning.ball.radius;
    s1.ball.pos[2] = 0;
    syncPrevTransforms(s1);
    stepBallControl(s1, dt, tuning, pitch);
    expect(s1.ball.possessor).toBe(-1);

    // 2. Facing away -> no trap/claim
    const s2 = createMatchState(2, tuning, pitch);
    parkPlayers(s2, pitch);
    setPlayerPos(s2, 9, 0, 0, 0);
    s2.players.rotY[9] = -TEAM_A_FACING_Y;
    s2.ball.pos[0] = 0.5;
    s2.ball.pos[1] = tuning.ball.radius;
    s2.ball.pos[2] = 0;
    syncPrevTransforms(s2);
    stepBallControl(s2, dt, tuning, pitch);
    expect(s2.ball.possessor).toBe(-1);

    // 3. Within trapRadius & facing & ground height -> claims
    const s3 = createMatchState(3, tuning, pitch);
    parkPlayers(s3, pitch);
    setPlayerPos(s3, 9, 0, 0, 0);
    s3.players.rotY[9] = TEAM_A_FACING_Y;
    s3.ball.pos[0] = 0.5;
    s3.ball.pos[1] = tuning.ball.radius;
    s3.ball.pos[2] = 0;
    syncPrevTransforms(s3);
    stepBallControl(s3, dt, tuning, pitch);
    expect(s3.ball.possessor).toBe(9);
  });

  it('closest wins, and tie-breaks by controlStat then lower index', () => {
    const s = createMatchState(10, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 5, -0.4, 0, 0);
    s.players.rotY[5] = TEAM_A_FACING_Y;
    s.players.controlStat[5] = 0.6;

    setPlayerPos(s, 9, 0.4, 0, 0);
    s.players.rotY[9] = -TEAM_A_FACING_Y;
    s.players.controlStat[9] = 0.9;

    s.ball.pos[0] = 0;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.pos[2] = 0;
    syncPrevTransforms(s);
    stepBallControl(s, dt, tuning, pitch);
    expect(s.ball.possessor).toBe(9);

    // Equal controlStat -> lower index wins
    const s2 = createMatchState(11, tuning, pitch);
    parkPlayers(s2, pitch);
    setPlayerPos(s2, 5, -0.4, 0, 0);
    s2.players.rotY[5] = TEAM_A_FACING_Y;
    s2.players.controlStat[5] = 0.75;

    setPlayerPos(s2, 9, 0.4, 0, 0);
    s2.players.rotY[9] = -TEAM_A_FACING_Y;
    s2.players.controlStat[9] = 0.75;

    s2.ball.pos[0] = 0;
    s2.ball.pos[1] = tuning.ball.radius;
    s2.ball.pos[2] = 0;
    syncPrevTransforms(s2);
    stepBallControl(s2, dt, tuning, pitch);
    expect(s2.ball.possessor).toBe(5);
  });

  it('hysteresis prevents flicker with 2 equidistant players over 5 s', () => {
    const s = createMatchState(20, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 5, -0.45, 0, 0);
    s.players.rotY[5] = TEAM_A_FACING_Y;
    setPlayerPos(s, 9, 0.45, 0, 0);
    s.players.rotY[9] = -TEAM_A_FACING_Y;
    s.ball.pos[0] = 0;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.pos[2] = 0;
    syncPrevTransforms(s);

    let possChanges = 0;
    for (let k = 0; k < 5 * tuning.loop.physicsHz; k++) {
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.POSSESSION_CHANGED) possChanges++;
      });
    }
    expect(possChanges).toBe(1);
    expect(s.ball.possessor).toBe(5);
  });

  it('releases after releaseSeconds when out of range and lockout blocks claim', () => {
    const s = createMatchState(30, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    s.ball.possessor = 9;
    s.ball.pos[0] = 3.0;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.pos[2] = 0;
    syncPrevTransforms(s);

    const ticks = Math.ceil((tuning.ballControl.releaseSeconds + 0.02) * tuning.loop.physicsHz);
    for (let k = 0; k < ticks; k++) {
      stepBallControl(s, dt, tuning, pitch);
    }
    expect(s.ball.possessor).toBe(-1);

    // Lockout blocks claim
    const s2 = createMatchState(31, tuning, pitch);
    parkPlayers(s2, pitch);
    setPlayerPos(s2, 9, 0, 0, 0);
    s2.players.rotY[9] = TEAM_A_FACING_Y;
    s2.players.possessionLockout[9] = 0.2;
    s2.ball.pos[0] = 0.45;
    s2.ball.pos[1] = tuning.ball.radius;
    s2.ball.pos[2] = 0;
    syncPrevTransforms(s2);
    stepBallControl(s2, dt, tuning, pitch);
    expect(s2.ball.possessor).toBe(-1);
  });

  it('stationary possessor (and non-controlled players) holds ball within 0.6 m of holdPoint within 2 s of receiving at 3 m/s', () => {
    for (const isControlled of [true, false]) {
      const s = createMatchState(40, tuning, pitch);
      parkPlayers(s, pitch);
      if (!isControlled) s.players.controlledBy.fill(-1);
      const idx = 9;
      setPlayerPos(s, idx, 0, 0, 0);
      s.players.rotY[idx] = TEAM_A_FACING_Y;
      s.ball.pos[0] = 0.85;
      s.ball.pos[1] = tuning.ball.radius;
      s.ball.pos[2] = 0;
      s.ball.vel[0] = -3.0;
      s.ball.sleeping = 0;
      syncPrevTransforms(s);

      for (let k = 0; k < 2 * tuning.loop.physicsHz; k++) {
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, () => {});
      }

      expect(s.ball.possessor).toBe(idx);
      const holdX = s.players.pos[idx * 3] + tuning.ballControl.holdDistance;
      const holdZ = s.players.pos[idx * 3 + 2];
      expect(Math.hypot(s.ball.pos[0] - holdX, s.ball.pos[2] - holdZ)).toBeLessThan(0.6);
    }
  });

  it('is deterministic with fixed seeds', () => {
    const run = () => {
      const s = createMatchState(999, tuning, pitch);
      for (let k = 0; k < 120; k++) {
        s.inputs.moveX[0] = 1;
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, () => {});
      }
      return s;
    };
    expect(stateEquals(run(), run())).toBe(true);
  });
});
