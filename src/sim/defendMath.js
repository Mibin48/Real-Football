// @ts-check

/**
 * Clamp `v` to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Linear interpolation.
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Wrap angle to (-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
export function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Compute standing/poke tackle success probability (spec 5.1).
 * @param {number} tackleStat
 * @param {number} dribbleStat
 * @param {boolean} facingWithin60
 * @param {boolean} carrierTurning
 * @param {boolean} carrierShielding
 * @param {boolean} carrierSprinting
 * @param {boolean} angleBonusFlag
 * @param {boolean} isPoke
 * @param {{
 *   baseP: number,
 *   kStat: number,
 *   facing: number,
 *   turning: number,
 *   shielding: number,
 *   sprinting: number,
 *   angleBonus: number,
 *   pMin: number,
 *   pMax: number,
 * }} standCfg
 * @param {number} pokePenalty
 * @returns {number}
 */
export function computeTackleSuccessProb(
  tackleStat,
  dribbleStat,
  facingWithin60,
  carrierTurning,
  carrierShielding,
  carrierSprinting,
  angleBonusFlag,
  isPoke,
  standCfg,
  pokePenalty
) {
  let p = standCfg.baseP + standCfg.kStat * (tackleStat - dribbleStat);
  if (facingWithin60) p += standCfg.facing;
  if (carrierTurning) p += standCfg.turning;
  if (carrierShielding) p -= standCfg.shielding;
  if (carrierSprinting) p -= standCfg.sprinting;
  if (angleBonusFlag) p += standCfg.angleBonus;
  if (isPoke) p -= pokePenalty;
  return clamp(p, standCfg.pMin, standCfg.pMax);
}

/**
 * Check if target `(tx, tz)` is inside the defender's standing tackle cone.
 * @param {number} px
 * @param {number} pz
 * @param {number} rotY
 * @param {number} tx
 * @param {number} tz
 * @param {number} reach
 * @param {number} halfWidth
 * @param {number} cosCone
 * @returns {boolean}
 */
export function isInTackleCone(px, pz, rotY, tx, tz, reach, halfWidth, cosCone) {
  const dx = tx - px;
  const dz = tz - pz;
  const fx = Math.sin(rotY);
  const fz = Math.cos(rotY);
  const fwd = dx * fx + dz * fz;
  if (fwd < -0.05 || fwd > reach) return false;
  const lat = Math.abs(dx * fz - dz * fx);
  if (lat > halfWidth) return false;
  const dist = Math.hypot(dx, dz);
  if (dist <= 1e-6) return true;
  return fwd / dist >= cosCone;
}

/**
 * Invert the rolling ball model `dv/dt = -(a + b * v)` to find initial ground speed
 * for a desired rolling distance `dist` (meters). Zero allocations.
 * @param {number} dist
 * @param {{ ball: { rollLinearDecel: number, rollExpDecay: number, restSpeed: number } }} tuning
 * @returns {number}
 */
export function speedForDistance(dist, tuning) {
  if (dist <= 0) return 0;
  // Thin-shell rolling inertia (I = 2/3 m r^2) makes effective rolling decel 0.6x of (a + b*v)
  const a = tuning.ball.rollLinearDecel * 0.6;
  const b = tuning.ball.rollExpDecay * 0.6;
  const vMin = tuning.ball.restSpeed ?? 0.05;
  if (b <= 1e-8) {
    return Math.sqrt(2 * a * dist + vMin * vMin);
  }
  // Initial guess from linear-only model
  let v = Math.sqrt(2 * a * dist);
  for (let iter = 0; iter < 8; iter++) {
    const d = v / b - (a / (b * b)) * Math.log(1 + (b / a) * v);
    const ddDv = v / (a + b * v);
    if (ddDv <= 1e-9) break;
    const nextV = v - (d - dist) / ddDv;
    if (Math.abs(nextV - v) < 1e-5) {
      v = nextV;
      break;
    }
    v = Math.max(vMin, nextV);
  }
  return v;
}

/**
 * Slide speed at elapsed time `t` under constant deceleration.
 * @param {number} v0
 * @param {number} decel
 * @param {number} t
 * @returns {number}
 */
export function slideSpeedAt(v0, decel, t) {
  return Math.max(0, v0 - decel * Math.max(0, t));
}

/**
 * Stopping distance of a slide starting at `v0` with constant deceleration `decel`.
 * @param {number} v0
 * @param {number} decel
 * @returns {number}
 */
export function slideStopDistance(v0, decel) {
  if (decel <= 1e-9 || v0 <= 0) return 0;
  return (v0 * v0) / (2 * decel);
}

/**
 * 2D circle/capsule-vs-segment intersection test in XZ plane.
 * Returns true if distance from `(cx, cz)` to segment `(ax, az)-(bx, bz)` <= `radius`.
 * @param {number} cx
 * @param {number} cz
 * @param {number} radius
 * @param {number} ax
 * @param {number} az
 * @param {number} bx
 * @param {number} bz
 * @returns {boolean}
 */
export function circleVsSegment2D(cx, cz, radius, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = clamp(((cx - ax) * abx + (cz - az) * abz) / lenSq, 0, 1);
  }
  const px = ax + abx * t;
  const pz = az + abz * t;
  const dx = cx - px;
  const dz = cz - pz;
  return dx * dx + dz * dz <= radius * radius;
}

/**
 * Angle in degrees [0, 180] between carrier's facing and vector carrier -> tackler.
 * 0 = tackler is directly in front of carrier; 180 = directly behind.
 * @param {number} carrierRotY
 * @param {number} cx
 * @param {number} cz
 * @param {number} tx
 * @param {number} tz
 * @returns {number}
 */
export function carrierApproachAngleDeg(carrierRotY, cx, cz, tx, tz) {
  const dx = tx - cx;
  const dz = tz - cz;
  const len = Math.hypot(dx, dz);
  if (len <= 1e-6) return 0;
  const fx = Math.sin(carrierRotY);
  const fz = Math.cos(carrierRotY);
  const cosA = clamp((fx * dx + fz * dz) / len, -1, 1);
  return (Math.acos(cosA) * 180) / Math.PI;
}

/**
 * Compute slide foul severity in [0, 1].
 * @param {number} relSpeed
 * @param {number} angleDeg
 * @param {boolean} playerFirst
 * @param {{
 *   sevSpeed: number,
 *   sevAngle: number,
 *   sevFirst: number,
 *   sevSpeedRef: number,
 *   sevAngleStartDeg: number,
 *   sevAngleSpanDeg: number,
 * }} slideCfg
 * @returns {number}
 */
export function computeFoulSeverity(relSpeed, angleDeg, playerFirst, slideCfg) {
  const speedTerm = slideCfg.sevSpeed * (relSpeed / Math.max(1e-6, slideCfg.sevSpeedRef));
  const angleTerm =
    slideCfg.sevAngle *
    clamp((angleDeg - slideCfg.sevAngleStartDeg) / Math.max(1e-6, slideCfg.sevAngleSpanDeg), 0, 1);
  const firstTerm = playerFirst ? slideCfg.sevFirst : 0;
  return clamp(speedTerm + angleTerm + firstTerm, 0, 1);
}
