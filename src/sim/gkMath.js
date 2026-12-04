// @ts-check
import { GK_DIVES } from './state.js';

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
 * Standard cubic smoothstep over [edge0, edge1].
 * @param {number} edge0
 * @param {number} edge1
 * @param {number} x
 * @returns {number}
 */
export function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute goalkeeper SET target position (bisector + near-post bias + tight-corner hug).
 * `defendDir`: +1 for Team A (defends -halfLength, faces +x), -1 for Team B (defends +halfLength, faces -x).
 * Zero allocations (writes into `out`).
 * @param {number} ballX
 * @param {number} ballZ
 * @param {number} goalX
 * @param {number} defendDir
 * @param {number} goalWidth
 * @param {number} boxHalfW
 * @param {{
 *   offsetBase: number,
 *   offsetRange: number,
 *   offsetMin: number,
 *   offsetMax: number,
 *   offsetRefDist: number,
 *   nearPostBias: number,
 *   lineMin: number,
 *   hugNearPostFrac: number,
 *   tightCornerDist: number,
 * }} posCfg
 * @param {number} nearPostAngleRad
 * @param {{ x: number, z: number, offset: number }} out
 */
export function computeGkPosition(
  ballX,
  ballZ,
  goalX,
  defendDir,
  goalWidth,
  boxHalfW,
  posCfg,
  nearPostAngleRad,
  out
) {
  const halfGoal = goalWidth * 0.5;
  const dx = ballX - goalX;
  const distBG = Math.hypot(dx, ballZ);
  const offset = clamp(
    posCfg.offsetBase + posCfg.offsetRange * (1 - distBG / Math.max(1e-6, posCfg.offsetRefDist)),
    posCfg.offsetMin,
    posCfg.offsetMax
  );

  // Tight corner override
  if (Math.abs(dx) < posCfg.tightCornerDist && Math.abs(ballZ) > halfGoal + 1.0) {
    const nearZ = ballZ >= 0 ? halfGoal : -halfGoal;
    const vx = ballX - goalX;
    const vz = ballZ - nearZ;
    const vLen = Math.hypot(vx, vz) || 1;
    const hugDist = 1.05;
    let tx = goalX + (vx / vLen) * hugDist * posCfg.hugNearPostFrac + defendDir * posCfg.lineMin * (1 - posCfg.hugNearPostFrac);
    let tz = nearZ + (vz / vLen) * hugDist * posCfg.hugNearPostFrac;
    const offLine = clamp(defendDir * (tx - goalX), posCfg.lineMin, 6.0);
    tx = goalX + defendDir * offLine;
    tz = clamp(tz, -boxHalfW, boxHalfW);
    out.x = tx;
    out.z = tz;
    out.offset = offLine;
    return;
  }

  // Unit vectors from ball toward each post
  const d1x = goalX - ballX;
  const d1z = -halfGoal - ballZ;
  const l1 = Math.hypot(d1x, d1z) || 1;
  const u1x = d1x / l1;
  const u1z = d1z / l1;

  const d2x = goalX - ballX;
  const d2z = halfGoal - ballZ;
  const l2 = Math.hypot(d2x, d2z) || 1;
  const u2x = d2x / l2;
  const u2z = d2z / l2;

  const angleToAxis = Math.atan2(Math.abs(ballZ), Math.max(0.01, defendDir * (ballX - goalX)));
  let aimX;
  let aimZ;
  if (angleToAxis > nearPostAngleRad) {
    const nearIsPos = ballZ >= 0;
    const nearX = nearIsPos ? u2x : u1x;
    const nearZ = nearIsPos ? u2z : u1z;
    const farX = nearIsPos ? u1x : u2x;
    const farZ = nearIsPos ? u1z : u2z;
    const wNear = posCfg.nearPostBias;
    const wFar = 1 - wNear;
    aimX = wNear * nearX + wFar * farX;
    aimZ = wNear * nearZ + wFar * farZ;
  } else {
    aimX = u1x + u2x;
    aimZ = u1z + u2z;
  }
  const aimLen = Math.hypot(aimX, aimZ) || 1;
  aimX /= aimLen;
  aimZ /= aimLen;

  // Step outward from goal centre along -aim (toward the ball)
  let tx = goalX - aimX * offset;
  let tz = -aimZ * offset;
  const offLine = clamp(defendDir * (tx - goalX), posCfg.lineMin, 6.0);
  tx = goalX + defendDir * offLine;
  tz = clamp(tz, -boxHalfW, boxHalfW);
  out.x = tx;
  out.z = tz;
  out.offset = offLine;
}

/**
 * Compute goalkeeper rush score S = Pfirst - lobScale * Plob (spec 5.6).
 * @param {number} tGK
 * @param {number} tAttacker
 * @param {number} offsetFromLine
 * @param {number} shootStat
 * @param {{ reachLogisticScale: number, lobScale: number }} rushCfg
 * @param {{ score: number, pFirst: number, pLob: number }} out
 */
