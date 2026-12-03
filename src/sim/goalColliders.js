// @ts-check
import { nextRange } from './rng.js';
import { emit, EVENT_TYPES } from './events.js';

/**
 * @typedef {Object} GoalSweepHit
 * @property {boolean} hit
 * @property {number} t
 * @property {number} nx
 * @property {number} ny
 * @property {number} nz
 * @property {number} colliderIndex
 * @property {boolean} isCrossbar
 * @property {number} postX
 * @property {number} postZ
 */

// Preallocated scratch for sweepBallAgainstCapsule (zero per-tick allocation)
const _capHit = {
  t: Infinity,
  nx: 0,
  ny: 0,
  nz: 0,
};

/**
 * Analytic ray vs. sphere sweep for capsule end caps.
 * Writes earliest hit in [0, dt] if strictly earlier than `best.t`.
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} vx
 * @param {number} vy
 * @param {number} vz
 * @param {number} dt
 * @param {number} cx
 * @param {number} cy
 * @param {number} cz
 * @param {number} radius
 * @param {{ t: number, nx: number, ny: number, nz: number }} best
 */
function sweepSphere(px, py, pz, vx, vy, vz, dt, cx, cy, cz, radius, best) {
  const ocx = px - cx;
  const ocy = py - cy;
  const ocz = pz - cz;
  const c0 = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  const vn = vx * ocx + vy * ocy + vz * ocz;

  if (c0 <= 0) {
    if (vn < 0 && 0 < best.t) {
      const len = Math.hypot(ocx, ocy, ocz) || 1;
      best.t = 0;
      best.nx = ocx / len;
      best.ny = ocy / len;
      best.nz = ocz / len;
    }
    return;
  }

  const a = vx * vx + vy * vy + vz * vz;
  if (a <= 1e-12) return;
  const b = 2 * vn;
  const disc = b * b - 4 * a * c0;
  if (disc < 0) return;

  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t >= 0 && t <= dt && t < best.t) {
    const hx = ocx + vx * t;
    const hy = ocy + vy * t;
    const hz = ocz + vz * t;
    const len = Math.hypot(hx, hy, hz) || 1;
    best.t = t;
    best.nx = hx / len;
    best.ny = hy / len;
    best.nz = hz / len;
  }
}

/**
 * Analytic ray vs. inflated capsule (cylinder body + 2 end-cap spheres).
 * Writes earliest hit into `_capHit`. Returns true if hit in [0, dt].
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} vx
 * @param {number} vy
 * @param {number} vz
 * @param {number} dt
 * @param {number} ax
 * @param {number} ay
 * @param {number} az
 * @param {number} bx
 * @param {number} by
 * @param {number} bz
 * @param {number} radius
 * @returns {boolean}
 */
function sweepCapsule(px, py, pz, vx, vy, vz, dt, ax, ay, az, bx, by, bz, radius) {
  _capHit.t = Infinity;

  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLen = Math.hypot(abx, aby, abz);
  const invLen = 1 / abLen;
  const ux = abx * invLen;
  const uy = aby * invLen;
  const uz = abz * invLen;

  const aox = px - ax;
  const aoy = py - ay;
  const aoz = pz - az;

  const aoDotU = aox * ux + aoy * uy + aoz * uz;
  const vDotU = vx * ux + vy * uy + vz * uz;

  const aoPerpX = aox - aoDotU * ux;
  const aoPerpY = aoy - aoDotU * uy;
  const aoPerpZ = aoz - aoDotU * uz;

  const vPerpX = vx - vDotU * ux;
  const vPerpY = vy - vDotU * uy;
  const vPerpZ = vz - vDotU * uz;

  const a = vPerpX * vPerpX + vPerpY * vPerpY + vPerpZ * vPerpZ;
  const halfB = aoPerpX * vPerpX + aoPerpY * vPerpY + aoPerpZ * vPerpZ;
  const c = aoPerpX * aoPerpX + aoPerpY * aoPerpY + aoPerpZ * aoPerpZ - radius * radius;

  if (c <= 0 && aoDotU >= 0 && aoDotU <= abLen) {
    if (halfB < 0) {
      const len = Math.hypot(aoPerpX, aoPerpY, aoPerpZ) || 1;
      _capHit.t = 0;
      _capHit.nx = aoPerpX / len;
      _capHit.ny = aoPerpY / len;
      _capHit.nz = aoPerpZ / len;
    }
  } else if (a > 1e-12) {
    const disc = halfB * halfB - a * c;
    if (disc >= 0) {
      const tCyl = (-halfB - Math.sqrt(disc)) / a;
      if (tCyl >= 0 && tCyl <= dt) {
        const sHit = aoDotU + vDotU * tCyl;
        if (sHit >= 0 && sHit <= abLen && tCyl < _capHit.t) {
          const rx = aoPerpX + vPerpX * tCyl;
          const ry = aoPerpY + vPerpY * tCyl;
          const rz = aoPerpZ + vPerpZ * tCyl;
          const len = Math.hypot(rx, ry, rz) || 1;
          _capHit.t = tCyl;
          _capHit.nx = rx / len;
          _capHit.ny = ry / len;
          _capHit.nz = rz / len;
        }
      }
    }
  }

  sweepSphere(px, py, pz, vx, vy, vz, dt, ax, ay, az, radius, _capHit);
  sweepSphere(px, py, pz, vx, vy, vz, dt, bx, by, bz, radius, _capHit);

  return _capHit.t <= dt;
}

