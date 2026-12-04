// @ts-check
import { createRng } from './rng.js';
import { createEventQueue } from './events.js';
import { stepBall } from './ballPhysics.js';

const _scratchState = {
  meta: { seed: 1, tick: 0, logicTick: 0, simTime: 0 },
  rng: createRng(1),
  clock: { gameSeconds: 0, half: 1, stoppageSeconds: 0, running: false },
  score: { A: 0, B: 0 },
  phase: 'OPEN_PLAY',
  ball: {
    pos: new Float64Array(3),
    vel: new Float64Array(3),
    angVel: new Float64Array(3),
    quat: new Float64Array([0, 0, 0, 1]),
    prevPos: new Float64Array(3),
    prevQuat: new Float64Array([0, 0, 0, 1]),
    lastTouchTeam: -1,
    lastTouchPlayer: -1,
    lastTouchTick: -1,
    possessor: -1,
    possessionTime: 0,
    releaseTimer: 0,
    goalLatched: 0,
    contact: 0,
    bounceCooldown: 0,
    sleeping: 0,
    bounceCount: 0,
    lastGoalSide: 0,
    netStretch: 0,
    knuckleAmp: 0,
    knuckleFreq: 0,
    knucklePhase: 0,
    flightTime: 0,
    lastShotTeam: -1,
  },
  events: createEventQueue(32),
};

/**
 * Predict future ball path using the REAL stepBall on a private module-level scratch state.
 * Never mutates live `state`. Zero per-call heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} horizonSeconds
 * @param {number} stepSeconds
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {Float32Array | Float64Array} outXZ - length >= maxSamples * 2
 * @param {Float32Array | Float64Array} outY - length >= maxSamples
 * @param {Float32Array | Float64Array} outT - length >= maxSamples
 * @returns {number} sample count
 */
export function predictBallPath(
  state,
  horizonSeconds,
  stepSeconds,
  tuning,
  geometry,
  outXZ,
  outY,
  outT
) {
  const sb = _scratchState.ball;
  const lb = state.ball;

  sb.pos[0] = lb.pos[0];
  sb.pos[1] = lb.pos[1];
  sb.pos[2] = lb.pos[2];
  sb.vel[0] = lb.vel[0];
  sb.vel[1] = lb.vel[1];
  sb.vel[2] = lb.vel[2];
  sb.angVel[0] = lb.angVel[0];
  sb.angVel[1] = lb.angVel[1];
  sb.angVel[2] = lb.angVel[2];
  sb.quat[0] = lb.quat[0];
  sb.quat[1] = lb.quat[1];
  sb.quat[2] = lb.quat[2];
  sb.quat[3] = lb.quat[3];
  sb.prevPos[0] = lb.pos[0];
  sb.prevPos[1] = lb.pos[1];
  sb.prevPos[2] = lb.pos[2];
  sb.contact = lb.contact;
  sb.bounceCooldown = lb.bounceCooldown;
  sb.sleeping = lb.sleeping;
  sb.bounceCount = lb.bounceCount;
  sb.goalLatched = 0;
  sb.lastGoalSide = 0;
  sb.netStretch = 0;

  _scratchState.rng.state = 12345;
  _scratchState.rng.hasSpare = false;
  _scratchState.meta.tick = 0;

  const physDt = 1 / tuning.loop.physicsHz;
  const subStepsPerSample = Math.max(1, Math.round(stepSeconds / physDt));
  const actualStep = subStepsPerSample * physDt;
  const maxSamples = Math.min(
    outY.length,
    outT.length,
    Math.floor(outXZ.length / 2),
    Math.floor(horizonSeconds / actualStep) + 1
  );

  let count = 0;
  if (maxSamples <= 0) return 0;

  // Sample 0 at t = 0
  outXZ[0] = sb.pos[0];
  outXZ[1] = sb.pos[2];
  outY[0] = sb.pos[1];
  outT[0] = 0;
  count = 1;

  for (let s = 1; s < maxSamples; s++) {
    for (let k = 0; k < subStepsPerSample; k++) {
      _scratchState.meta.tick++;
      stepBall(/** @type {any} */ (_scratchState), physDt, tuning, geometry);
      _scratchState.events.count = 0;
      _scratchState.events.dropped = 0;
    }
    outXZ[count * 2] = sb.pos[0];
    outXZ[count * 2 + 1] = sb.pos[2];
    outY[count] = sb.pos[1];
    outT[count] = s * actualStep;
    count++;
    if (sb.sleeping === 1 || sb.goalLatched === 1) break;
  }

  return count;
}
