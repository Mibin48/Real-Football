// @ts-check
import { createMatchState } from '../sim/state.js';
import { SCENARIOS } from '../sim/scenarios.js';
import { physicsStep, logicStep } from '../sim/step.js';
import { drainEvents, EVENT_TYPES } from '../sim/events.js';
import { requestAction, BTN_SHOOT } from '../sim/passing.js';

export { BTN_SHOOT };

/**
 * Run a scripted shot on a scenario and return telemetry + goal-plane crossing metrics.
 * @param {Object} opts
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} opts.geometry
 * @param {string} [opts.scenarioId='shootLab']
 * @param {number} [opts.seed=1001]
 * @param {number} [opts.shooterIdx=9]
 * @param {number} [opts.charge=0.7]
 * @param {boolean} [opts.isTap=false]
 * @param {number} [opts.dirX=1]
 * @param {number} [opts.dirZ=0]
 * @param {number} [opts.modifierBit=0]
 * @param {number} [opts.durationSec=1.5]
 * @param {number} [opts.startX]
 * @param {number} [opts.startZ]
 */
export function runShotScript({
  tuning,
  geometry,
  scenarioId = 'shootLab',
  seed = 1001,
  shooterIdx = 9,
  charge = 0.7,
  isTap = false,
  dirX = 1,
  dirZ = 0,
  modifierBit = 0,
  durationSec = 1.5,
  startX,
  startZ,
}) {
  const state = createMatchState(seed, tuning, geometry);
  const sc = SCENARIOS.find((s) => s.id === scenarioId);
  if (!sc) throw new Error(`Unknown scenario: ${scenarioId}`);
  sc.apply(state, geometry, tuning);
  if (typeof startX === 'number' && typeof startZ === 'number') {
    state.players.pos[shooterIdx * 3] = startX;
    state.players.pos[shooterIdx * 3 + 2] = startZ;
    const rot = Math.atan2(-startZ, geometry.halfLength - startX);
    state.players.rotY[shooterIdx] = rot;
    state.players.heading[shooterIdx] = rot;
    state.ball.pos[0] = startX + Math.sin(rot) * tuning.ballControl.holdDistance;
    state.ball.pos[2] = startZ + Math.cos(rot) * tuning.ballControl.holdDistance;
    state.ball.prevPos.set(state.ball.pos);
  }
  drainEvents(state, () => {});

  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const totalTicks = Math.round(durationSec * tuning.loop.physicsHz);
  const goalX = geometry.halfLength;
  const halfW = geometry.goalWidth * 0.5;

  let kicked = false;
  let kickSpeed = 0;
  let shotType = 0;
  let onTargetFlag = 0;
  let goalScored = false;
  let crossedPlane = false;
  let crossTime = 0;
  let crossY = 0;
  let crossZ = 0;
  let kickTick = -1;

  for (let t = 0; t < totalTicks; t++) {
    if (t === 6) {
      requestAction(state, shooterIdx, BTN_SHOOT, charge, isTap, tuning, geometry, dirX, dirZ, modifierBit);
    }
    const prevX = state.ball.pos[0];
    const prevY = state.ball.pos[1];
    const prevZ = state.ball.pos[2];
    physicsStep(state, dt, tuning, geometry);
    if (t % logicRatio === 0) {
      logicStep(state, 1 / tuning.loop.logicHz, tuning, geometry);
    }

    if (kicked && !crossedPlane && prevX < goalX && state.ball.pos[0] >= goalX) {
      const frac = (goalX - prevX) / Math.max(1e-6, state.ball.pos[0] - prevX);
      crossY = prevY + (state.ball.pos[1] - prevY) * frac;
      crossZ = prevZ + (state.ball.pos[2] - prevZ) * frac;
      crossTime = ((t - kickTick) + frac) * dt;
      crossedPlane = true;
    }

    drainEvents(state, (ev) => {
      if (ev.type === EVENT_TYPES.SHOT_KICKED) {
        kicked = true;
        kickSpeed = ev.a;
        shotType = ev.b;
        onTargetFlag = ev.j;
        kickTick = t;
      }
      if (ev.type === EVENT_TYPES.GOAL_SCORED) {
        goalScored = true;
      }
    });
  }

  const inGoalMouth = crossedPlane && Math.abs(crossZ) <= halfW && crossY >= 0 && crossY <= geometry.goalHeight;
  return {
    state,
    kicked,
    kickSpeed,
    shotType,
    onTargetFlag,
    goalScored,
    crossedPlane,
    crossTime,
    crossY,
    crossZ,
    inGoalMouth,
  };
}

/**
 * Run a batch of N seeded shots and return aggregate accuracy/speed metrics.
 * @param {Object} opts
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} opts.geometry
 * @param {number} [opts.count=20]
 * @param {number} [opts.baseSeed=2000]
 * @param {number} [opts.charge=0.7]
 * @param {number} [opts.dirX=1]
 * @param {number} [opts.dirZ=0]
 * @param {number} [opts.modifierBit=0]
 * @param {number} [opts.startX]
 * @param {number} [opts.startZ]
 */
export function runShotBatch({
  tuning,
  geometry,
  count = 20,
  baseSeed = 2000,
  charge = 0.7,
  dirX = 1,
  dirZ = 0,
  modifierBit = 0,
  startX,
  startZ,
}) {
  let onTarget = 0;
  let goals = 0;
  let sumSpeed = 0;
  let sumTime = 0;
  let crossedCount = 0;
  let sumMiss = 0;

  for (let i = 0; i < count; i++) {
    const r = runShotScript({
      tuning,
      geometry,
      scenarioId: 'shootLab',
      seed: baseSeed + i,
      charge,
      dirX,
      dirZ,
      modifierBit,
      startX,
      startZ,
    });
    if (r.inGoalMouth) onTarget++;
    if (r.goalScored) goals++;
    if (r.kicked) sumSpeed += r.kickSpeed;
    if (r.crossedPlane) {
      crossedCount++;
      sumTime += r.crossTime;
      sumMiss += Math.hypot(r.crossY - 1.2, r.crossZ);
    }
  }

  return {
    count,
    onTargetPct: (onTarget / count) * 100,
    goals,
    meanSpeed: sumSpeed / count,
    meanTimeToGoal: crossedCount > 0 ? sumTime / crossedCount : 0,
    meanMissDist: crossedCount > 0 ? sumMiss / crossedCount : 0,
  };
}
