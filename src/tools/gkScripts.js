// @ts-check
import { createMatchState, PHASES, SAVE_KINDS, setPlayerPos, syncPrevTransforms, resetBall } from '../sim/state.js';
import { parkPlayers } from '../sim/scenarios.js';
import { createRng, nextFloat } from '../sim/rng.js';
import { physicsStep, logicStep } from '../sim/step.js';
import { applyKick } from '../sim/ballActions.js';
import { EVENT_TYPES, drainEvents, emit } from '../sim/events.js';
import { TEAM_A_FACING_Y, TEAM_B_FACING_Y } from '../sim/state.js';

/**
 * Fire N seeded shots at team B's keeper (player 11) and collect save/goal statistics.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {{
 *   shots?: number,
 *   minDist?: number,
 *   maxDist?: number,
 *   zRange?: number,
 *   minAbsZ?: number,
 *   minSpeed?: number,
 *   maxSpeed?: number,
 *   minElevDeg?: number,
 *   maxElevDeg?: number,
 *   knuckleAmp?: number,
 *   curveRadS?: number,
 *   seed?: number,
 * }} [opts]
 */
export function runGkShotBatch(tuning, geometry, opts = {}) {
  const shots = opts.shots ?? 100;
  const minDist = opts.minDist ?? 16;
  const maxDist = opts.maxDist ?? 24;
  const zRange = opts.zRange ?? geometry.goalWidth * 0.45;
  const minAbsZ = opts.minAbsZ ?? 0;
  const minSpeed = opts.minSpeed ?? 16;
  const maxSpeed = opts.maxSpeed ?? 29;
  const minElevDeg = opts.minElevDeg ?? 2;
  const maxElevDeg = opts.maxElevDeg ?? 14;
  const knuckleAmp = opts.knuckleAmp ?? 0;
  const curveRadS = opts.curveRadS ?? 0;

  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const batchRng = createRng(opts.seed ?? 9001);
  const goalB = geometry.getGoalCenter('B');

  let goals = 0;
  let saves = 0;
  let onTarget = 0;
  const saveKinds = [0, 0, 0, 0, 0];

  for (let s = 0; s < shots; s++) {
    const state = createMatchState(5000 + s, tuning, geometry);
    parkPlayers(state, geometry);
    state.phase = PHASES.OPEN_PLAY;
    const dist = minDist + (maxDist - minDist) * nextFloat(batchRng);
    const sx = goalB.x - dist;
    const sz = (nextFloat(batchRng) * 2 - 1) * 4.0;
    setPlayerPos(state, 9, sx, 0, sz);
    state.players.rotY[9] = TEAM_A_FACING_Y;
    setPlayerPos(state, 11, goalB.x - 0.9, 0, 0);
    state.players.rotY[11] = TEAM_B_FACING_Y;
    resetBall(state, tuning, sx + 0.6, sz);
    syncPrevTransforms(state);

    const signZ = nextFloat(batchRng) < 0.5 ? -1 : 1;
    const targetZ =
      minAbsZ > 0
        ? signZ * (minAbsZ + (zRange - minAbsZ) * nextFloat(batchRng))
        : (nextFloat(batchRng) * 2 - 1) * zRange;
    const azDeg = (Math.atan2(targetZ - sz, goalB.x - (sx + 0.6)) * 180) / Math.PI;
    const spd = minSpeed + (maxSpeed - minSpeed) * nextFloat(batchRng);
    const elev = minElevDeg + (maxElevDeg - minElevDeg) * nextFloat(batchRng);

    applyKick(state, spd, elev, azDeg, 5, curveRadS, 0, 9, tuning);
    state.players.possessionLockout[9] = 0.25;
    state.ball.lastShotTeam = 0;
    if (knuckleAmp > 0) {
      state.ball.knuckleAmp = knuckleAmp;
      state.ball.knuckleFreq = 4.0;
      state.ball.knucklePhase = nextFloat(batchRng) * Math.PI * 2;
    }

    let gotSave = false;
    let gotGoal = false;
    for (let tick = 0; tick < 240; tick++) {
      physicsStep(state, dt, tuning, geometry);
      if (tick % logicRatio === 0) logicStep(state, dt * logicRatio, tuning, geometry);
      drainEvents(state, (ev) => {
        if (ev.type === EVENT_TYPES.GK_SAVE && !gotSave) {
          gotSave = true;
          saves++;
          if (ev.b >= 0 && ev.b < 5) saveKinds[ev.b]++;
        } else if (ev.type === EVENT_TYPES.GOAL_SCORED && !gotGoal) {
          gotGoal = true;
          goals++;
        }
      });
      if (gotGoal || gotSave) break;
      if (state.ball.pos[0] > goalB.x + 2.0 || Math.abs(state.ball.pos[2]) > geometry.goalWidth) {
        break;
      }
    }
    if (gotGoal || gotSave) onTarget++;
  }

  return {
    shots,
    onTarget,
    saves,
    goals,
    saveRate: onTarget > 0 ? saves / onTarget : 0,
    saveKinds,
  };
}

