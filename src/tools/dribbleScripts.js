// @ts-check
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../sim/state.js';
import { parkPlayers } from '../sim/scenarios.js';
import { physicsStep } from '../sim/step.js';
import { drainEvents, EVENT_TYPES, TOUCH_TYPES } from '../sim/events.js';
import { KNOCKON } from '../input/inputMapping.js';

/**
 * Run a straight dribble script from a stationary hold.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {'walk' | 'jog' | 'sprint'} mode
 * @param {number} [durationSeconds=10]
 * @param {number} [seed=12345]
 */
export function runStraightDribbleScript(tuning, geometry, mode, durationSeconds = 10, seed = 12345) {
  const state = createMatchState(seed, tuning, geometry);
  parkPlayers(state, geometry);
  const pIdx = 9;
  state.players.controlledBy.fill(-1);
  state.players.controlledBy[pIdx] = 0;
  setPlayerPos(state, pIdx, -30, 0, 0);
  state.players.rotY[pIdx] = TEAM_A_FACING_Y;
  state.players.heading[pIdx] = TEAM_A_FACING_Y;
  state.ball.pos[0] = -30 + tuning.ballControl.holdDistance;
  state.ball.pos[1] = tuning.ball.radius;
  state.ball.pos[2] = 0;
  state.ball.possessor = pIdx;
  syncPrevTransforms(state);

  const dt = 1 / tuning.loop.physicsHz;
  const totalTicks = Math.round(durationSeconds * tuning.loop.physicsHz);
  const settleTicks = Math.round(1.5 * tuning.loop.physicsHz);

  let sepSum = 0;
  let sepSamples = 0;
  let maxSep = 0;
  let minSep = Infinity;
  let lostPossession = false;
  let maxPlayerSpeed = 0;
  /** @type {number[]} */
  const touchTimes = [];
  /** @type {number[]} */
  const footDists = [];

  for (let t = 0; t < totalTicks; t++) {
    state.inputs.moveX[0] = mode === 'walk' ? 0.16 : 1.0;
    state.inputs.moveY[0] = 0;
    state.inputs.sprint[0] = mode === 'sprint' ? 1 : 0;

    physicsStep(state, dt, tuning, geometry);

    const px = state.players.pos[pIdx * 3];
    const pz = state.players.pos[pIdx * 3 + 2];
    const bx = state.ball.pos[0];
    const bz = state.ball.pos[2];
    const sep = Math.hypot(bx - px, bz - pz);
    const spd = state.players.speed[pIdx];
    if (spd > maxPlayerSpeed) maxPlayerSpeed = spd;

    if (t >= settleTicks) {
      sepSum += sep;
      sepSamples++;
      if (sep > maxSep) maxSep = sep;
      if (sep < minSep) minSep = sep;
      if (state.ball.possessor !== pIdx) lostPossession = true;
    }

    drainEvents(state, (ev) => {
      if (
        ev.type === EVENT_TYPES.BALL_TOUCH &&
        ev.i === pIdx &&
        (ev.b === TOUCH_TYPES.DRIBBLE || ev.b === TOUCH_TYPES.TURN)
      ) {
        touchTimes.push(state.meta.simTime);
        const fx = Math.sin(state.players.rotY[pIdx]);
        const fz = Math.cos(state.players.rotY[pIdx]);
        const footX = px + fx * 0.5;
        const footZ = pz + fz * 0.5;
        footDists.push(Math.hypot(bx - footX, bz - footZ));
      }
    });
  }

  return {
    meanSep: sepSamples > 0 ? sepSum / sepSamples : 0,
    maxSep,
    minSep,
    lostPossession,
    touchCount: touchTimes.length,
    touchTimes,
    footDists,
    maxPlayerSpeed,
  };
}

/**
 * Run N seeded cut/reversal trials at jog or sprint.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {number} turnDeg
 * @param {boolean} sprint
 * @param {number} trials
 * @param {number} [baseSeed=7000]
 */
