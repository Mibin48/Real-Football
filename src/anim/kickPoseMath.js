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
 * Smooth cubic interpolation across 3 keyframes (tau = 0, 1, 2).
 * @param {readonly number[]} keys
 * @param {number} tau
 * @returns {number}
 */
function eval3Keys(keys, tau) {
  const t = clamp(tau, 0, 2);
  if (t <= 1) {
    const u = t * t * (3 - 2 * t);
    return keys[0] + (keys[1] - keys[0]) * u;
  }
  const f = t - 1;
  const u = f * f * (3 - 2 * f);
  return keys[1] + (keys[2] - keys[1]) * u;
}

const DEFAULT_CFG = {
  kickHipPitch: [-0.55, 1.1, 0.6],
  kickKneeFlex: [1.25, 0.2, 0.6],
  plantHipPitch: [0.15, -0.1, 0.0],
  plantKneeFlex: [0.25, 0.25, 0.25],
  torsoPitch: [0.1, -0.12, 0.0],
  torsoTwist: [-0.25, 0.3, 0.1],
  armSwing: [0.35, -0.45, -0.15],
  headerTorsoPitch: [-0.3, 0.5, 0.1],
  headerNeckFlex: [-0.2, 0.45, 0.05],
  trapGroundHip: 0.5,
  trapGroundKnee: 0.9,
  trapThighHip: 1.1,
  trapThighKnee: 1.2,
  trapChestTorsoPitch: -0.25,
  trapChestArmOut: 0.4,
};

/**
 * Compute procedural additive joint rotations (radians) for fallback action animation.
 * `tau` runs 0 -> 1 across backswing -> contact and 1 -> 2 across contact -> end of follow.
 * Zero heap allocations (writes into `out`).
 *
 * @param {number} kind - ACTION_CLIPS enum (1..8)
 * @param {number} tau - normalized phase in [0, 2]
 * @param {number} foot - 0 = left, 1 = right
 * @param {Partial<typeof DEFAULT_CFG> | null | undefined} cfg
 * @param {{
 *   kickHipPitch: number,
 *   kickKneeFlex: number,
 *   plantHipPitch: number,
 *   plantKneeFlex: number,
 *   torsoPitch: number,
 *   torsoTwist: number,
 *   armSwing: number,
 *   neckFlex: number,
 *   chestArmOut: number,
 * }} out
 */
export function computeKickPose(kind, tau, foot, cfg, out) {
  const c = cfg ? { ...DEFAULT_CFG, ...cfg } : DEFAULT_CFG;
  const mirror = foot === 0 ? -1 : 1;

  out.kickHipPitch = 0;
  out.kickKneeFlex = 0;
  out.plantHipPitch = 0;
  out.plantKneeFlex = 0;
  out.torsoPitch = 0;
  out.torsoTwist = 0;
  out.armSwing = 0;
  out.neckFlex = 0;
  out.chestArmOut = 0;

  if (kind === 0) return;

  if (kind === 5) {
    // HEADER
    out.torsoPitch = eval3Keys(c.headerTorsoPitch, tau);
    out.neckFlex = eval3Keys(c.headerNeckFlex, tau);
    out.plantKneeFlex = c.plantKneeFlex[0];
    return;
  }

  if (kind === 6 || kind === 7 || kind === 8) {
    // TRAP reactions: peak around tau = 0.5 -> fade by tau = 2
    const env = tau <= 1 ? Math.sin(clamp(tau, 0, 1) * Math.PI * 0.5) : Math.cos(clamp(tau - 1, 0, 1) * Math.PI * 0.5);
    if (kind === 6) {
      out.kickHipPitch = c.trapGroundHip * env;
      out.kickKneeFlex = c.trapGroundKnee * env;
    } else if (kind === 7) {
      out.kickHipPitch = c.trapThighHip * env;
      out.kickKneeFlex = c.trapThighKnee * env;
    } else {
      out.torsoPitch = c.trapChestTorsoPitch * env;
      out.chestArmOut = c.trapChestArmOut * env;
    }
    return;
  }

  if (kind === 9) {
    // TACKLE_STAND procedural lunge (0.9 -> 1.3 hip, 0.5 knee, 0.7 plant knee, +0.25 torso)
    const u = clamp(tau, 0, 1);
    const s = u * u * (3 - 2 * u);
    out.kickHipPitch = 0.9 + 0.4 * s;
    out.kickKneeFlex = 0.5 * s;
    out.plantKneeFlex = 0.7 * s;
    out.torsoPitch = 0.25 * s;
    out.torsoTwist = 0.15 * s * mirror;
    out.armSwing = -0.25 * s * mirror;
    return;
  }

  if (kind === 10) {
    // THROW procedural overhead throw-in pose
    const u = clamp(tau, 0, 2);
    if (u <= 1) {
      const s = u * u * (3 - 2 * u);
      out.torsoPitch = -0.35 * s;
      out.armSwing = -1.6 * s;
      out.neckFlex = -0.15 * s;
    } else {
      const s = (u - 1) * (u - 1) * (3 - 2 * (u - 1));
      out.torsoPitch = -0.35 + 0.70 * s;
      out.armSwing = -1.6 + 2.4 * s;
      out.neckFlex = -0.15 + 0.25 * s;
    }
    return;
  }

  // Kicks: PASS_SHORT (1), PASS_LOFT (2), SHOT (3), VOLLEY (4)
  out.kickHipPitch = eval3Keys(c.kickHipPitch, tau);
  out.kickKneeFlex = eval3Keys(c.kickKneeFlex, tau);
  out.plantHipPitch = eval3Keys(c.plantHipPitch, tau);
  out.plantKneeFlex = eval3Keys(c.plantKneeFlex, tau);
  out.torsoPitch = eval3Keys(c.torsoPitch, tau);
  out.torsoTwist = eval3Keys(c.torsoTwist, tau) * mirror;
  out.armSwing = eval3Keys(c.armSwing, tau) * mirror;
}
