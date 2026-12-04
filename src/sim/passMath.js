// @ts-check
import { computeAirAccel, rollingDecelAt } from './ballPhysics.js';
import { ROLES } from './state.js';
import { attackSign } from './sides.js';

const _simPos = new Float64Array(3);
const _simVel = new Float64Array(3);
const _simAng = new Float64Array(3);
const _simAccel = { x: 0, y: 0, z: 0 };
const _flightOut = { range: 0, lat: 0, time: 0 };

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
 * Normalized pass charge curve c(t) = min(1, (t / chargeSeconds)^chargeExponent).
 * @param {number} holdSeconds
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig['passing']>} ps
 * @returns {number}
 */
export function computeCharge(holdSeconds, ps) {
  if (holdSeconds <= 0) return 0;
  return Math.min(1, Math.pow(holdSeconds / ps.chargeSeconds, ps.chargeExponent));
}

/**
 * Integrate 1D rolling ball over `dist` using rollingDecelAt at 1/60 s steps.
 * Returns { arrivalSpeed, travelTime } into `out`.
 * @param {number} dist
 * @param {number} v0
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ arrivalSpeed: number, travelTime: number }} out
 */
function integrateGround1D(dist, v0, tuning, out) {
  if (dist <= 1e-6) {
    out.arrivalSpeed = v0;
    out.travelTime = 0;
    return;
  }
  const dt = 1 / 60;
  let x = 0;
  let v = Math.max(0, v0);
  let t = 0;
  while (x < dist && v > 1e-4 && t < 15) {
    const decel = rollingDecelAt(v, tuning);
    const vNext = Math.max(0, v - decel * dt);
    const dx = 0.5 * (v + vNext) * dt;
    if (x + dx >= dist) {
      const frac = dx > 1e-9 ? (dist - x) / dx : 0;
      t += frac * dt;
      v = v + (vNext - v) * frac;
      x = dist;
      break;
    }
    x += dx;
    v = vNext;
    t += dt;
  }
  out.arrivalSpeed = x >= dist ? v : 0;
  out.travelTime = x >= dist ? t : dist / Math.max(0.5, v0 * 0.5);
}

const _groundOut = { arrivalSpeed: 0, travelTime: 0 };

/**
 * Arrival speed (m/s) after rolling `dist` m from launch speed `v0`.
 * @param {number} dist
 * @param {number} v0
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function groundArrivalSpeed(dist, v0, tuning) {
  integrateGround1D(dist, v0, tuning, _groundOut);
  return _groundOut.arrivalSpeed;
}

/**
 * Ground travel time (s) over `dist` m from launch speed `v0`.
 * @param {number} dist
 * @param {number} v0
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function groundTravelTime(dist, v0, tuning) {
  integrateGround1D(dist, v0, tuning, _groundOut);
  return _groundOut.travelTime;
}

/**
 * Numerically solve launch speed v0 so ground arrival speed at `dist` equals `targetArrivalSpeed`,
 * clamped to [autoPowerMin, autoPowerMax].
 * @param {number} dist
 * @param {number} targetArrivalSpeed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function autoPower(dist, targetArrivalSpeed, tuning) {
  const ps = tuning.passing;
  let lo = ps.autoPowerMin;
  let hi = ps.autoPowerMax;
  if (groundArrivalSpeed(dist, lo, tuning) >= targetArrivalSpeed) return lo;
  if (groundArrivalSpeed(dist, hi, tuning) <= targetArrivalSpeed) return hi;

  for (let it = 0; it < 14; it++) {
    const mid = 0.5 * (lo + hi);
    if (groundArrivalSpeed(dist, mid, tuning) < targetArrivalSpeed) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Solve launch speed that comes to rest (~0.2 m/s) at `dist` (for corridor manual clamping).
 * @param {number} dist
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function stoppingPowerForDistance(dist, tuning) {
  let lo = 0.5;
  let hi = tuning.passing.autoPowerMax;
  for (let it = 0; it < 14; it++) {
    const mid = 0.5 * (lo + hi);
    if (groundArrivalSpeed(dist, mid, tuning) <= 0.25) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Loft elevation (radians) scaled by distance and clamped to [loftElevBase, loftElevMax].
 * @param {number} dist
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function loftElevationForDistance(dist, tuning) {
  const rad = tuning.passingRad;
  return clamp(rad.loftElevBase + rad.loftElevPerMeter * dist, rad.loftElevBase, rad.loftElevMax);
}

/**
 * Integrate first airborne arc to first ground contact (y <= r) using computeAirAccel at 1/120 s.
 * Launch direction is along +X rotated by `azOffsetRad`.
 * @param {number} speed
 * @param {number} elevRad
 * @param {number} azOffsetRad
 * @param {number} backspin
 * @param {number} curve
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ range: number, lat: number, time: number }} out
 */
