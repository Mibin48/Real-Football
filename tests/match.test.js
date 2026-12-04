// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, RESTART_KINDS, GK_STATES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { physicsStep, logicStep } from '../src/sim/step.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { runMatchScript } from '../src/tools/matchScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('match state machine', () => {
  it('transitions PRE_MATCH -> KICKOFF -> OPEN_PLAY and advances clock only in live play', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(101, tuning, pitch);
    s.match.enabled = 1;
    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.KICKOFF);
    expect(s.clock.gameSeconds).toBe(0);

    // Auto-execute kickoff after autoTimer (8.0s for human team)
    const sAfter = runMatchScript(tuning, pitch, 9.0, { seed: 101 });
    expect(sAfter.phase).toBe(PHASES.OPEN_PLAY);
    expect(sAfter.clock.gameSeconds).toBeGreaterThan(0);
  });

  it('handles ball over touchline -> OUT_OF_BOUNDS freeze -> THROW_IN -> live, and snapshot determinism', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(202, tuning, pitch);
    s.match.enabled = 1;
    s.phase = PHASES.OPEN_PLAY;
    s.match.live = 1;
    s.match.clockRunning = 1;
    s.ball.lastTouchTeam = 0;
    s.ball.pos[0] = 10;
    s.ball.pos[2] = pitch.halfWidth + 0.5;
    syncPrevTransforms(s);

    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.OUT_OF_BOUNDS);
    expect(s.match.restartKind).toBe(RESTART_KINDS.THROW_IN);
    expect(s.match.restartTeam).toBe(1);

    // Mid-freeze snapshot determinism
    const snap = deserializeState(serializeState(s));
    for (let t = 0; t < 120; t++) {
      physicsStep(s, dt, tuning, pitch);
      physicsStep(snap, dt, tuning, pitch);
    }
    expect(stateEquals(s, snap)).toBe(true);
    expect(s.phase).toBe(PHASES.THROW_IN);
  });

  it('handles half-time flip and full-time freeze', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(303, tuning, pitch);
    s.match.enabled = 1;
    s.phase = PHASES.OPEN_PLAY;
    s.match.live = 1;
    s.match.clockRunning = 1;
    s.clock.gameSeconds = 2705;
    s.match.noThreatTimer = 8.5;
    setPlayerPos(s, 9, 0, 0, 0);
    s.ball.pos[0] = 0;
    syncPrevTransforms(s);

    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.HALF_TIME);

    for (let t = 0; t < 400; t++) {
      physicsStep(s, dt, tuning, pitch);
      if (t % 4 === 0) logicStep(s, dt * 4, tuning, pitch);
    }
    expect(s.match.half).toBe(2);
    expect(s.match.flip).toBe(1);

    // Full time
    s.phase = PHASES.OPEN_PLAY;
    s.match.live = 1;
    s.match.clockRunning = 1;
    s.clock.gameSeconds = 5405;
    s.match.noThreatTimer = 8.5;
    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.FULL_TIME);
    expect(s.match.clockRunning).toBe(0);

    // After FULL_TIME, players stop accepting movement/kick/pickup input
    s.players.controlledBy[9] = 0;
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;
    s.inputs.pressed[0] = 1 | 4;
    s.ball.pos[0] = s.players.pos[9 * 3];
    s.ball.pos[2] = s.players.pos[9 * 3 + 2];
    for (let t = 0; t < 60; t++) {
      physicsStep(s, dt, tuning, pitch);
    }
    expect(s.players.speed[9]).toBeLessThan(0.05);
    expect(s.ball.possessor).toBe(-1);
  });

  it('keeps GOAL_KICK taker (GK) in front of goal line and settles conceding GK on GOAL_SCORED', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(404, tuning, pitch);
    s.match.enabled = 1;
    s.phase = PHASES.OUT_OF_BOUNDS;
    s.match.restartKind = RESTART_KINDS.GOAL_KICK;
    s.match.restartTeam = 0;
    s.match.restartX = -pitch.halfLength + tuning.match.goalKick.ballXFromLine;
    s.match.restartZ = 0;
    s.match.freezeTimer = 0.01;
    // Simulate stale dive/intent before goal kick setup
    s.players.gkState[0] = GK_STATES.DIVE;
    s.players.intentX[0] = -1;
    physicsStep(s, dt, tuning, pitch);
    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.GOAL_KICK);
    expect(s.players.gkState[0]).toBe(GK_STATES.SET);

    // Human holds backward toward own goal; GK taker must stay in front of goal line
    s.inputs.moveX[0] = -1;
    s.inputs.sprint[0] = 1;
    for (let t = 0; t < 180; t++) {
      physicsStep(s, dt, tuning, pitch);
    }
    expect(s.players.pos[0]).toBeGreaterThanOrEqual(-pitch.halfLength + tuning.player.capsuleRadius - 1e-4);
  });

  it('settles conceding GK and credits/celebrates scoring outfield player on GOAL_SCORED', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(405, tuning, pitch);
    s.match.enabled = 1;
    s.phase = PHASES.OPEN_PLAY;
    s.match.deadBall = 0;
    s.match.live = 1;
    s.players.gkState[11] = GK_STATES.DIVE;
    s.players.jumpState[11] = 1;
    s.players.jumpY[11] = 0.8;
    setPlayerPos(s, 9, pitch.halfLength - 5, 0, 0);
    s.ball.lastTouchPlayer = 11;
    s.ball.lastTouchTeam = 1;
    s.ball.possessor = -1;
    s.ball.pos[0] = pitch.halfLength - 0.02;
    s.ball.pos[1] = 1.0;
    s.ball.pos[2] = 0;
    s.ball.vel[0] = 25;
    s.ball.sleeping = 0;
    syncPrevTransforms(s);

    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.GOAL_SCORED);
    expect(s.match.takerIndex).toBe(-1);
    expect(s.players.gkState[11]).toBe(GK_STATES.SET);
    expect(s.players.jumpState[11]).toBe(0);
    expect(s.players.restartRole[9]).toBe(5);
    expect(s.players.restartRole[11]).toBe(0);
  });
});