/**
 * Analytic swept ball vs. all 6 goal frame capsules (2 posts + 1 crossbar per goal).
 * Zero heap allocation; writes result into `out`.
 * @param {Float64Array} pos
 * @param {Float64Array} vel
 * @param {number} dt
 * @param {number} ballRadius
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {{ postRadius: number }} ballCfg
 * @param {GoalSweepHit} out
 * @returns {boolean}
 */
export function sweepBallAgainstGoals(pos, vel, dt, ballRadius, geometry, ballCfg, out) {
  out.hit = false;
  out.t = Infinity;
  out.nx = 0;
  out.ny = 0;
  out.nz = 0;
  out.colliderIndex = -1;
  out.isCrossbar = false;
  out.postX = 0;
  out.postZ = 0;

  if (dt <= 0) return false;

  const px = pos[0];
  const py = pos[1];
  const pz = pos[2];
  const vx = vel[0];
  const vy = vel[1];
  const vz = vel[2];

  const halfL = geometry.halfLength;
  const halfGW = geometry.halfGoalWidth;
  const gH = geometry.goalHeight;
  const R = ballRadius + ballCfg.postRadius;

  for (let g = 0; g < 2; g++) {
    const gx = g === 0 ? -halfL : halfL;
    const baseIdx = g * 3;

    // Post -Z
    if (sweepCapsule(px, py, pz, vx, vy, vz, dt, gx, 0, -halfGW, gx, gH, -halfGW, R)) {
      if (_capHit.t < out.t) {
        out.hit = true;
        out.t = _capHit.t;
        out.nx = _capHit.nx;
        out.ny = _capHit.ny;
        out.nz = _capHit.nz;
        out.colliderIndex = baseIdx;
        out.isCrossbar = false;
        out.postX = gx;
        out.postZ = -halfGW;
      }
    }

    // Post +Z
    if (sweepCapsule(px, py, pz, vx, vy, vz, dt, gx, 0, halfGW, gx, gH, halfGW, R)) {
      if (_capHit.t < out.t) {
        out.hit = true;
        out.t = _capHit.t;
        out.nx = _capHit.nx;
        out.ny = _capHit.ny;
        out.nz = _capHit.nz;
        out.colliderIndex = baseIdx + 1;
        out.isCrossbar = false;
        out.postX = gx;
        out.postZ = halfGW;
      }
    }

    // Crossbar
    if (sweepCapsule(px, py, pz, vx, vy, vz, dt, gx, gH, -halfGW, gx, gH, halfGW, R)) {
      if (_capHit.t < out.t) {
        out.hit = true;
        out.t = _capHit.t;
        out.nx = _capHit.nx;
        out.ny = _capHit.ny;
        out.nz = _capHit.nz;
        out.colliderIndex = baseIdx + 2;
        out.isCrossbar = true;
        out.postX = gx;
        out.postZ = 0;
      }
    }
  }

  return out.hit;
}

/**
 * Apply post/crossbar reflection response with jitter and inside-post bias.
 * Zero heap allocation.
 * @param {import('./state.js').MatchState} state
 * @param {GoalSweepHit} hitInfo
 * @param {{ postRestitution: number, postTangentialKeep: number, postJitterDeg: number, insidePostBias: number, insidePostBiasDeg: number, insidePostRestitution: number, insidePostMinSpeed: number }} ballCfg
 */