export function simulateAirFlight(speed, elevRad, azOffsetRad, backspin, curve, tuning, out) {
  const r = tuning.ball.radius;
  const spinDecayAir = tuning.ball.spinDecayAir;
  const dt = 1 / 120;
  const cosEl = Math.cos(elevRad);
  const sinEl = Math.sin(elevRad);
  const cosAz = Math.cos(azOffsetRad);
  const sinAz = Math.sin(azOffsetRad);

  _simPos[0] = 0;
  _simPos[1] = r + 0.001;
  _simPos[2] = 0;
  _simVel[0] = speed * cosAz * cosEl;
  _simVel[1] = speed * sinEl;
  _simVel[2] = speed * sinAz * cosEl;
  _simAng[0] = -backspin * sinAz;
  _simAng[1] = -curve;
  _simAng[2] = backspin * cosAz;

  let t = 0;
  let prevX = 0;
  let prevY = _simPos[1];
  let prevZ = 0;
  const spinFactor = Math.exp(-spinDecayAir * dt);

  for (let step = 0; step < 600; step++) {
    prevX = _simPos[0];
    prevY = _simPos[1];
    prevZ = _simPos[2];

    computeAirAccel(_simVel, _simAng, tuning, _simAccel);
    _simVel[0] += _simAccel.x * dt;
    _simVel[1] += _simAccel.y * dt;
    _simVel[2] += _simAccel.z * dt;
    _simAng[0] *= spinFactor;
    _simAng[1] *= spinFactor;
    _simAng[2] *= spinFactor;

    _simPos[0] += _simVel[0] * dt;
    _simPos[1] += _simVel[1] * dt;
    _simPos[2] += _simVel[2] * dt;
    t += dt;

    if (step > 0 && _simPos[1] <= r && _simVel[1] < 0) {
      const denom = prevY - _simPos[1];
      const frac = denom > 1e-9 ? clamp((prevY - r) / denom, 0, 1) : 1;
      out.range = prevX + (_simPos[0] - prevX) * frac;
      out.lat = prevZ + (_simPos[2] - prevZ) * frac;
      out.time = t - dt + frac * dt;
      return;
    }
  }

  out.range = _simPos[0];
  out.lat = _simPos[2];
  out.time = t;
}

/**
 * Numerically solve launch speed and azimuth offset so first ground landing matches `dist`
 * even with drag and Magnus curve.
 * @param {number} dist
 * @param {number} elevRad
 * @param {number} backspin
 * @param {number} curve
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ speed: number, azOffsetRad: number, flightTime: number }} out
 */
export function flightSolve(dist, elevRad, backspin, curve, tuning, out) {
  const g = tuning.ball.gravity;
  const sin2El = Math.max(0.1, Math.sin(2 * elevRad));
  let s0 = clamp(Math.sqrt((dist * g) / sin2El) * 1.06, 6, 36);
  let s1 = clamp(s0 + 1.5, 6, 38);
  let azOffset = 0;

  simulateAirFlight(s0, elevRad, azOffset, backspin, curve, tuning, _flightOut);
  let f0 = _flightOut.range - dist;

  for (let it = 0; it < 4; it++) {
    simulateAirFlight(s1, elevRad, azOffset, backspin, curve, tuning, _flightOut);
    const f1 = _flightOut.range - dist;
    if (Math.abs(f1) < 0.05) {
      s0 = s1;
      break;
    }
    const df = f1 - f0;
    const sNext = Math.abs(df) > 1e-5 ? clamp(s1 - f1 * ((s1 - s0) / df), 4, 40) : s1;
    s0 = s1;
    f0 = f1;
    s1 = sNext;
  }

  let bestSpeed = s0;
  // Correct azimuth for lateral Magnus drift over 2 iterations
  for (let it = 0; it < 2; it++) {
    simulateAirFlight(bestSpeed, elevRad, azOffset, backspin, curve, tuning, _flightOut);
    const errAz = Math.atan2(_flightOut.lat, Math.max(1, _flightOut.range));
    azOffset -= errAz;
    // Re-adjust speed once for updated azOffset
    simulateAirFlight(bestSpeed, elevRad, azOffset, backspin, curve, tuning, _flightOut);
    const rangeErr = dist - _flightOut.range;
    bestSpeed = clamp(bestSpeed + rangeErr * 0.35, 4, 40);
  }

  simulateAirFlight(bestSpeed, elevRad, azOffset, backspin, curve, tuning, _flightOut);
  out.speed = bestSpeed;
  out.azOffsetRad = azOffset;
  out.flightTime = _flightOut.time;
}

