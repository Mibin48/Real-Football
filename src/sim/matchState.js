// @ts-check
import { createRng } from './rng.js';

/**
 * @typedef {Object} DemoBodyState
 * @property {number} x
 * @property {number} z
 * @property {number} prevX
 * @property {number} prevZ
 * @property {number} angle
 */

/**
 * @typedef {Object} MatchState
 * @property {number} tick
 * @property {number} logicTick
 * @property {import('./rng.js').RngState} rng
 * @property {DemoBodyState} demo - Temporary demo body for Phase 0.1; will be deleted in later phases.
 */

/**
 * Create the initial JSON-serializable match state.
 * @param {number} seed
 * @param {{ demo: { radius: number } }} tuning
 * @returns {MatchState}
 */
export function createMatchState(seed, tuning) {
  const startX = tuning.demo.radius;
  const startZ = 0;

  return {
    tick: 0,
    logicTick: 0,
    rng: createRng(seed),
    // Demo body will be deleted in later phases once players and ball are introduced.
    demo: {
      x: startX,
      z: startZ,
      prevX: startX,
      prevZ: startZ,
      angle: 0,
    },
  };
}
