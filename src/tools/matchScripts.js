// @ts-check
import { createMatchState, PHASES, setPlayerPos, syncPrevTransforms } from '../sim/state.js';
import { physicsStep, logicStep } from '../sim/step.js';
import { applyKick } from '../sim/ballActions.js';
import { attackSign } from '../sim/sides.js';

/**
 * Run a scripted match segment for `seconds` with optional per-tick hook.
 * Pure, zero DOM.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {number} seconds
 * @param {{ seed?: number, onInit?: (s: import('../sim/state.js').MatchState) => void, onTick?: (s: import('../sim/state.js').MatchState, t: number) => void }} [opts]
 */
export function runMatchScript(tuning, geometry, seconds, opts = {}) {
  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const state = createMatchState(opts.seed ?? 1234, tuning, geometry);
  state.match.enabled = 1;
  opts.onInit?.(state);

  const steps = Math.round(seconds * tuning.loop.physicsHz);
  for (let t = 0; t < steps; t++) {
    opts.onTick?.(state, t);
    physicsStep(state, dt, tuning, geometry);
    if (t % logicRatio === 0) {
      logicStep(state, dt * logicRatio, tuning, geometry);
    }
  }
  return state;
}

/**
 * Run an offside test pass: kicker at `(0, -2)` passes to receiver at `(lineX + offset, 2)`.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {{ team?: number, flip?: number, lineX?: number, recvOffset?: number, behindBall?: boolean }} [opts]
 */
export function runOffsidePassScript(tuning, geometry, opts = {}) {
  const team = opts.team ?? 0;
  const flip = opts.flip ?? 0;
  const lineX = opts.lineX ?? 12;
  const recvOffset = opts.recvOffset ?? 3.0;
  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;

  const state = createMatchState(777, tuning, geometry);
  state.match.enabled = 1;
  state.match.flip = flip;
  state.phase = PHASES.OPEN_PLAY;
  state.match.live = 1;
  state.match.clockRunning = 1;
  state.players.controlledBy.fill(-1);

  const sign = attackSign(state, team);
  const oppTeam = 1 - team;
  const oppBase = oppTeam === 0 ? 0 : 11;
  const ownBase = team === 0 ? 0 : 11;

  // Park everyone else far from play
  for (let i = 0; i < 22; i++) {
    setPlayerPos(state, i, -sign * 40, 0, -25);
  }
  // Opponent GK deep, 1 defender at lineX
  setPlayerPos(state, oppBase, sign * (geometry.halfLength - 1), 0, 0);
  setPlayerPos(state, oppBase + 2, sign * lineX, 0, 5);

  const kicker = ownBase + 5;
  const recv = ownBase + 9;
  const kickX = opts.behindBall ? sign * (lineX + 5) : 0;
  setPlayerPos(state, kicker, kickX, 0, -2);
  setPlayerPos(state, recv, sign * (lineX + recvOffset), 0, 0);

  state.ball.pos[0] = kickX + sign * 0.65;
  state.ball.pos[1] = tuning.ball.radius;
  state.ball.pos[2] = -2;
  syncPrevTransforms(state);

  const azDeg = (Math.atan2(0 - state.ball.pos[2], state.players.pos[recv * 3] - state.ball.pos[0]) * 180) / Math.PI;
  applyKick(state, 16, 0, azDeg, 0, 0, team, kicker, tuning);
  state.players.possessionLockout[kicker] = 0.3;

  for (let t = 0; t < 240; t++) {
    physicsStep(state, dt, tuning, geometry);
    if (t % logicRatio === 0) logicStep(state, dt * logicRatio, tuning, geometry);
    if (state.phase === PHASES.OUT_OF_BOUNDS || state.phase === PHASES.FREE_KICK) break;
  }
  return state;
}