/**
 * Iterative lead solver for ground/through passes.
 * @param {number} px
 * @param {number} pz
 * @param {number} rx
 * @param {number} rz
 * @param {number} rvx
 * @param {number} rvz
 * @param {number} attackDir
 * @param {number} v0
 * @param {boolean} isThrough
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ x: number, z: number, travelTime: number }} out
 */
export function solveLeadTarget(
  px,
  pz,
  rx,
  rz,
  rvx,
  rvz,
  attackDir,
  v0,
  isThrough,
  tuning,
  out
) {
  const lead = tuning.passing.lead;
  const rSpd = Math.hypot(rvx, rvz);
  if (rSpd < 0.05) {
    const dist = Math.hypot(rx - px, rz - pz);
    out.x = rx;
    out.z = rz;
    out.travelTime = groundTravelTime(dist, v0, tuning);
    return;
  }

  const lambda = isThrough ? lead.lambdaThrough : lead.lambdaGround;
  const extraX = isThrough && rSpd > lead.minReceiverSpeed ? attackDir * lead.throughExtra : 0;

  let tx = rx;
  let tz = rz;
  let t = groundTravelTime(Math.hypot(tx - px, tz - pz), v0, tuning);

  for (let it = 0; it < lead.iterations; it++) {
    let lx = rvx * t * lambda + extraX;
    let lz = rvz * t * lambda;
    const lMag = Math.hypot(lx, lz);
    if (lMag > lead.maxLead && lMag > 1e-9) {
      const s = lead.maxLead / lMag;
      lx *= s;
      lz *= s;
    }
    tx = rx + lx;
    tz = rz + lz;
    t = groundTravelTime(Math.hypot(tx - px, tz - pz), v0, tuning);
  }

  out.x = tx;
  out.z = tz;
  out.travelTime = t;
}

/**
 * Clamp target inside pitch corridor unless charge > overhitCharge.
 * @param {number} x
 * @param {number} z
 * @param {number} charge
 * @param {number} attackDir
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ x: number, z: number, clamped: boolean }} out
 */
export function clampCorridor(x, z, charge, attackDir, geometry, tuning, out) {
  const cor = tuning.passing.corridor;
  if (charge > cor.overhitCharge) {
    out.x = x;
    out.z = z;
    out.clamped = false;
    return;
  }
  const minZ = -geometry.halfWidth + cor.touchlineMargin;
  const maxZ = geometry.halfWidth - cor.touchlineMargin;
  const minX =
    attackDir > 0
      ? -geometry.halfLength + cor.touchlineMargin
      : -geometry.halfLength + cor.goalLineMargin;
  const maxX =
    attackDir > 0
      ? geometry.halfLength - cor.goalLineMargin
      : geometry.halfLength - cor.touchlineMargin;

  const cx = clamp(x, minX, maxX);
  const cz = clamp(z, minZ, maxZ);
  out.clamped = cx !== x || cz !== z;
  out.x = cx;
  out.z = cz;
}

/**
 * Point-to-segment distance in XZ.
 * @param {number} px
 * @param {number} pz
 * @param {number} ax
 * @param {number} az
 * @param {number} bx
 * @param {number} bz
 * @returns {{ dist: number, proj: number }}
 */
function pointToSegmentXZ(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= 1e-9) {
    return { dist: Math.hypot(px - ax, pz - az), proj: 0 };
  }
  const t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  const tc = clamp(t, 0, 1);
  const cx = ax + dx * tc;
  const cz = az + dz * tc;
  return { dist: Math.hypot(px - cx, pz - cz), proj: t };
}

/**
 * Compute target assist for `passerIdx` (zero per-call heap allocations).
 * @param {import('./state.js').MatchState} state
 * @param {number} passerIdx
 * @param {number} stickX
 * @param {number} stickZ
 * @param {number} passKind - 0 ground, 1 through, 2 lob
 * @param {number} prevTarget
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ target: number, score: number, openness: number, aimX: number, aimZ: number }} out
 */