export function resolveGoalPostHit(state, hitInfo, ballCfg) {
  const vel = state.ball.vel;
  let vx = vel[0];
  let vy = vel[1];
  let vz = vel[2];

  let nx = hitInfo.nx;
  let ny = hitInfo.ny;
  let nz = hitInfo.nz;

  let vn = vx * nx + vy * ny + vz * nz;
  if (vn >= 0) return;

  const impactSpeed = Math.hypot(vx, vy, vz);

  // Check inside-post bias BEFORE normal jitter so classification is clean // spec 9.1.4
  const goalDirX = Math.sign(hitInfo.postX);
  let useBias = false;
  let e = ballCfg.postRestitution;
  if (
    ballCfg.insidePostBias === 1 &&
    impactSpeed > ballCfg.insidePostMinSpeed &&
    goalDirX * vx > 0
  ) {
    const innerFacing = hitInfo.isCrossbar
      ? ny < -0.3
      : nz * -Math.sign(hitInfo.postZ) > 0.3;
    if (innerFacing) {
      e = ballCfg.insidePostRestitution;
      useBias = true;
    }
  }

  // Perturb normal by small random rotation up to +/- postJitterDeg // spec 2.3
  const maxJitterRad = (ballCfg.postJitterDeg * Math.PI) / 180;
  if (maxJitterRad > 0) {
    const j1 = nextRange(state.rng, -maxJitterRad, maxJitterRad);
    const j2 = nextRange(state.rng, -maxJitterRad, maxJitterRad);
    // Construct two orthogonal tangent axes to n
    let tx = 0;
    let ty = 1;
    let tz = 0;
    if (Math.abs(ny) > 0.9) {
      tx = 1;
      ty = 0;
    }
    // t1 = cross(n, up)
    let t1x = ny * tz - nz * ty;
    let t1y = nz * tx - nx * tz;
    let t1z = nx * ty - ny * tx;
    const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
    t1x /= t1Len;
    t1y /= t1Len;
    t1z /= t1Len;
    // t2 = cross(n, t1)
    const t2x = ny * t1z - nz * t1y;
    const t2y = nz * t1x - nx * t1z;
    const t2z = nx * t1y - ny * t1x;

    const pnx = nx + j1 * t1x + j2 * t2x;
    const pny = ny + j1 * t1y + j2 * t2y;
    const pnz = nz + j1 * t1z + j2 * t2z;
    const pLen = Math.hypot(pnx, pny, pnz) || 1;
    nx = pnx / pLen;
    ny = pny / pLen;
    nz = pnz / pLen;

    vn = vx * nx + vy * ny + vz * nz;
    if (vn >= 0) return;
  }

  // Reflect and scale tangential component // spec 2.3
  const vRefX = vx - (1 + e) * vn * nx;
  const vRefY = vy - (1 + e) * vn * ny;
  const vRefZ = vz - (1 + e) * vn * nz;

  const vRefDotN = vRefX * nx + vRefY * ny + vRefZ * nz;
  const vRefNx = vRefDotN * nx;
  const vRefNy = vRefDotN * ny;
  const vRefNz = vRefDotN * nz;

  const keep = ballCfg.postTangentialKeep;
  let newVx = vRefNx + (vRefX - vRefNx) * keep;
  let newVy = vRefNy + (vRefY - vRefNy) * keep;
  let newVz = vRefNz + (vRefZ - vRefNz) * keep;

  // Inside-post bias: rotate reflected velocity direction toward goal center line // spec 9.1.4
  if (useBias) {
    const newSpeed = Math.hypot(newVx, newVy, newVz);
    if (newSpeed > 1e-6) {
      const ux = newVx / newSpeed;
      const uy = newVy / newSpeed;
      const uz = newVz / newSpeed;

      const dotGoal = Math.min(1, Math.max(-1, ux * goalDirX));
      const theta = Math.acos(dotGoal);
      const biasRad = (ballCfg.insidePostBiasDeg * Math.PI) / 180;
      const rot = Math.min(theta, biasRad);

      if (rot > 1e-6) {
        // Perpendicular component of targetDir = (goalDirX, 0, 0) orthogonal to u
        let px = goalDirX - dotGoal * ux;
        let py = -dotGoal * uy;
        let pz = -dotGoal * uz;
        const pLen = Math.hypot(px, py, pz);
        if (pLen > 1e-6) {
          px /= pLen;
          py /= pLen;
          pz /= pLen;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          newVx = (ux * cosR + px * sinR) * newSpeed;
          newVy = (uy * cosR + py * sinR) * newSpeed;
          newVz = (uz * cosR + pz * sinR) * newSpeed;
        }
      }
    }
  }

  vel[0] = newVx;
  vel[1] = newVy;
  vel[2] = newVz;

  emit(state, EVENT_TYPES.POST_HIT, impactSpeed, 0, 0, 0, hitInfo.colliderIndex);
}

