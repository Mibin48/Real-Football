// @ts-check

/**
 * @typedef {{ idle: number, walk: number, jog: number, sprint: number }} LocoWeights
 * @typedef {{ forward: number, right: number, back: number, left: number }} StrafeWeights
 */

/**
 * Compute 1D piecewise-linear locomotion blend weights across [0, walkSpeed, jogSpeed, sprintMax].
 * At most two weights are non-zero and they always sum to 1.
 * @param {number} speed
 * @param {number} sprintMax
 * @param {{ walkSpeed: number, jogSpeed: number }} playerCfg
 * @param {LocoWeights} [out]
 * @returns {LocoWeights}
 */
export function computeLocoWeights(
  speed,
  sprintMax,
  playerCfg,
  out = { idle: 1, walk: 0, jog: 0, sprint: 0 }
) {
  const walkS = playerCfg.walkSpeed;
  const jogS = playerCfg.jogSpeed;

  out.idle = 0;
  out.walk = 0;
  out.jog = 0;
  out.sprint = 0;

  if (speed <= 0) {
    out.idle = 1;
    return out;
  }
  if (speed < walkS) {
    const t = speed / walkS;
    out.idle = 1 - t;
    out.walk = t;
    return out;
  }
  if (speed < jogS) {
    const t = (speed - walkS) / Math.max(1e-6, jogS - walkS);
    out.walk = 1 - t;
    out.jog = t;
    return out;
  }
  if (speed < sprintMax) {
    const t = (speed - jogS) / Math.max(1e-6, sprintMax - jogS);
    out.jog = 1 - t;
    out.sprint = t;
    return out;
  }
  out.sprint = 1;
  return out;
}

/**
 * Compute 4-way strafe weights from `relAngle` = wrapAngle(heading - rotY) in radians.
 * Convention (Y-up, rotY = 0 faces +Z, +X is body's left, -X is body's right):
 *   0 deg -> forward = 1
 *  +90 deg -> left = 1
 *  +-180 deg -> back = 1
 *  -90 deg (270 deg) -> right = 1
 * @param {number} relAngle
 * @param {StrafeWeights} [out]
 * @returns {StrafeWeights}
 */
export function computeStrafeWeights(
  relAngle,
  out = { forward: 1, right: 0, back: 0, left: 0 }
) {
  // Normalize to [0, 2*PI)
  const twoPi = Math.PI * 2;
  let a = relAngle % twoPi;
  if (a < 0) a += twoPi;

  const halfPi = Math.PI * 0.5;
  out.forward = 0;
  out.right = 0;
  out.back = 0;
  out.left = 0;

  if (a < halfPi) {
    const t = a / halfPi;
    out.forward = 1 - t;
    out.left = t;
  } else if (a < Math.PI) {
    const t = (a - halfPi) / halfPi;
    out.left = 1 - t;
    out.back = t;
  } else if (a < Math.PI * 1.5) {
    const t = (a - Math.PI) / halfPi;
    out.back = 1 - t;
    out.right = t;
  } else {
    const t = (a - Math.PI * 1.5) / halfPi;
    out.right = 1 - t;
    out.forward = t;
  }

  return out;
}

/**
 * Map sim stride phase in [0, 1) to clip phase aligned with leftContactPhase.
 * @param {number} strideRatePhase
 * @param {number} leftContactPhase
 * @returns {number}
 */
export function clipPhase(strideRatePhase, leftContactPhase) {
  const sum = strideRatePhase + leftContactPhase;
  const f = sum - Math.floor(sum);
  return f >= 1 ? 0 : f;
}

/**
 * Map normalized clip phase [0, 1) to frame number in [frameStart, frameEnd].
 * @param {number} clipPhaseValue
 * @param {number} frameStart
 * @param {number} frameEnd
 * @returns {number}
 */
export function clipFrame(clipPhaseValue, frameStart, frameEnd) {
  return frameStart + clipPhaseValue * (frameEnd - frameStart);
}

/**
 * Wrap-safe forward phase interpolation in [0, 1).
 * @param {number} prev
 * @param {number} cur
 * @param {number} alpha
 * @returns {number}
 */
export function interpolatePhase(prev, cur, alpha) {
  let delta = cur - prev;
  delta = delta - Math.floor(delta);
  const val = prev + delta * alpha;
  const f = val - Math.floor(val);
  return f >= 1 ? 0 : f;
}

/**
 * Frame-rate independent exponential smoothing of a 4-weight struct, keeping sum = 1.
 * @template {Record<string, number>} T
 * @param {T} current
 * @param {T} target
 * @param {number} dt
 * @param {number} tau
 * @param {T} [out]
 * @returns {T}
 */
export function smoothWeights(current, target, dt, tau, out = /** @type {T} */ ({})) {
  const t = dt <= 0 ? 0 : tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
  const keys = Object.keys(target);
  let sum = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = current[k] + (target[k] - current[k]) * t;
    /** @type {Record<string, number>} */ (out)[k] = v;
    sum += v;
  }
  if (sum > 1e-9) {
    const inv = 1 / sum;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      /** @type {Record<string, number>} */ (out)[k] *= inv;
    }
  }
  return out;
}