export function computeAssist(state, passerIdx, stickX, stickZ, passKind, prevTarget, tuning, out) {
  const ps = tuning.passing;
  const rad = tuning.passingRad;
  const levelKey = /** @type {'high'|'medium'|'low'|'manual'} */ (ps.assistLevel);
  const levelCfg = ps.assistLevels[levelKey];
  const coneRad = rad.assistCones[levelKey];
  const p = state.players;
  const count = p.count;

  const i3 = passerIdx * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const team = p.team[passerIdx];
  const attackDir = attackSign(state, team);

  const stickMag = Math.hypot(stickX, stickZ);
  const useStick = stickMag > 0.35;
  const dirX = useStick ? stickX / stickMag : Math.sin(p.rotY[passerIdx]);
  const dirZ = useStick ? stickZ / stickMag : Math.cos(p.rotY[passerIdx]);
  const effectiveCone = useStick ? coneRad : Math.min(coneRad, rad.neutralCone);

  if (levelKey === 'manual' || coneRad <= 1e-6) {
    out.target = -1;
    out.score = 0;
    out.openness = 1;
    out.aimX = dirX;
    out.aimZ = dirZ;
    return;
  }

  const dPref =
    passKind === 1 ? ps.prefDistThrough : passKind === 2 ? ps.prefDistLob : ps.prefDistGround;
  const inv2SigmaSq = 1 / (2 * ps.distSigma * ps.distSigma);

  // Count local pressure opponents within pressureRadius of passer
  let pLocal = 0;
  const pressSq = ps.pressureRadius * ps.pressureRadius;
  for (let k = 0; k < count; k++) {
    if (p.team[k] === team) continue;
    const k3 = k * 3;
    const ox = p.pos[k3] - px;
    const oz = p.pos[k3 + 2] - pz;
    if (ox * ox + oz * oz <= pressSq) pLocal++;
  }

  let bestIdx = -1;
  let bestScore = -1;
  let bestOpen = 1;
  let prevScore = -1;
  let prevOpen = 1;
  let anyOutfield = false;

  // Pass 1: score outfield candidates (and remember if any pass the cone)
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1 && anyOutfield) break;
    for (let j = 0; j < count; j++) {
      if (j === passerIdx || p.team[j] !== team) continue;
      const isGK = p.role[j] === ROLES.GK;
      if (pass === 0 && isGK) continue;
      if (pass === 1 && !isGK) continue;

      const j3 = j * 3;
      const rx = p.pos[j3];
      const rz = p.pos[j3 + 2];
      const dx = rx - px;
      const dz = rz - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.2) continue;

      const cosT = clamp((dx * dirX + dz * dirZ) / dist, -1, 1);
      const theta = Math.acos(cosT);
      if (pass === 0) {
        if (theta > effectiveCone) continue;
        anyOutfield = true;
      } else {
        if (!useStick || theta > rad.gkMaxCone || theta > effectiveCone) continue;
      }

      const wAng = Math.cos((theta / Math.max(1e-6, effectiveCone)) * (Math.PI * 0.5));
      const dDiff = dist - dPref;
      const wDist = Math.exp(-(dDiff * dDiff) * inv2SigmaSq);

      // Predicted receiver pos for openness segment
      const predT = Math.min(dist / 16, 1.2);
      let leadX = p.vel[j3] * predT;
      let leadZ = p.vel[j3 + 2] * predT;
      const lMag = Math.hypot(leadX, leadZ);
      if (lMag > ps.lead.maxLead && lMag > 1e-9) {
        leadX *= ps.lead.maxLead / lMag;
        leadZ *= ps.lead.maxLead / lMag;
      }
      const predRx = rx + leadX;
      const predRz = rz + leadZ;

      let occ = 0;
      for (let k = 0; k < count; k++) {
        if (p.team[k] === team) continue;
        const k3 = k * 3;
        const seg = pointToSegmentXZ(p.pos[k3], p.pos[k3 + 2], px, pz, predRx, predRz);
        if (seg.proj >= 0 && seg.proj <= 1) {
          occ += Math.max(0, 1 - seg.dist / ps.openLaneRadius);
        }
      }
      const wOpen = clamp(1 - occ, ps.openMin, 1);

      let wProg = 1;
      if (pLocal === 0) {
        const fwdGain = (rx - px) * attackDir;
        wProg = Math.max(0.1, 1 + ps.progressLowPressure * (fwdGain / ps.progressNorm));
      } else {
        wProg = ps.openPressureMult * wOpen;
      }

      const score = wAng * wDist * wOpen * wProg;
      if (j === prevTarget) {
        prevScore = score;
        prevOpen = wOpen;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = j;
        bestOpen = wOpen;
      }
    }
  }

  if (prevTarget >= 0 && prevScore >= ps.hysteresis * bestScore && bestScore > 0) {
    bestIdx = prevTarget;
    bestScore = prevScore;
    bestOpen = prevOpen;
  }

  if (bestIdx < 0) {
    out.target = -1;
    out.score = 0;
    out.openness = 1;
    out.aimX = dirX;
    out.aimZ = dirZ;
    return;
  }

  const b3 = bestIdx * 3;
  const bx = p.pos[b3] - px;
  const bz = p.pos[b3 + 2] - pz;
  const bLen = Math.max(1e-6, Math.hypot(bx, bz));
  const tx = bx / bLen;
  const tz = bz / bLen;

  let alpha = levelCfg.alpha;
  if (stickMag > ps.manualBreakout) alpha *= 0.5;

  const ax = dirX * (1 - alpha) + tx * alpha;
  const az = dirZ * (1 - alpha) + tz * alpha;
  const aLen = Math.max(1e-6, Math.hypot(ax, az));

  out.target = bestIdx;
  out.score = bestScore;
  out.openness = bestOpen;
  out.aimX = ax / aLen;
  out.aimZ = az / aLen;
}