export function computeRushScore(tGK, tAttacker, offsetFromLine, shootStat, rushCfg, out) {
  const scale = Math.max(1e-6, rushCfg.reachLogisticScale);
  const pFirst = 1 / (1 + Math.exp(-(tAttacker - tGK) / scale));
  const pLob = clamp(offsetFromLine / 6.0, 0, 1) * clamp(shootStat, 0, 1);
  out.pFirst = pFirst;
  out.pLob = pLob;
  out.score = pFirst - rushCfg.lobScale * pLob;
}

/**
 * Compute shot deception in [0, 1] from angular velocity magnitude and knuckle amplitude.
 * @param {number} angVelMag
 * @param {number} knuckleAmp
 * @param {{ deceptionSpin: number, deceptionKnuckle: number }} reactCfg
 * @returns {number}
 */
export function computeShotDeception(angVelMag, knuckleAmp, reactCfg) {
  const spinTerm = (angVelMag / Math.max(1e-6, reactCfg.deceptionSpin)) * 0.6;
  const knuckleTerm = knuckleAmp > 0 ? reactCfg.deceptionKnuckle : 0;
  return clamp(spinTerm + knuckleTerm, 0, 1);
}

/**
 * Compute goalkeeper reaction delay (seconds) from reflex stat, shot deception, and optional incoming shot speed.
 * @param {number} gkReflex
 * @param {number} deception
 * @param {{ elite: number, poor: number, deceptionMult: number, speedRefLow?: number, speedRefHigh?: number, speedMultLow?: number, speedMultHigh?: number }} reactCfg
 * @param {number} [shotSpeed]
 * @returns {number}
 */
export function computeReactionDelay(gkReflex, deception, reactCfg, shotSpeed) {
  const base = lerp(reactCfg.elite, reactCfg.poor, 1 - clamp(gkReflex, 0, 1));
  let speedMult = 1.0;
  if (shotSpeed !== undefined) {
    const low = reactCfg.speedRefLow ?? 14.0;
    const high = reactCfg.speedRefHigh ?? 32.0;
    const speedT = clamp((shotSpeed - low) / Math.max(1e-6, high - low), 0, 1);
    speedMult = lerp(reactCfg.speedMultLow ?? 1.18, reactCfg.speedMultHigh ?? 0.92, speedT);
  }
  return base * (1 + reactCfg.deceptionMult * clamp(deception, 0, 1)) * speedMult;
}

/**
 * Classify goalkeeper dive kind from crossing offset, height, distance, and speed.
 * @param {number} lateralOffsetZ
 * @param {number} targetY
 * @param {number} shotDist
 * @param {number} shotSpeed
 * @param {number} arrivalT
 * @param {number} tReact
 * @param {{ lowY: number, highY: number, cornerZ: number, stepZ: number }} diveCfg
 * @param {{ maxDist: number, minSpeed: number }} reflexCfg
 * @returns {number}
 */
export function classifyDiveKind(
  lateralOffsetZ,
  targetY,
  shotDist,
  shotSpeed,
  arrivalT,
  tReact,
  diveCfg,
  reflexCfg
) {
  if (shotDist < reflexCfg.maxDist && shotSpeed > reflexCfg.minSpeed && arrivalT < tReact) {
    return GK_DIVES.REFLEX;
  }
  const absLat = Math.abs(lateralOffsetZ);
  if (absLat < diveCfg.stepZ) {
    return GK_DIVES.STEP;
  }
  if (targetY < diveCfg.lowY && absLat > diveCfg.cornerZ) {
    return GK_DIVES.LOW;
  }
  if (targetY > diveCfg.highY) {
    return GK_DIVES.HIGH;
  }
  return GK_DIVES.LOW;
}

/**
 * Instantaneous dive speed at elapsed dive time `t`.
 * @param {number} t
 * @param {{ speedStart: number, speedPeak: number, rampSeconds: number }} diveCfg
 * @returns {number}
 */
export function diveSpeedAt(t, diveCfg) {
  const frac = clamp(t / Math.max(1e-6, diveCfg.rampSeconds), 0, 1);
  return lerp(diveCfg.speedStart, diveCfg.speedPeak, frac);
}

/**
 * Total lateral distance covered by body + extended arm at dive time `t`.
 * @param {number} t
 * @param {number} reachMult
 * @param {{ speedStart: number, speedPeak: number, rampSeconds: number, reachH: number, extendSeconds: number }} diveCfg
 * @returns {number}
 */
