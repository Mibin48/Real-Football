// @ts-check
import { cyclesPerSecondAt } from './locomotion.js';

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Wrap angle into (-PI, PI].
 * @param {number} a
 * @returns {number}
 */
export function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

/**
 * Piecewise-linear touch aim distance D(speed) over touchDistanceAnchors, clamped at both ends.
 * @param {number} speed
 * @param {ReadonlyArray<ReadonlyArray<number>>} anchors
 * @returns {number}
 */
export function evaluateTouchDistance(speed, anchors) {
  const n = anchors.length;
  if (n === 0) return 0.45;
  if (speed <= anchors[0][0]) return anchors[0][1];
  const last = n - 1;
  if (speed >= anchors[last][0]) return anchors[last][1];
  for (let i = 0; i < last; i++) {
    const s0 = anchors[i][0];
    const s1 = anchors[i + 1][0];
    if (speed <= s1) {
      const t = (speed - s0) / Math.max(1e-9, s1 - s0);
      return anchors[i][1] + (anchors[i + 1][1] - anchors[i][1]) * t;
    }
  }
  return anchors[last][1];
}

/**
 * Compute touch interval T = clamp(N / (2 * cyclesPerSecondAt(speed)), min, max).
 * @param {number} speed
 * @param {number} nSteps
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function computeTouchInterval(speed, nSteps, tuning) {
  const bc = tuning.ballControl;
  const cps = cyclesPerSecondAt(speed, tuning);
  if (cps <= 1e-9) return bc.touchIntervalMax;
  return clamp(nSteps / (2 * cps), bc.touchIntervalMin, bc.touchIntervalMax);
}

/**
 * Compute trap quality q in [0, 1] (spec 2.5).
 * @param {number} controlStat
 * @param {number} relSpeed
 * @param {boolean} hasPressure
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig['ballControl']>} bc
 * @returns {number}
 */
export function computeTrapQuality(controlStat, relSpeed, hasPressure, bc) {
  const speedTerm = 1 - bc.passSpeedFactor * clamp(relSpeed / bc.passSpeedRef, 0, 1);
  const pressureTerm = 1 - bc.pressureFactor * (hasPressure ? 1 : 0);
  return clamp(controlStat * speedTerm * pressureTerm, 0, 1);
}

/**
 * Compute forward relative speed for a thigh trap so it lands `thighDropDistance` ahead.
 * @param {number} thighDropDistance
 * @param {number} thighHopVy
 * @param {number} gravity
 * @returns {number}
 */
export function computeThighTrapForwardSpeed(thighDropDistance, thighHopVy, gravity) {
  const flightTime = (2 * thighHopVy) / Math.max(1e-6, gravity);
  return thighDropDistance / flightTime;
}

/**
 * Compute vertical pop speed and forward relative speed for a chest trap.
 * @param {number} chestPopHeight
 * @param {number} chestForward
 * @param {number} gravity
 * @param {{ vy: number, forwardSpeed: number }} out
 */
export function computeChestTrapPop(chestPopHeight, chestForward, gravity, out) {
  const vy = Math.sqrt(2 * gravity * Math.max(0, chestPopHeight));
  const flightTime = (2 * vy) / Math.max(1e-6, gravity);
  out.vy = vy;
  out.forwardSpeed = flightTime > 1e-6 ? chestForward / flightTime : 0;
}

/**
 * Pure-roll angular velocity matching ballPhysics.js:
 * vcx = vx + wz * r = 0, vcz = vz - wx * r = 0.
 * @param {number} vx
 * @param {number} vz
 * @param {number} radius
 * @param {{ x: number, y: number, z: number }} out
 */
export function rollingSpinFor(vx, vz, radius, out) {
  out.x = vz / radius;
  out.y = 0;
  out.z = -vx / radius;
}