/**
 * Run N seeded penalties against team B's keeper.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {number} [shots=100]
 * @param {{ hardCorner?: boolean, seed?: number }} [opts]
 */
export function runPenaltySeries(tuning, geometry, shots = 100, opts = {}) {
  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const rng = createRng(opts.seed ?? 7777);
  const goalB = geometry.getGoalCenter('B');
  const penSpot = geometry.getPenaltySpot('B');

  let goals = 0;
  let saves = 0;
  const sides = { left: 0, right: 0, centre: 0 };

  for (let s = 0; s < shots; s++) {
    const state = createMatchState(8000 + s, tuning, geometry);
    parkPlayers(state, geometry);
    state.phase = PHASES.PENALTY;
    setPlayerPos(state, 9, penSpot.x - 0.6, 0, 0);
    state.players.rotY[9] = TEAM_A_FACING_Y;
    setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
    state.players.rotY[11] = TEAM_B_FACING_Y;
    state.players.gkState[11] = 10; // PENALTY_SET
    state.players.gkPenaltySide[11] = 2;
    resetBall(state, tuning, penSpot.x, penSpot.z);
    syncPrevTransforms(state);

    emit(state, EVENT_TYPES.SHOT_STARTED, 0, 0, 0, 0, 9, -1);
    physicsStep(state, dt, tuning, geometry);
    if (state.players.gkPenaltySide[11] === -1) sides.left++;
    else if (state.players.gkPenaltySide[11] === 1) sides.right++;
    else sides.centre++;

    const signZ = nextFloat(rng) < 0.5 ? -1 : 1;
    const targetZ = opts.hardCorner
      ? signZ * (geometry.goalWidth * 0.5 - 0.4)
      : signZ * (0.5 + 2.2 * nextFloat(rng));
    const elev = opts.hardCorner ? 11 + 3 * nextFloat(rng) : 4 + 5 * nextFloat(rng);
    const spd = opts.hardCorner ? 26 + 4 * nextFloat(rng) : 20 + 6 * nextFloat(rng);
    const azDeg = (Math.atan2(targetZ - penSpot.z, goalB.x - penSpot.x) * 180) / Math.PI;
    applyKick(state, spd, elev, azDeg, 4, 0, 0, 9, tuning);
    state.players.possessionLockout[9] = 0.25;
    state.ball.lastShotTeam = 0;

    let done = false;
    for (let tick = 0; tick < 180 && !done; tick++) {
      physicsStep(state, dt, tuning, geometry);
      if (tick % logicRatio === 0) logicStep(state, dt * logicRatio, tuning, geometry);
      drainEvents(state, (ev) => {
        if (done) return;
        if (ev.type === EVENT_TYPES.GK_SAVE) {
          saves++;
          done = true;
        } else if (ev.type === EVENT_TYPES.GOAL_SCORED) {
          goals++;
          done = true;
        }
      });
    }
  }

  return { shots, goals, saves, sides, saveRate: saves / Math.max(1, goals + saves) };
}
