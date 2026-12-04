// @ts-check
import { syncPrevTransforms } from './state.js';
import { stepBall } from './ballPhysics.js';
import { stepActions, stepPassingLogic } from './passing.js';
import { stepDefending, stepAutoSwitch } from './defending.js';
import { stepGoalkeepers, stepGoalkeepersLogic } from './goalkeeper.js';
import { stepBallControl } from './ballControl.js';
import { stepPlayers } from './locomotion.js';
import { stepMatch } from './match.js';

/**
 * Advance simulation physics by one fixed timestep `dt` (seconds).
 * Zero per-tick allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function physicsStep(state, dt, tuning, geometry) {
  syncPrevTransforms(state);

  state.meta.tick++;
  state.meta.simTime = state.meta.tick / tuning.loop.physicsHz;

  stepPlayers(state, dt, tuning, geometry);
  stepActions(state, dt, tuning, geometry);
  stepDefending(state, dt, tuning, geometry);
  stepGoalkeepers(state, dt, tuning, geometry);
  stepBallControl(state, dt, tuning, geometry);
  stepBall(state, dt, tuning, geometry);
  stepMatch(state, dt, tuning, geometry);

  // Clear one-tick input edge bits at the end of the physics tick
  state.inputs.pressed.fill(0);
  state.inputs.released.fill(0);
}

/**
 * Advance simulation logic (30 Hz passing preview assist, receiver steering, auto-switch, GK planning).
 * @param {import('./state.js').MatchState} state
 * @param {number} _dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} [tuning]
 * @param {import('./PitchGeometry.js').PitchGeometry} [geometry]
 */
export function logicStep(state, _dt, tuning, geometry) {
  state.meta.logicTick++;
  if (tuning && geometry) {
    stepPassingLogic(state, tuning, geometry);
    stepAutoSwitch(state, tuning);
    stepGoalkeepersLogic(state, tuning, geometry);
  }
}