/**
 * Swept closest approach between ball segment P0->P1 and vertical player capsule (px, 0..H, pz).
 * Returns true if minimum distance <= combinedRadius, populating `out`.
 * @param {number} x0
 * @param {number} y0
 * @param {number} z0
 * @param {number} x1
 * @param {number} y1
 * @param {number} z1
 * @param {number} px
 * @param {number} pz
 * @param {number} capsuleHeight
 * @param {number} combinedRadius
 * @param {{ t: number, cx: number, cy: number, cz: number, nx: number, ny: number, nz: number, dist: number }} out
 * @returns {boolean}
 */
export function sweptBallVsCapsule(
  x0,
  y0,
  z0,
  x1,
  y1,
  z1,
  px,
  pz,
  capsuleHeight,
  combinedRadius,
  out
) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const segXzSq = dx * dx + dz * dz;

  let t = 0;
  if (segXzSq > 1e-12) {
    t = clamp(((px - x0) * dx + (pz - z0) * dz) / segXzSq, 0, 1);
  }

  // Evaluate candidate t (plus endpoints if vertical clamping could alter minimum)
  let bestT = t;
  let bestDistSq = Infinity;
  const checkT = (/** @type {number} */ cand) => {
    const cx = x0 + dx * cand;
    const cy = y0 + dy * cand;
    const cz = z0 + dz * cand;
    const capY = clamp(cy, 0, capsuleHeight);
    const ex = cx - px;
    const ey = cy - capY;
    const ez = cz - pz;
    const d2 = ex * ex + ey * ey + ez * ez;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestT = cand;
    }
  };

  checkT(t);
  if (Math.abs(dy) > 1e-9) {
    const tLow = clamp((0 - y0) / dy, 0, 1);
    const tHigh = clamp((capsuleHeight - y0) / dy, 0, 1);
    checkT(tLow);
    checkT(tHigh);
  }
  checkT(0);
  checkT(1);

  if (bestDistSq > combinedRadius * combinedRadius) {
    return false;
  }

  const cx = x0 + dx * bestT;
  const cy = y0 + dy * bestT;
  const cz = z0 + dz * bestT;
  const capY = clamp(cy, 0, capsuleHeight);
  let nx = cx - px;
  let ny = cy - capY;
  let nz = cz - pz;
  const dist = Math.sqrt(bestDistSq);
  if (dist > 1e-9) {
    nx /= dist;
    ny /= dist;
    nz /= dist;
  } else {
    nx = 0;
    ny = 0;
    nz = 1;
  }
  out.t = bestT;
  out.cx = cx;
  out.cy = cy;
  out.cz = cz;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  out.dist = dist;
  return true;
}

/**
 * Solve horizontal touch velocity (noise-free) so the ball reaches target at T.
 * @param {Object} params
 * @param {number} params.px
 * @param {number} params.pz
 * @param {number} params.pvx
 * @param {number} params.pvz
 * @param {number} params.predVx
 * @param {number} params.predVz
 * @param {number} params.bx
 * @param {number} params.bz
 * @param {number} params.dirX
 * @param {number} params.dirZ
 * @param {number} params.speed
 * @param {number} params.sprintMax
 * @param {number} params.jogSpeed
 * @param {number} params.controlStat
 * @param {number} params.D
 * @param {number} params.shieldOffsetX
 * @param {number} params.shieldOffsetZ
 * @param {number} params.T
 * @param {boolean} params.isTurn
 * @param {number} params.turnAngle
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig['ball']>} params.ballTuning
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig['ballControl']>} params.bc
 * @param {{ vx: number, vz: number, targetX: number, targetZ: number }} out
 */
