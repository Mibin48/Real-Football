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
 * @param {number} a
 * @returns {number}
 */
function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

/**
 * Compute neck & head look-at yaw/pitch offsets in the body frame.
 * Ignores targets outside `lookAtFrontConeDeg` (total cone), easing back to neutral.
 * @param {number} headingYaw - Body facing yaw (rotY = 0 faces +Z, +PI/2 faces +X)
 * @param {{ x: number, y?: number, z: number }} bodyPos
 * @param {{ x: number, y?: number, z: number }} targetPos
 * @param {{ lookAtFrontConeDeg: number, lookAtMaxYawDeg: number, lookAtMaxPitchDeg: number, lookAtNeckShare: number, lookAtHeadShare: number, lookAtTau: number }} cfg
 * @param {{ yaw: number, pitch: number }} state
 * @param {number} dt
 * @param {{ neckYaw: number, headYaw: number, neckPitch: number, headPitch: number }} [out]
 * @returns {{ neckYaw: number, headYaw: number, neckPitch: number, headPitch: number }}
 */
export function computeLookAt(
  headingYaw,
  bodyPos,
  targetPos,
  cfg,
  state,
  dt,
  out = { neckYaw: 0, headYaw: 0, neckPitch: 0, headPitch: 0 }
) {
  const dx = targetPos.x - bodyPos.x;
  const dy = (targetPos.y ?? 0) - ((bodyPos.y ?? 0) + 1.6);
  const dz = targetPos.z - bodyPos.z;

  const horizDist = Math.hypot(dx, dz);
  const worldYaw = horizDist > 1e-6 ? Math.atan2(dx, dz) : headingYaw;
  const relYaw = wrapAngle(worldYaw - headingYaw);

  const halfConeRad = ((cfg.lookAtFrontConeDeg * 0.5) * Math.PI) / 180;
  const maxYawRad = (cfg.lookAtMaxYawDeg * Math.PI) / 180;
  const maxPitchRad = (cfg.lookAtMaxPitchDeg * Math.PI) / 180;

  let targetYaw = 0;
  let targetPitch = 0;
  if (horizDist > 1e-6 && Math.abs(relYaw) <= halfConeRad) {
    targetYaw = clamp(relYaw, -maxYawRad, maxYawRad);
    targetPitch = clamp(Math.atan2(dy, horizDist), -maxPitchRad, maxPitchRad);
  }

  const t = dt <= 0 ? 0 : cfg.lookAtTau <= 0 ? 1 : 1 - Math.exp(-dt / cfg.lookAtTau);
  state.yaw += (targetYaw - state.yaw) * t;
  state.pitch += (targetPitch - state.pitch) * t;

  out.neckYaw = state.yaw * cfg.lookAtNeckShare;
  out.headYaw = state.yaw * cfg.lookAtHeadShare;
  out.neckPitch = state.pitch * cfg.lookAtNeckShare;
  out.headPitch = state.pitch * cfg.lookAtHeadShare;
  return out;
}
