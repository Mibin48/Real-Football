// @ts-check

/**
 * Advance simulation physics by one fixed timestep `dt` (seconds).
 * Zero per-tick allocations.
 * @param {import('./matchState.js').MatchState} state
 * @param {number} dt
 * @param {{ demo: { speed: number, radius: number } }} tuning
 */
export function physicsStep(state, dt, tuning) {
  const demo = state.demo;
  demo.prevX = demo.x;
  demo.prevZ = demo.z;

  // Demo circular motion; demo body will be deleted in later phases.
  const angularSpeed = tuning.demo.speed / tuning.demo.radius;
  demo.angle += angularSpeed * dt;
  demo.x = Math.cos(demo.angle) * tuning.demo.radius;
  demo.z = Math.sin(demo.angle) * tuning.demo.radius;

  state.tick++;
}

/**
 * Advance simulation logic (AI / tactical decisions) by one fixed logic timestep `dt`.
 * Placeholder for future phases.
 * @param {import('./matchState.js').MatchState} state
 * @param {number} _dt
 */
export function logicStep(state, _dt) {
  state.logicTick++;
}