export function solveTouch(params, out) {
  const {
    px,
    pz,
    pvx,
    pvz,
    predVx,
    predVz,
    bx,
    bz,
    dirX,
    dirZ,
    speed,
    sprintMax,
    jogSpeed,
    controlStat,
    D,
    shieldOffsetX,
    shieldOffsetZ,
    T,
    isTurn,
    turnAngle,
    ballTuning,
    bc,
  } = params;

  if (isTurn) {
    const tPrime = Math.min(T, 0.18);
    const dragBackRad = (150 * Math.PI) / 180;
    const isDragBack = turnAngle > dragBackRad;
    const tSpd = clamp(speed / Math.max(1e-6, sprintMax), 0, 1);
    const dTurn = isDragBack
      ? bc.dragBackBallDistance * (0.65 + 0.35 * tSpd)
      : Math.max(0.5, D * 0.6);
    const targetX = px + predVx * tPrime + dirX * dTurn + shieldOffsetX;
    const targetZ = pz + predVz * tPrime + dirZ * dTurn + shieldOffsetZ;
    const dx = targetX - bx;
    const dz = targetZ - bz;
    const dist = Math.hypot(dx, dz);
    const ux = dist > 1e-3 ? dx / dist : dirX;
    const uz = dist > 1e-3 ? dz / dist : dirZ;
    const predSpd = Math.hypot(predVx, predVz);
    const vGuess = dist / Math.max(1e-6, tPrime);
    const aDecel = 0.6 * (ballTuning.rollLinearDecel + ballTuning.rollExpDecay * vGuess);
    const exactSpd = vGuess + 0.5 * aDecel * tPrime;
    const minFloor =
      isDragBack && speed < 2.5
        ? Math.min(bc.turnTouchMinBallSpeed, vGuess + 0.05)
        : bc.turnTouchMinBallSpeed;
    const capSpd = Math.max(minFloor, predSpd * 1.35 + 2.0);
    const ballSpd = clamp(
      Math.max(bc.turnTouchBallSpeedFraction * predSpd, exactSpd),
      minFloor,
      capSpd
    );
    out.vx = ux * ballSpd;
    out.vz = uz * ballSpd;
    out.targetX = targetX;
    out.targetZ = targetZ;
    return;
  }

  const targetX = px + predVx * T + dirX * D + shieldOffsetX;
  const targetZ = pz + predVz * T + dirZ * D + shieldOffsetZ;
  const dx = targetX - bx;
  const dz = targetZ - bz;
  const dist = Math.hypot(dx, dz);
  const ux = dist > 1e-3 ? dx / dist : dirX;
  const uz = dist > 1e-3 ? dz / dist : dirZ;

  // Iterate once using midpoint speed over [0, T] for rolling decel (0.6 thin-shell inertia factor in ballPhysics)
  const vGuess = dist / Math.max(1e-6, T);
  let aDecel = 0.6 * (ballTuning.rollLinearDecel + ballTuning.rollExpDecay * vGuess);
  let vMag = dist / Math.max(1e-6, T) + 0.5 * aDecel * T;
  const vMid = Math.max(0, vMag - 0.5 * aDecel * T);
  aDecel = 0.6 * (ballTuning.rollLinearDecel + ballTuning.rollExpDecay * vMid);
  vMag = dist / Math.max(1e-6, T) + 0.5 * aDecel * T;

  let vx = ux * vMag;
  let vz = uz * vMag;

  // Cap relative speed |v_b - v_p| <= capDV
  const relX = vx - pvx;
  const relZ = vz - pvz;
  const relSpd = Math.hypot(relX, relZ);
  const tSpd = clamp((speed - jogSpeed) / Math.max(1e-6, sprintMax - jogSpeed), 0, 1);
  const capDV =
    (bc.touchDeltaVJog + (bc.touchDeltaVSprint - bc.touchDeltaVJog) * tSpd) *
    (1.15 - 0.25 * controlStat);
  if (relSpd > capDV && relSpd > 1e-9) {
    const scale = capDV / relSpd;
    vx = pvx + relX * scale;
    vz = pvz + relZ * scale;
  }

  out.vx = vx;
  out.vz = vz;
  out.targetX = targetX;
  out.targetZ = targetZ;
}