export function diveCoverageAt(t, reachMult, diveCfg) {
  const tt = Math.max(0, t);
  const ramp = Math.max(1e-6, diveCfg.rampSeconds);
  let bodyDist = 0;
  if (tt <= ramp) {
    const vEnd = diveSpeedAt(tt, diveCfg);
    bodyDist = 0.5 * (diveCfg.speedStart + vEnd) * tt;
  } else {
    bodyDist = 0.5 * (diveCfg.speedStart + diveCfg.speedPeak) * ramp + diveCfg.speedPeak * (tt - ramp);
  }
  const ext = smoothstep(0, diveCfg.extendSeconds, tt);
  return bodyDist + diveCfg.reachH * reachMult * ext;
}

/**
 * Catch probability for a saveable shot (spec 5.8.5).
 * Returns 0 if catch preconditions are not met.
 * @param {number} speed
 * @param {number} handsDist
 * @param {number} ballY
 * @param {number} deception
 * @param {number} gkHandling
 * @param {{
 *   maxSpeed: number,
 *   handsMax: number,
 *   minY: number,
 *   maxY: number,
 *   base: number,
 *   perSpeed: number,
 *   speedRef: number,
 *   deceptionK: number,
 *   handlingBonus: number,
 *   minP: number,
 *   maxP: number,
 * }} catchCfg
 * @returns {number}
 */
export function computeCatchProb(speed, handsDist, ballY, deception, gkHandling, catchCfg) {
  if (
    speed >= catchCfg.maxSpeed ||
    handsDist >= catchCfg.handsMax ||
    ballY < catchCfg.minY ||
    ballY > catchCfg.maxY
  ) {
    return 0;
  }
  const p =
    catchCfg.base -
    catchCfg.perSpeed * (speed - catchCfg.speedRef) -
    catchCfg.deceptionK * deception +
    catchCfg.handlingBonus * (gkHandling - 0.75);
  return clamp(p, catchCfg.minP, catchCfg.maxP);
}

/**
 * Compute parry velocity away from goal toward the nearest touchline (never across goalmouth).
 * Zero allocations (writes into `out`).
 * @param {number} ballVx
 * @param {number} ballVz
 * @param {number} ballZ
 * @param {number} defendDir
 * @param {number} angleRad
 * @param {number} jitterRad
 * @param {number} speedMult
 * @param {number} zDeadband
 * @param {{ vx: number, vy: number, vz: number }} out
 */
export function computeParryVel(
  ballVx,
  ballVz,
  ballZ,
  defendDir,
  angleRad,
  jitterRad,
  speedMult,
  zDeadband,
  out
) {
  let touchSign = 1;
  if (Math.abs(ballZ) >= zDeadband) {
    touchSign = ballZ >= 0 ? 1 : -1;
  } else if (Math.abs(ballVz) > 1e-4) {
    touchSign = ballVz >= 0 ? 1 : -1;
  }
  const theta = clamp(angleRad + jitterRad, 0.08, Math.PI * 0.48);
  const ox = defendDir * Math.cos(theta);
  const oz = touchSign * Math.sin(theta);
  const spd = Math.hypot(ballVx, ballVz) * speedMult;
  out.vx = ox * spd;
  out.vy = 1.5;
  out.vz = oz * spd;
}

/**
 * Exact 3D closest distance squared between segment A (a0 -> a1) and segment B (b0 -> b1).
 * Ericson's Real-Time Collision Detection algorithm. Zero allocations.
 * @param {number} ax0
 * @param {number} ay0
 * @param {number} az0
 * @param {number} ax1
 * @param {number} ay1
 * @param {number} az1
 * @param {number} bx0
 * @param {number} by0
 * @param {number} bz0
 * @param {number} bx1
 * @param {number} by1
 * @param {number} bz1
 * @param {{ s: number, t: number }} [outParams]
 * @returns {number}
 */
export function segmentToSegmentDistSq(
  ax0,
  ay0,
  az0,
  ax1,
  ay1,
  az1,
  bx0,
  by0,
  bz0,
  bx1,
  by1,
  bz1,
  outParams
) {
  const d1x = ax1 - ax0;
  const d1y = ay1 - ay0;
  const d1z = az1 - az0;
  const d2x = bx1 - bx0;
  const d2y = by1 - by0;
  const d2z = bz1 - bz0;
  const rx = ax0 - bx0;
  const ry = ay0 - by0;
  const rz = az0 - bz0;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-12 && e <= 1e-12) {
    if (outParams) {
      outParams.s = 0;
      outParams.t = 0;
    }
    return rx * rx + ry * ry + rz * rz;
  }

  if (a <= 1e-12) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  if (outParams) {
    outParams.s = s;
    outParams.t = t;
  }

  const cx = rx + d1x * s - d2x * t;
  const cy = ry + d1y * s - d2y * t;
  const cz = rz + d1z * s - d2z * t;
  return cx * cx + cy * cy + cz * cz;
}
