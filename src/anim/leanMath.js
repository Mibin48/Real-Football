// @ts-check

/**
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Compute additive forward pitch and lateral roll lean in radians.
 * Sign conventions:
 *   - pitch > 0: lean forward (accelerating)
 *   - roll > 0: lean right (turning right, where headingRate < 0 from +Z toward -X)
 * @param {number} accelLong
 * @param {number} headingRate
 * @param {number} speed
 * @param {{ pitchPerAccel: number, maxPitchFwd: number, maxPitchBack: number, rollPerLateral: number, maxRoll: number, leanTau: number, turnRollBoost: number }} animCfg
 * @param {{ pitch: number, roll: number }} state
 * @param {number} dt
 * @param {boolean} isTurn
 * @param {{ pitch: number, roll: number }} [out]
 * @returns {{ pitch: number, roll: number }}
 */
export function computeLean(
  accelLong,
  headingRate,
  speed,
  animCfg,
  state,
  dt,
  isTurn,
  out = { pitch: 0, roll: 0 }
) {
  const targetPitch = clamp(
    accelLong * animCfg.pitchPerAccel,
    -animCfg.maxPitchBack,
    animCfg.maxPitchFwd
  );

  const boost = isTurn ? animCfg.turnRollBoost : 1;
  const targetRoll = clamp(
    -headingRate * speed * animCfg.rollPerLateral * boost,
    -animCfg.maxRoll,
    animCfg.maxRoll
  );

  const t = dt <= 0 ? 0 : animCfg.leanTau <= 0 ? 1 : 1 - Math.exp(-dt / animCfg.leanTau);
  state.pitch += (targetPitch - state.pitch) * t;
  state.roll += (targetRoll - state.roll) * t;

  out.pitch = state.pitch;
  out.roll = state.roll;
  return out;
}
