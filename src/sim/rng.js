// @ts-check

/**
 * @typedef {Object} RngState
 * @property {number} state - Unsigned 32-bit integer state
 * @property {number} spare - Cached Box-Muller normal sample
 * @property {boolean} hasSpare - Whether spare is valid
 */

/**
 * Create a JSON-serializable Mulberry32 PRNG state.
 * @param {number} seed
 * @returns {RngState}
 */
export function createRng(seed) {
  return {
    state: seed >>> 0,
    spare: 0,
    hasSpare: false,
  };
}

/**
 * Return next uniform float in [0, 1).
 * @param {RngState} rng
 * @returns {number}
 */
export function nextFloat(rng) {
  rng.state = (rng.state + 0x6d2b79f5) | 0;
  let t = Math.imul(rng.state ^ (rng.state >>> 15), 1 | rng.state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Return next uniform float in [min, max).
 * @param {RngState} rng
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function nextRange(rng, min, max) {
  return min + nextFloat(rng) * (max - min);
}

/**
 * Return next uniform integer in [minInclusive, maxExclusive).
 * @param {RngState} rng
 * @param {number} minInclusive
 * @param {number} maxExclusive
 * @returns {number}
 */
export function nextInt(rng, minInclusive, maxExclusive) {
  return Math.floor(minInclusive + nextFloat(rng) * (maxExclusive - minInclusive));
}

/**
 * Return next standard normal sample (mean 0, sd 1) via Box-Muller.
 * Stores spare sample on rng so serialization mid-sequence preserves continuation.
 * @param {RngState} rng
 * @returns {number}
 */
export function nextGaussian(rng) {
  if (rng.hasSpare) {
    rng.hasSpare = false;
    return rng.spare;
  }

  let u1 = nextFloat(rng);
  while (u1 <= 1e-12) {
    u1 = nextFloat(rng);
  }
  const u2 = nextFloat(rng);

  const mag = Math.sqrt(-2.0 * Math.log(u1));
  const angle = 2.0 * Math.PI * u2;
  rng.spare = mag * Math.sin(angle);
  rng.hasSpare = true;
  return mag * Math.cos(angle);
}
