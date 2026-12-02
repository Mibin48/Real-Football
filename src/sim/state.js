// @ts-check
import { createRng } from './rng.js';
import { createEventQueue } from './events.js';
import { getFormationPositions, ROLES } from './formations.js';

export { ROLES };

/** @readonly */
export const PHASES = Object.freeze({
  PRE_MATCH: 'PRE_MATCH',
  KICKOFF: 'KICKOFF',
  OPEN_PLAY: 'OPEN_PLAY',
  OUT_OF_BOUNDS: 'OUT_OF_BOUNDS',
  THROW_IN: 'THROW_IN',
  GOAL_KICK: 'GOAL_KICK',
  CORNER: 'CORNER',
  FREE_KICK: 'FREE_KICK',
  PENALTY: 'PENALTY',
  GOAL_SCORED: 'GOAL_SCORED',
  HALF_TIME: 'HALF_TIME',
  FULL_TIME: 'FULL_TIME',
});

/**
 * Facing convention: rotY = 0 faces +Z.
 * Team A attacks +X -> rotY = +Math.PI / 2.
 * Team B attacks -X -> rotY = -Math.PI / 2.
 */
export const TEAM_A_FACING_Y = Math.PI / 2;
export const TEAM_B_FACING_Y = -Math.PI / 2;

/**
 * @typedef {ReturnType<typeof createMatchState>} MatchState
 */

/**
 * Create the full JSON-serializable match state (typed arrays + plain objects).
 * @param {number} seed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function createMatchState(seed, tuning, geometry) {
  const playerCount = 22;
  const team = new Uint8Array(playerCount);
  const role = new Uint8Array(playerCount);
  const pos = new Float64Array(playerCount * 3);
  const prevPos = new Float64Array(playerCount * 3);
  const vel = new Float64Array(playerCount * 3);
  const rotY = new Float64Array(playerCount);
  const prevRotY = new Float64Array(playerCount);
  const animState = new Uint8Array(playerCount);
  const animTime = new Float32Array(playerCount);
  const stamina = new Float32Array(playerCount);
  const controlledBy = new Int8Array(playerCount);
  const task = new Uint8Array(playerCount);

  for (let i = 0; i < 11; i++) {
    team[i] = 0;
    rotY[i] = TEAM_A_FACING_Y;
  }
  for (let i = 11; i < playerCount; i++) {
    team[i] = 1;
    rotY[i] = TEAM_B_FACING_Y;
  }
  stamina.fill(1.0);
  controlledBy.fill(-1);

  getFormationPositions('4-4-2', 'A', geometry, pos, role, 0);
  getFormationPositions('4-4-2', 'B', geometry, pos, role, 11);

  prevPos.set(pos);
  prevRotY.set(rotY);

  const ballRadius = tuning.ball.radius;
  const ballPos = new Float64Array([0, ballRadius, 0]);
  const ballPrevPos = new Float64Array([0, ballRadius, 0]);

  return {
    meta: {
      seed,
      tick: 0,
      logicTick: 0,
      simTime: 0,
    },
    rng: createRng(seed),
    phase: /** @type {string} */ (PHASES.PRE_MATCH),
    clock: {
      gameSeconds: 0,
      half: 1,
      stoppageSeconds: 0,
      running: false,
    },
    score: { A: 0, B: 0 },
    ball: {
      pos: ballPos,
      vel: new Float64Array(3),
      angVel: new Float64Array(3),
      quat: new Float64Array([0, 0, 0, 1]),
      prevPos: ballPrevPos,
      prevQuat: new Float64Array([0, 0, 0, 1]),
      lastTouchTeam: -1,
      lastTouchPlayer: -1,
    },
    players: {
      count: playerCount,
      team,
      role,
      pos,
      prevPos,
      vel,
      rotY,
      prevRotY,
      animState,
      animTime,
      stamina,
      controlledBy,
      task,
    },
    events: createEventQueue(tuning.events.capacity),
    scenario: { id: '' },
  };
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerX(state, i) {
  return state.players.pos[i * 3];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerY(state, i) {
  return state.players.pos[i * 3 + 1];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerZ(state, i) {
  return state.players.pos[i * 3 + 2];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @param {number} x
 * @param {number} y
 * @param {number} z
 */
export function setPlayerPos(state, i, x, y, z) {
  const base = i * 3;
  state.players.pos[base] = x;
  state.players.pos[base + 1] = y;
  state.players.pos[base + 2] = z;
}

/**
 * Zero ball and player velocities in-place.
 * @param {MatchState} state
 */
export function zeroAllVelocities(state) {
  state.ball.vel.fill(0);
  state.ball.angVel.fill(0);
  state.players.vel.fill(0);
}

/**
 * Copy current transforms into prev transforms via typed-array .set() (zero allocation).
 * @param {MatchState} state
 */
export function syncPrevTransforms(state) {
  state.ball.prevPos.set(state.ball.pos);
  state.ball.prevQuat.set(state.ball.quat);
  state.players.prevPos.set(state.players.pos);
  state.players.prevRotY.set(state.players.rotY);
}
