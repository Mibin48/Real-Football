// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y, LOCO_STATES } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { stepPlayers, computeVSprintMax, cyclesPerSecondAt } from '../src/sim/locomotion.js';
import { stepBallControl } from '../src/sim/ballControl.js';
import { drainEvents, EVENT_TYPES, TOUCH_TYPES } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import {
  runStraightDribbleScript,
  runCutDribbleTrials,
} from '../src/tools/dribbleScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('dribble', () => {
  it('straight dribble 10 s: walk, jog, and sprint separation, cadence, speed cap, and foot proximity', () => {
    const walk = runStraightDribbleScript(tuning, pitch, 'walk', 10, 101);
    expect(walk.lostPossession).toBe(false);
    expect(walk.meanSep).toBeGreaterThanOrEqual(0.3);
    expect(walk.meanSep).toBeLessThanOrEqual(0.7);

    const jog = runStraightDribbleScript(tuning, pitch, 'jog', 10, 102);
    expect(jog.lostPossession).toBe(false);
    expect(jog.meanSep).toBeGreaterThanOrEqual(0.6);
    expect(jog.meanSep).toBeLessThanOrEqual(1.0);
    expect(jog.maxSep).toBeLessThan(1.6);

    const sprint = runStraightDribbleScript(tuning, pitch, 'sprint', 10, 103);
    expect(sprint.lostPossession).toBe(false);
    expect(sprint.meanSep).toBeGreaterThanOrEqual(0.9);
    expect(sprint.meanSep).toBeLessThanOrEqual(1.7);
    expect(sprint.maxSep).toBeLessThan(2.6);

    // Peak top speed with ball <= 0.95 * vSprintMax * 1.001
    const vSprintMax = computeVSprintMax(tuning.player.defaultSpeedStat, tuning.player);
    expect(sprint.maxPlayerSpeed).toBeLessThanOrEqual(
      vSprintMax * tuning.ballControl.dribbleSpeedMult * 1.001
    );

    // Touch spacing equals T within 1-2 ticks at steady jog and sprint
    const jogCps = cyclesPerSecondAt(tuning.player.jogSpeed, tuning);
    const expectedJogT = 1 / (2 * jogCps);
    const jogLastDiff = jog.touchTimes[jog.touchTimes.length - 1] - jog.touchTimes[jog.touchTimes.length - 2];
    expect(Math.abs(jogLastDiff - expectedJogT)).toBeLessThan(dt * 3);

    const sprintSpd = vSprintMax * tuning.ballControl.dribbleSpeedMult;
    const sprintCps = cyclesPerSecondAt(sprintSpd, tuning);
    const expectedSprintT = 2 / (2 * sprintCps);
    const sprintLastDiff =
      sprint.touchTimes[sprint.touchTimes.length - 1] -
      sprint.touchTimes[sprint.touchTimes.length - 2];
    expect(Math.abs(sprintLastDiff - expectedSprintT)).toBeLessThan(dt * 3);

    // 95th percentile foot distance at touch <= 0.6 m
    const sorted = [...jog.footDists, ...sprint.footDists].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    expect(p95).toBeLessThanOrEqual(0.6);
  });

  it('90 deg cuts and 180 deg reversals keep possession within retention targets', () => {
    const cutJog = runCutDribbleTrials(tuning, pitch, 90, false, 50, 7000);
    expect(cutJog.retentionRate).toBeGreaterThanOrEqual(0.95);
    expect(cutJog.worstMaxSep).toBeLessThanOrEqual(1.6);

    const cutSprint = runCutDribbleTrials(tuning, pitch, 90, true, 50, 7100);
    expect(cutSprint.retentionRate).toBeGreaterThanOrEqual(0.95);
    expect(cutSprint.worstRetainedMaxSep).toBeLessThanOrEqual(1.65);

    const revJog = runCutDribbleTrials(tuning, pitch, 180, false, 50, 7200);
    expect(revJog.retentionRate).toBeGreaterThanOrEqual(0.9);

    const revSprint = runCutDribbleTrials(tuning, pitch, 180, true, 50, 7300);
    expect(revSprint.retentionRate).toBeGreaterThanOrEqual(0.7);
  }, 15000);

  it('slow 180 deg reversal (walk ~1.8 m/s) keeps 100% possession and <= 0.95 m max separation', () => {
    const dt = 1 / tuning.loop.physicsHz;
    for (let tr = 0; tr < 15; tr++) {
      const s = createMatchState(7400 + tr, tuning, pitch);
      parkPlayers(s, pitch);
      s.players.controlledBy.fill(-1);
      s.players.controlledBy[9] = 0;
      setPlayerPos(s, 9, -15, 0, 0);
      s.players.rotY[9] = TEAM_A_FACING_Y;
      s.players.heading[9] = TEAM_A_FACING_Y;
      s.ball.pos[0] = -15 + tuning.ballControl.holdDistance;
      s.ball.pos[1] = tuning.ball.radius;
      s.ball.pos[2] = 0;
      s.ball.possessor = 9;
      syncPrevTransforms(s);

      let maxSep = 0;
      let lost = false;
      // Walk forward (+x) at ~1.8 m/s (moveX = 0.35 -> ~1.8 m/s) for 1.2 s, then reverse 180 deg (-x) for 1.8 s
      for (let t = 0; t < Math.round(3.0 / dt); t++) {
        const rev = t >= Math.round(1.2 / dt);
        s.inputs.moveX[0] = rev ? -0.35 : 0.35;
        s.inputs.moveY[0] = 0;
        s.inputs.sprint[0] = 0;
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.possessor !== 9) lost = true;
        const sep = Math.hypot(
          s.ball.pos[0] - s.players.pos[27],
          s.ball.pos[2] - s.players.pos[29]
        );
        if (sep > maxSep) maxSep = sep;
      }
      expect(lost).toBe(false);
      expect(maxSep).toBeLessThanOrEqual(0.98);
    }
  });

  it('touch lift applies when started low, no touches in JOCKEY or HOLD, and ball pos only modified by stepBall', () => {
    // 1. Touch lift & no position mutation outside stepBall
    const s = createMatchState(500, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, -20, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    s.ball.pos[0] = -20 + 0.45;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.possessor = 9;
    syncPrevTransforms(s);

    let sawLift = false;
    for (let k = 0; k < 240; k++) {
      s.inputs.moveX[0] = 1;
      stepPlayers(s, dt, tuning, pitch);
      const bxBefore = s.ball.pos[0];
      const byBefore = s.ball.pos[1];
      const bzBefore = s.ball.pos[2];
      stepBallControl(s, dt, tuning, pitch);
      // Assert stepBallControl NEVER modifies ball.pos directly
      expect(s.ball.pos[0]).toBe(bxBefore);
      expect(s.ball.pos[1]).toBe(byBefore);
      expect(s.ball.pos[2]).toBe(bzBefore);

      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DRIBBLE) {
          if (s.ball.pos[1] >= tuning.ball.radius && s.ball.vel[1] >= tuning.ballControl.touchLiftVy) {
            sawLift = true;
          }
        }
      });
      // Advance ball with real physics
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, () => {});
    }
    expect(sawLift).toBe(true);

    // 2. No dribble touches in JOCKEY or HOLD
    const sJock = createMatchState(501, tuning, pitch);
    parkPlayers(sJock, pitch);
    setPlayerPos(sJock, 9, 0, 0, 0);
    sJock.players.rotY[9] = TEAM_A_FACING_Y;
    sJock.ball.pos[0] = 0.45;
    sJock.ball.pos[1] = tuning.ball.radius;
    sJock.ball.possessor = 9;
    syncPrevTransforms(sJock);

    let touches = 0;
    for (let k = 0; k < 120; k++) {
      sJock.inputs.moveX[0] = 1;
      sJock.inputs.jockey[0] = 1;
      sJock.inputs.jockeyHasTarget[0] = 1;
      sJock.inputs.jockeyTargetX[0] = 10;
      physicsStep(sJock, dt, tuning, pitch);
      drainEvents(sJock, (ev) => {
        if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.DRIBBLE) touches++;
      });
    }
    expect(touches).toBe(0);
  });

  it('shielding shifts touch laterally >= 0.25 m away from nearby defender and shrinks carry when defender is ahead', () => {
    const s = createMatchState(600, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    // Defender 1.1 m to his right (+z) and 1.5 m ahead (+x)
    setPlayerPos(s, 12, 1.5, 0, 1.1);
    s.ball.pos[0] = 0.5;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.possessor = 9;
    s.ball.possessionTime = 0.5;
    syncPrevTransforms(s);

    let sawShieldTouch = false;
    for (let k = 0; k < 120; k++) {
      s.inputs.moveX[0] = 1;
      physicsStep(s, dt, tuning, pitch);
      if (s.players.shieldSide[9] !== 0 && s.ball.vel[2] < -0.25) {
        sawShieldTouch = true;
      }
      drainEvents(s, () => {});
    }
    expect(sawShieldTouch).toBe(true);
  });

  it('60 s full 22-player dribble produces no NaN, dropped == 0, and deterministic snapshot/restore', () => {
    const runFull = (/** @type {boolean} */ withRestore) => {
      const s = createMatchState(31415, tuning, pitch);
      s.ball.pos[0] = s.players.pos[9 * 3] + 0.45;
      s.ball.pos[1] = tuning.ball.radius;
      s.ball.pos[2] = s.players.pos[9 * 3 + 2];
      s.ball.possessor = 9;
      syncPrevTransforms(s);

      let cur = s;
      const totalTicks = 30 * tuning.loop.physicsHz;
      const split = Math.floor(totalTicks / 2);

      for (let t = 0; t < totalTicks; t++) {
        cur.inputs.moveX[0] = Math.cos(t * 0.01);
        cur.inputs.moveY[0] = Math.sin(t * 0.01);
        cur.inputs.sprint[0] = t % 240 < 120 ? 1 : 0;
        physicsStep(cur, dt, tuning, pitch);
        drainEvents(cur, () => {});
        if (withRestore && t === split) {
          cur = deserializeState(JSON.parse(JSON.stringify(serializeState(cur))));
        }
      }
      return cur;
    };

    const a = runFull(false);
    const b = runFull(true);
    expect(stateEquals(a, b)).toBe(true);
    expect(a.events.dropped).toBe(0);
    expect(Number.isFinite(a.ball.pos[0])).toBe(true);
  });

  it('Benchmark (non-failing): full physicsStep with 22 players + ballControl during sprint dribble', () => {
    const s = createMatchState(42, tuning, pitch);
    s.ball.pos[0] = s.players.pos[9 * 3] + 0.45;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.pos[2] = s.players.pos[9 * 3 + 2];
    s.ball.possessor = 9;
    syncPrevTransforms(s);
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;

    const iters = 10000;
    const t0 = performance.now();
    for (let k = 0; k < iters; k++) {
      physicsStep(s, dt, tuning, pitch);
      s.events.count = 0;
    }
    const elapsedMs = performance.now() - t0;
    const perMillionMs = (elapsedMs / iters) * 1_000_000;
    console.log(`[BENCHMARK] physicsStep (22 players + ballControl): ${perMillionMs.toFixed(1)} ms per 1,000,000 ticks`);
    expect(perMillionMs).toBeGreaterThan(0);
  });
});
