// @ts-check
import { syncPrevTransforms } from './state.js';
import { stepBall } from './ballPhysics.js';
import { stepBallControl } from './ballControl.js';
import { stepPlayers } from './locomotion.js';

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
  stepBallControl(state, dt, tuning, geometry);
  stepBall(state, dt, tuning, geometry);

  // Clear one-tick input edge bits at the end of the physics tick
  state.inputs.pressed.fill(0);
}

/**
 * Advance simulation logic (AI / tactical decisions) by one fixed logic timestep `dt`.
 * Placeholder for future phases.
 * @param {import('./state.js').MatchState} state
 * @param {number} _dt
 */
export function logicStep(state, _dt) {
  state.meta.logicTick++;
}