/**
 * Critically damped spring-damper net pocket containment (back, sides, roof).
 * Note: Out-of-pocket exterior netting (ball hitting behind/beside goal frame from outside)
 * is not collidable in this phase.
 * Zero heap allocation.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {number} ballRadius
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {{ mass: number, netStiffness: number, netStretchMax: number }} ballCfg
 */
export function applyNetPocket(state, dt, ballRadius, geometry, ballCfg) {
  const b = state.ball;
  const pos = b.pos;
  const vel = b.vel;
  const x = pos[0];
  const y = pos[1];
  const z = pos[2];

  const halfL = geometry.halfLength;
  const halfGW = geometry.halfGoalWidth;
  const gH = geometry.goalHeight;
  const gD = geometry.goalDepth;
  const maxStretch = ballCfg.netStretchMax;

  const insidePocketVolume =
    Math.abs(x) > halfL &&
    Math.abs(x) < halfL + gD + maxStretch &&
    Math.abs(z) < halfGW &&
    y < gH;

  if (!insidePocketVolume && b.goalLatched !== 1) {
    b.netStretch = 0;
    return;
  }

  const k = ballCfg.netStiffness;
  const m = ballCfg.mass;
  const c = 2 * Math.sqrt(k * m); // critically damped // spec 9.1.5
  let maxPen = 0;

  // Back wall (|x| = halfLength + goalDepth)
  const goalSign = x >= 0 ? 1 : -1;
  let dBack = Math.abs(x) + ballRadius - (halfL + gD);
  if (dBack > 0) {
    if (dBack > maxStretch) {
      dBack = maxStretch;
      pos[0] = goalSign * (halfL + gD + maxStretch - ballRadius);
      if (goalSign * vel[0] > 0) {
        vel[0] = 0;
      }
    }
    const vnIn = goalSign * vel[0];
    const f = Math.max(0, k * dBack + c * vnIn);
    vel[0] -= (goalSign * f * dt) / m;
    if (dBack > maxPen) maxPen = dBack;
  }

  // Side walls (|z| = halfGoalWidth)
  const zSign = z >= 0 ? 1 : -1;
  let dSide = Math.abs(z) + ballRadius - halfGW;
  if (dSide > 0) {
    if (dSide > maxStretch) {
      dSide = maxStretch;
      pos[2] = zSign * (halfGW + maxStretch - ballRadius);
      if (zSign * vel[2] > 0) {
        vel[2] = 0;
      }
    }
    const vnIn = zSign * vel[2];
    const f = Math.max(0, k * dSide + c * vnIn);
    vel[2] -= (zSign * f * dt) / m;
    if (dSide > maxPen) maxPen = dSide;
  }

  // Roof (y = goalHeight)
  let dRoof = y + ballRadius - gH;
  if (dRoof > 0) {
    if (dRoof > maxStretch) {
      dRoof = maxStretch;
      pos[1] = gH + maxStretch - ballRadius;
      if (vel[1] > 0) {
        vel[1] = 0;
      }
    }
    const vnIn = vel[1];
    const f = Math.max(0, k * dRoof + c * vnIn);
    vel[1] -= (f * dt) / m;
    if (dRoof > maxPen) maxPen = dRoof;
  }

  // Keep latched ball from rolling back out through front mouth once inside pocket
  if (b.goalLatched === 1 && Math.abs(pos[0]) - ballRadius < halfL) {
    pos[0] = goalSign * (halfL + ballRadius);
    if (goalSign * vel[0] < 0) {
      vel[0] = 0;
    }
  }

  b.netStretch = maxPen;
}