export function runCutDribbleTrials(tuning, geometry, turnDeg, sprint, trials, baseSeed = 7000) {
  const dt = 1 / tuning.loop.physicsHz;
  const runUpTicks = Math.round(2.5 * tuning.loop.physicsHz);
  const afterTicks = Math.round(1.5 * tuning.loop.physicsHz);
  const rad = (turnDeg * Math.PI) / 180;
  const newDirX = Math.cos(rad);
  const newDirZ = Math.sin(rad);

  let kept = 0;
  let worstMaxSep = 0;
  let worstRetainedMaxSep = 0;

  for (let tr = 0; tr < trials; tr++) {
    const state = createMatchState(baseSeed + tr, tuning, geometry);
    parkPlayers(state, geometry);
    const pIdx = 9;
    state.players.controlledBy.fill(-1);
    state.players.controlledBy[pIdx] = 0;
    setPlayerPos(state, pIdx, -20, 0, 0);
    state.players.rotY[pIdx] = TEAM_A_FACING_Y;
    state.players.heading[pIdx] = TEAM_A_FACING_Y;
    state.ball.pos[0] = -20 + tuning.ballControl.holdDistance;
    state.ball.pos[1] = tuning.ball.radius;
    state.ball.pos[2] = 0;
    state.ball.possessor = pIdx;
    syncPrevTransforms(state);

    let maxSep = 0;
    for (let t = 0; t < runUpTicks + afterTicks; t++) {
      if (t < runUpTicks) {
        state.inputs.moveX[0] = 1;
        state.inputs.moveY[0] = 0;
      } else {
        state.inputs.moveX[0] = newDirX;
        state.inputs.moveY[0] = newDirZ;
      }
      state.inputs.sprint[0] = sprint ? 1 : 0;
      physicsStep(state, dt, tuning, geometry);
      drainEvents(state, () => {});

      if (t >= runUpTicks) {
        const sep = Math.hypot(
          state.ball.pos[0] - state.players.pos[pIdx * 3],
          state.ball.pos[2] - state.players.pos[pIdx * 3 + 2]
        );
        if (sep > maxSep) maxSep = sep;
      }
    }
    if (state.ball.possessor === pIdx) {
      kept++;
      if (maxSep > worstRetainedMaxSep) worstRetainedMaxSep = maxSep;
    }
    if (maxSep > worstMaxSep) worstMaxSep = maxSep;
  }

  return {
    retentionRate: kept / trials,
    kept,
    trials,
    worstMaxSep,
    worstRetainedMaxSep,
  };
}

/**
 * Run a knock-on burst script and measure peak separation, boost, and re-claim.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {number} [seed=9001]
 */
export function runKnockOnScript(tuning, geometry, seed = 9001) {
  const state = createMatchState(seed, tuning, geometry);
  parkPlayers(state, geometry);
  const pIdx = 9;
  state.players.controlledBy.fill(-1);
  state.players.controlledBy[pIdx] = 0;
  setPlayerPos(state, pIdx, -30, 0, 0);
  state.players.rotY[pIdx] = TEAM_A_FACING_Y;
  state.players.heading[pIdx] = TEAM_A_FACING_Y;
  state.ball.pos[0] = -30 + tuning.ballControl.holdDistance;
  state.ball.pos[1] = tuning.ball.radius;
  state.ball.pos[2] = 0;
  state.ball.possessor = pIdx;
  syncPrevTransforms(state);

  const dt = 1 / tuning.loop.physicsHz;
  const runUpTicks = Math.round(2.5 * tuning.loop.physicsHz);
  const chaseTicks = Math.round(6.5 * tuning.loop.physicsHz);

  let peakSep = 0;
  let becameLoose = false;
  let reClaimed = false;
  let reClaimQ = -1;
  let boostSpeed = 0;

  for (let t = 0; t < runUpTicks + chaseTicks; t++) {
    state.inputs.moveX[0] = 1;
    state.inputs.moveY[0] = 0;
    state.inputs.sprint[0] = 1;
    state.inputs.pressed[0] = t === runUpTicks ? KNOCKON : 0;

    physicsStep(state, dt, tuning, geometry);

    if (t > runUpTicks) {
      const sep = Math.hypot(
        state.ball.pos[0] - state.players.pos[pIdx * 3],
        state.ball.pos[2] - state.players.pos[pIdx * 3 + 2]
      );
      if (sep > peakSep) peakSep = sep;
      if (state.ball.possessor === -1) becameLoose = true;
      if (becameLoose && state.ball.possessor === pIdx) reClaimed = true;
      if (state.players.knockOnTimer[pIdx] > 0 && state.players.speed[pIdx] > boostSpeed) {
        boostSpeed = state.players.speed[pIdx];
      }
    }

    drainEvents(state, (ev) => {
      if (becameLoose && ev.type === EVENT_TYPES.TRAP && ev.i === pIdx) {
        reClaimQ = ev.a;
      }
    });
  }

  return {
    peakSep,
    becameLoose,
    reClaimed,
    reClaimQ,
    boostSpeed,
    finalSpeed: state.players.speed[pIdx],
  };
}