/**
 * Check if player `i` is in the cross zone and compute target zone point & sidespin.
 * @param {number} px
 * @param {number} pz
 * @param {number} stickZ
 * @param {number} attackDir
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./state.js').MatchState} state
 * @param {number} passerIdx
 * @param {number} assistAlpha
 * @param {{ inZone: boolean, x: number, z: number, zone: number, curve: number }} out
 */
export function computeCrossInfo(
  px,
  pz,
  stickZ,
  attackDir,
  geometry,
  tuning,
  state,
  passerIdx,
  assistAlpha,
  out
) {
  const cr = tuning.passing.cross;
  const progress = clamp(
    (px * attackDir - geometry.halfLength / 3) / (geometry.halfLength * (2 / 3)),
    0,
    1
  );
  const inZone = Math.abs(pz) >= cr.wideFrac * geometry.halfWidth && progress >= cr.progressMin;
  out.inZone = inZone;
  if (!inZone) return;

  const carrierSide = pz >= 0 ? 1 : -1;
  const goalLineX = attackDir * geometry.halfLength;
  const penSpot = geometry.getPenaltySpot(attackDir > 0 ? 'B' : 'A');

  // stickZ relative to carrierSide: toward carrierSide = near post, neutral = spot, away = far post
  const towardNear = stickZ * carrierSide;
  let zone = 1; // 0 near, 1 spot, 2 far
  let tx = penSpot.x;
  let tz = 0;

  if (towardNear > cr.zoneStickThreshold) {
    zone = 0;
    tx = goalLineX - attackDir * cr.nearPostDist;
    tz = carrierSide * cr.postZFrac * geometry.halfGoalWidth;
  } else if (towardNear < -cr.zoneStickThreshold) {
    zone = 2;
    tx = goalLineX - attackDir * cr.farPostDist;
    tz = -carrierSide * cr.postZFrac * geometry.halfGoalWidth;
  }

  // Snap to teammate within 4 m of the zone point if assist is active
  if (assistAlpha > 0) {
    const p = state.players;
    const team = p.team[passerIdx];
    let bestD = 4.0;
    let snapX = tx;
    let snapZ = tz;
    for (let j = 0; j < p.count; j++) {
      if (j === passerIdx || p.team[j] !== team) continue;
      const d = Math.hypot(p.pos[j * 3] - tx, p.pos[j * 3 + 2] - tz);
      if (d < bestD) {
        bestD = d;
        snapX = p.pos[j * 3];
        snapZ = p.pos[j * 3 + 2];
      }
    }
    tx = snapX;
    tz = snapZ;
  }

  out.zone = zone;
  out.x = tx;
  out.z = tz;
  out.curve = attackDir * carrierSide * cr.sidespin;
}
