// @ts-check
import { syncPrevTransforms } from './state.js';

/**
 * Advance simulation physics by one fixed timestep `dt` (seconds).
 * Zero per-tick allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} _dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function physicsStep(state, _dt, tuning) {
  syncPrevTransforms(state);

  state.meta.tick++;
  state.meta.simTime = state.meta.tick / tuning.loop.physicsHz;

  // Temporary demo motion on the ball only; removed in Phase 2.
  const mode = tuning.demo.mode;
  if (mode === 'sweep') {
    const halfLen = tuning.pitch.length / 2;
    const span = tuning.pitch.length;
    const dist = (state.meta.simTime * tuning.demo.sweepSpeed) % (span * 2);
    const x = dist <= span ? -halfLen + dist : halfLen - (dist - span);
    const vx = dist <= span ? tuning.demo.sweepSpeed : -tuning.demo.sweepSpeed;
    state.ball.pos[0] = x;
    state.ball.pos[1] = tuning.ball.radius;
    state.ball.pos[2] = 0;
    state.ball.vel[0] = vx;
    state.ball.vel[1] = 0;
    state.ball.vel[2] = 0;
  } else if (mode === 'stationary') {
    state.ball.vel[0] = 0;
    state.ball.vel[1] = 0;
    state.ball.vel[2] = 0;
  } else {
    const angularSpeed = tuning.demo.speed / tuning.demo.radius;
    const angle = angularSpeed * state.meta.simTime;
    state.ball.pos[0] = Math.cos(angle) * tuning.demo.radius;
    state.ball.pos[1] = tuning.ball.radius;
    state.ball.pos[2] = Math.sin(angle) * tuning.demo.radius;
  }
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
