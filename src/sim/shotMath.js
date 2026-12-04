// @ts-check
import { SHOT_TYPES, LOCO_STATES } from './state.js';
import { computeAirAccel } from './ballPhysics.js';
import { clamp, wrapAngle } from './passMath.js';

const _simVel = new Float64Array(3);
const _simAng = new Float64Array(3);
const _simAccel = { x: 0, y: 0, z: 0 };
const _simOut = { y: 0, z: 0, t: 0, maxY: 0, maxYBeforePlane: false, yAtKeeper: 0, crossed: false, bounced: false };
const _probeOut = { y: 0, z: 0, t: 0, maxY: 0, maxYBeforePlane: false, yAtKeeper: 0, crossed: false, bounced: false };
const _boxPos = { x: 0, y: 0, z: 0 };

/**
 * Check whether charge `c` lies inside the timed-finishing sweet spot [sweetSpotMin, sweetSpotMax].
 * @param {number} c
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {boolean}
 */
export function isSweetSpot(c, tuning) {
  const sh = tuning.shooting;
  return c >= sh.sweetSpotMin && c <= sh.sweetSpotMax;
}

/**
 * Convert shot type and charge `c` in [0, 1] to launch speed (m/s).
 * @param {number} shotType
 * @param {number} c
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function chargeToSpeed(shotType, c, tuning) {
  const sh = tuning.shooting;
  const cc = clamp(c, 0, 1);
  let pair = sh.speeds.normal;
  if (shotType === SHOT_TYPES.POWER) pair = sh.speeds.power;
  else if (shotType === SHOT_TYPES.FINESSE) pair = sh.speeds.finesse;
  else if (shotType === SHOT_TYPES.CHIP) pair = sh.speeds.chip;
  else if (shotType === SHOT_TYPES.LOW) pair = sh.speeds.low;
  else if (shotType === SHOT_TYPES.DIP) pair = sh.speeds.dip;
  else if (shotType === SHOT_TYPES.VOLLEY) pair = cc <= sh.tapCharge + 0.05 ? sh.speeds.normal : sh.speeds.power;

  let spd = pair[0] + pair[1] * cc;
  if (isSweetSpot(cc, tuning)) {
    spd *= sh.sweetSpotSpeedMult;
  }
  if (shotType === SHOT_TYPES.VOLLEY) {
    spd *= sh.volley.speedMult;
  }
  return Math.min(sh.maxSpeed, spd);
}

/**
 * Resolve the concrete SHOT_TYPES enum from modifier bit, tap/hold, ball height, and pitch position.
 * @param {Object} opts
 * @param {number} opts.modifierBit - 0 or FINESSE(256)/CHIP(512)/LOW(1024)/DIP(2048)
 * @param {boolean} opts.isTap
 * @param {number} opts.ballY
 * @param {boolean} opts.isAirborneForVolley
 * @param {number} opts.px
 * @param {number} opts.pz
 * @param {number} opts.heading
 * @param {number} opts.attackDir - +1 for Team A, -1 for Team B
 * @param {import('./PitchGeometry.js').PitchGeometry} opts.geometry
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @returns {number}
 */
export function resolveShotType({
  modifierBit,
  isTap,
  ballY,
  isAirborneForVolley,
  px,
  pz,
  heading,
  attackDir,
  geometry,
  tuning,
}) {
  const sh = tuning.shooting;
  /** @type {'A' | 'B'} */
  const ownSide = attackDir > 0 ? 'A' : 'B';
  const oppGoalX = attackDir > 0 ? geometry.halfLength : -geometry.halfLength;
  const toGoalX = oppGoalX - px;
  const toGoalZ = -pz;
  const distToGoal = Math.hypot(toGoalX, toGoalZ);

  // Panic clearance in own penalty box when facing away (> 100 deg) from opponent goal
  _boxPos.x = px;
  _boxPos.z = pz;
  if (geometry.isInsidePenaltyBox(_boxPos, ownSide) && distToGoal > 1e-4) {
    const hx = Math.sin(heading);
    const hz = Math.cos(heading);
    const cosAng = clamp((hx * toGoalX + hz * toGoalZ) / distToGoal, -1, 1);
    const ang = Math.acos(cosAng);
    if (ang > (100 * Math.PI) / 180) {
      return SHOT_TYPES.CLEARANCE;
    }
  }

  let resolved = /** @type {number} */ (isTap ? SHOT_TYPES.NORMAL : SHOT_TYPES.POWER);
  if (modifierBit === 256) {
    // FINESSE
    resolved =
      distToGoal >= sh.finesseMinDist && distToGoal <= sh.finesseMaxDist
        ? SHOT_TYPES.FINESSE
        : SHOT_TYPES.NORMAL;
  } else if (modifierBit === 2048) {
    // DIP
    resolved = distToGoal > 18 ? SHOT_TYPES.DIP : SHOT_TYPES.POWER;
  } else if (modifierBit === 512) {
    // CHIP
    resolved = SHOT_TYPES.CHIP;
  } else if (modifierBit === 1024) {
    // LOW
    resolved = SHOT_TYPES.LOW;
  }

  if (
    (resolved === SHOT_TYPES.NORMAL || resolved === SHOT_TYPES.POWER) &&
    isAirborneForVolley &&
    ballY >= sh.volley.minHeight &&
    ballY <= sh.volley.maxHeight
  ) {
    return SHOT_TYPES.VOLLEY;
  }

  return resolved;
}

/**
 * Compute aimed target point (x, y, z) on the opponent goal plane (pure, zero alloc).
 * @param {number} px
 * @param {number} pz
 * @param {number} stickX
 * @param {number} stickZ
 * @param {boolean} hasStick
 * @param {number} shotType
 * @param {number} charge
 * @param {number} attackDir
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ x: number, y: number, z: number, onTarget: number }} out
 */
export function computeShotAimTarget(
  px,
  pz,
  stickX,
  stickZ,
  hasStick,
  shotType,
  charge,
  attackDir,
  geometry,
  tuning,
  out
) {
  const sh = tuning.shooting;
  const shRad = tuning.shootingRad;
  const goalX = attackDir > 0 ? geometry.halfLength : -geometry.halfLength;
  const halfW = geometry.goalWidth * 0.5;
  const insideMax = halfW * sh.aimLateralFrac;
  const missMax = halfW + sh.aimMissMargin;

  // Target height from shot type
  let targetY = sh.aimHeight.normal;
  if (shotType === SHOT_TYPES.POWER) targetY = sh.aimHeight.power;
  else if (shotType === SHOT_TYPES.FINESSE) targetY = sh.aimHeight.finesse;
  else if (shotType === SHOT_TYPES.DIP) targetY = sh.aimHeight.dip;
  else if (shotType === SHOT_TYPES.LOW) targetY = sh.aimHeight.low;
  else if (shotType === SHOT_TYPES.CHIP) targetY = clamp(geometry.goalHeight - 0.5, 0.4, geometry.goalHeight - 0.2);

  const gx = goalX - px;
  const gz = -pz;
  const goalAz = Math.atan2(gz, gx);

  let zt = 0;
  if (hasStick) {
    const sAz = Math.atan2(stickZ, stickX);
    const diff = wrapAngle(sAz - goalAz);
    const clampedDiff = clamp(diff, -shRad.aimCone, shRad.aimCone);
    const effAz = goalAz + clampedDiff;
    const cosEff = Math.cos(effAz);
    const sinEff = Math.sin(effAz);
    if (cosEff * attackDir > 0.05) {
      const tPlane = (goalX - px) / cosEff;
      const rayZ = pz + sinEff * tPlane;
      if (Math.abs(rayZ) <= halfW) {
        zt = clamp(rayZ, -insideMax, insideMax);
      } else {
        zt = clamp(rayZ, -missMax, missMax);
      }
    } else {
      zt = (stickZ >= 0 ? 1 : -1) * missMax;
    }
  } else {
    zt = 0;
    if (shotType === SHOT_TYPES.FINESSE) {
      const farSign = pz >= 0 ? -1 : 1;
      zt = farSign * sh.postCornerInset;
    }
  }

  // Aim lock: for c < aimLockMaxCharge and target inside goal, pull toward nearest inside corner
  if (charge < sh.aimLockMaxCharge && Math.abs(zt) <= halfW && Math.abs(zt) > 0.05) {
    const cornerZ = (zt >= 0 ? 1 : -1) * Math.max(0, halfW - sh.postCornerInset);
    zt = zt + sh.aimLockFrac * (cornerZ - zt);
  }

  out.x = goalX;
  out.y = targetY;
  out.z = zt;
  out.onTarget = Math.abs(zt) <= halfW && targetY >= 0 && targetY <= geometry.goalHeight ? 1 : 0;
}

/**
 * Integrate a candidate shot trajectory using computeAirAccel at 1/120 s to the goal plane.
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} speed
 * @param {number} azRad
 * @param {number} elRad
 * @param {number} backspinRadS
 * @param {number} curveRadS
 * @param {number} targetX
 * @param {number} attackDir
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ y: number, z: number, t: number, maxY: number, maxYBeforePlane: boolean, yAtKeeper: number, crossed: boolean, bounced?: boolean }} out
 */
export function simulateShotToPlane(
  px,
  py,
  pz,
  speed,
  azRad,
  elRad,
  backspinRadS,
  curveRadS,
  targetX,
  attackDir,
  tuning,
  out
) {
  const sub = 1;
  const dt = 1 / (120 * sub);
  const cosEl = Math.cos(elRad);
  const sinEl = Math.sin(elRad);
  const cosAz = Math.cos(azRad);
  const sinAz = Math.sin(azRad);

  let x = px;
  let y = py;
  let z = pz;
  _simVel[0] = speed * cosAz * cosEl;
  _simVel[1] = speed * sinEl;
  _simVel[2] = speed * sinAz * cosEl;
  _simAng[0] = -backspinRadS * sinAz;
  _simAng[1] = -curveRadS;
  _simAng[2] = backspinRadS * cosAz;

  const spinDecay = Math.exp(-tuning.ball.spinDecayAir * dt);
  const r = tuning.ball.radius;
  const keeperX = targetX - attackDir * 3.0;
  let maxY = y;
  let maxYBeforePlane = false;
  let yAtKeeper = y;
  let keeperRecorded = false;
  let t = 0;

  out.crossed = false;
  out.bounced = false;
  const maxSteps = 480 * sub;
  for (let step = 0; step < maxSteps; step++) {
    const prevX = x;
    const prevY = y;
    const prevZ = z;
    computeAirAccel(_simVel, _simAng, tuning, _simAccel);
    _simVel[0] += _simAccel.x * dt;
    _simVel[1] += _simAccel.y * dt;
    _simVel[2] += _simAccel.z * dt;
    _simAng[0] *= spinDecay;
    _simAng[1] *= spinDecay;
    _simAng[2] *= spinDecay;

    x += _simVel[0] * dt;
    y += _simVel[1] * dt;
    z += _simVel[2] * dt;
    t += dt;

    if (y > maxY) {
      maxY = y;
      maxYBeforePlane = (x - targetX) * attackDir < 0;
    }

    if (!keeperRecorded && (x - keeperX) * attackDir >= 0) {
      const denom = x - prevX;
      const frac = Math.abs(denom) > 1e-6 ? clamp((keeperX - prevX) / denom, 0, 1) : 1;
      yAtKeeper = prevY + (y - prevY) * frac;
      keeperRecorded = true;
    }

    if ((x - targetX) * attackDir >= 0) {
      const denom = x - prevX;
      const frac = Math.abs(denom) > 1e-6 ? clamp((targetX - prevX) / denom, 0, 1) : 1;
      out.y = prevY + (y - prevY) * frac;
      out.z = prevZ + (z - prevZ) * frac;
      out.t = t - dt * (1 - frac);
      out.maxY = maxY;
      out.maxYBeforePlane = maxYBeforePlane;
      out.yAtKeeper = keeperRecorded ? yAtKeeper : out.y;
      out.crossed = true;
      return;
    }

    if (y <= r && _simVel[1] < 0) {
      y = r;
      out.bounced = true;
      _simVel[1] = -_simVel[1] * tuning.ball.restitutionGround;
      _simVel[0] *= 0.85;
      _simVel[2] *= 0.85;
    }
  }

  out.y = y;
  out.z = z;
  out.t = t;
  out.maxY = maxY;
  out.maxYBeforePlane = maxYBeforePlane;
  out.yAtKeeper = yAtKeeper;
}

/**
 * Compute spin components (backspin, curve) for a shot type and charge.
 * @param {number} shotType
 * @param {number} charge
 * @param {number} pz
 * @param {number} speed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ backspin: number, curve: number }} out
 */
export function computeShotSpin(shotType, charge, pz, speed, tuning, out) {
  const sh = tuning.shooting;
  const cc = clamp(charge, 0, 1);
  out.backspin = 0;
  out.curve = 0;
  if (shotType === SHOT_TYPES.FINESSE) {
    const mag = sh.finesseSpin[0] + (sh.finesseSpin[1] - sh.finesseSpin[0]) * cc;
    const farSign = pz >= 0 ? -1 : 1;
    // With applyKick: angVel[1] = -curveRadS; +angVel[1] gives +z curl when moving +x -> curve = -farSign * mag
    // Wait: computeAirAccel uses cross(angVel, vel). For vel=(+v,0,0) and angVel=(0, wy, 0),
    // cross = (wy*0 - 0*0, 0, 0 - wy*v) = (0, 0, -wy*v). With angVel[1] = -curve, -wy*v = +curve*v!
    // So +curve curls toward +z, -curve curls toward -z!
    out.curve = farSign * mag;
  } else if (shotType === SHOT_TYPES.DIP) {
    const mag = sh.dipSpin[0] + (sh.dipSpin[1] - sh.dipSpin[0]) * cc;
    out.backspin = -mag;
  } else if (shotType === SHOT_TYPES.CHIP) {
    out.backspin = sh.chipBackspin;
  } else if (shotType === SHOT_TYPES.LOW) {
    out.backspin = -speed / tuning.ball.radius;
  } else if (shotType === SHOT_TYPES.VOLLEY) {
    out.backspin = -sh.volleyTopspin;
  }
}

/**
 * Solve azimuth and elevation (degrees) so the shot passes through target (x, y, z) at the goal plane.
 * Uses <= 6 damped 2D secant/Newton iterations with computeAirAccel. Zero allocations.
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} targetX
 * @param {number} targetY
 * @param {number} targetZ
 * @param {number} speed
 * @param {number} shotType
 * @param {number} charge
 * @param {number} attackDir
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ azimuthDeg: number, elevationDeg: number, backspin: number, curve: number, flightTime: number, reachable: boolean }} out
 */
export function solveShot(
  px,
  py,
  pz,
  targetX,
  targetY,
  targetZ,
  speed,
  shotType,
  charge,
  attackDir,
  tuning,
  out
) {
  const shRad = tuning.shootingRad;
  let elRange = shRad.baseElev.normal;
  if (shotType === SHOT_TYPES.POWER) elRange = shRad.baseElev.power;
  else if (shotType === SHOT_TYPES.FINESSE) elRange = shRad.baseElev.finesse;
  else if (shotType === SHOT_TYPES.DIP) elRange = shRad.baseElev.dip;
  else if (shotType === SHOT_TYPES.LOW) elRange = shRad.baseElev.low;
  else if (shotType === SHOT_TYPES.CHIP) elRange = shRad.baseElev.chip;

  computeShotSpin(shotType, charge, pz, speed, tuning, _spinScratch);
  const backspin = _spinScratch.backspin;
  const curve = _spinScratch.curve;

  let az = Math.atan2(targetZ - pz, targetX - px);
  const distHoriz = Math.hypot(targetX - px, targetZ - pz);
  let el =
    shotType === SHOT_TYPES.FINESSE && distHoriz > 20
      ? 0.36
      : shotType === SHOT_TYPES.NORMAL && distHoriz > 22
        ? Math.max(elRange[1], 0.24)
        : (elRange[0] + elRange[1]) * 0.5;
  const minEl =
    shotType === SHOT_TYPES.CHIP
      ? 0.25
      : shotType === SHOT_TYPES.LOW
        ? elRange[0]
        : -0.05;
  const maxEl = shotType === SHOT_TYPES.LOW ? elRange[1] : 1.05;

  const eps = 0.002;
  let bestErr = Infinity;
  let bestAz = az;
  let bestEl = el;
  let bestT = 1.0;
  let bestApexOk = true;

  for (let it = 0; it < 14; it++) {
    simulateShotToPlane(px, py, pz, speed, az, el, backspin, curve, targetX, attackDir, tuning, _simOut);
    if (!_simOut.crossed || (it < 8 && _simOut.bounced && shotType !== SHOT_TYPES.LOW && el < 0.65)) {
      el = clamp(el + 0.07, minEl, maxEl);
      continue;
    }
    const ey = targetY - _simOut.y;
    const ez = targetZ - _simOut.z;
    const err = Math.hypot(ey, ez);
    const apexOk = shotType !== SHOT_TYPES.CHIP || (_simOut.maxYBeforePlane && _simOut.yAtKeeper >= 2.2);
    if (err < bestErr) {
      bestErr = err;
      bestAz = az;
      bestEl = el;
      bestT = _simOut.t;
      bestApexOk = apexOk;
    }
    if (err < 0.02 && apexOk) break;

    // Numerical partial derivatives
    simulateShotToPlane(px, py, pz, speed, az + eps, el, backspin, curve, targetX, attackDir, tuning, _probeOut);
    const dzDaz = _probeOut.crossed ? (_probeOut.z - _simOut.z) / eps : 10;
    const dyDaz = _probeOut.crossed ? (_probeOut.y - _simOut.y) / eps : 0;

    simulateShotToPlane(px, py, pz, speed, az, el + eps, backspin, curve, targetX, attackDir, tuning, _probeOut);
    const dyDel = _probeOut.crossed ? (_probeOut.y - _simOut.y) / eps : 10;
    const dzDel = _probeOut.crossed ? (_probeOut.z - _simOut.z) / eps : 0;

    const det = dzDaz * dyDel - dzDel * dyDaz;
    if (Math.abs(det) < 1e-6) break;

    const dAz = clamp((ez * dyDel - ey * dzDel) / det, -0.2, 0.2);
    const dEl = clamp((ey * dzDaz - ez * dyDaz) / det, -0.2, 0.2);
    az += dAz * 0.95;
    el = clamp(el + dEl * 0.95, minEl, maxEl);
  }

  // For CHIP: if apex wasn't high enough to clear keeper at 3m, lift elevation slightly and re-solve once
  if (shotType === SHOT_TYPES.CHIP && !bestApexOk) {
    el = clamp(Math.max(el, shRad.baseElev.chip[0] + 0.15), minEl, maxEl);
    simulateShotToPlane(px, py, pz, speed, bestAz, el, backspin, curve, targetX, attackDir, tuning, _simOut);
    if (_simOut.crossed && _simOut.yAtKeeper >= 2.2 && Math.abs(_simOut.y - targetY) < 0.8) {
      bestEl = el;
      bestT = _simOut.t;
      bestApexOk = true;
      bestErr = Math.hypot(targetY - _simOut.y, targetZ - _simOut.z);
    }
  }

  const radToDeg = 180 / Math.PI;
  out.azimuthDeg = bestAz * radToDeg;
  out.elevationDeg = bestEl * radToDeg;
  out.backspin = backspin;
  out.curve = curve;
  out.flightTime = bestT;
  out.reachable = bestErr < 0.35 && (shotType !== SHOT_TYPES.CHIP || bestApexOk);
}
const _spinScratch = { backspin: 0, curve: 0 };

/**
 * Compute angular error standard deviation (radians) for a shot.
 * @param {Object} opts
 * @param {number} opts.shootStat
 * @param {number} opts.charge
 * @param {number} opts.shotType
 * @param {number} opts.pressure
 * @param {boolean} opts.offBalance
 * @param {boolean} opts.stretched
 * @param {boolean} opts.oneTouch
 * @param {number} opts.incomingBallSpeed
 * @param {boolean} opts.offAxis
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @returns {number} radians
 */
export function computeShotErrorSigma({
  shootStat,
  charge,
  shotType,
  pressure,
  offBalance,
  stretched,
  oneTouch,
  incomingBallSpeed,
  offAxis,
  tuning,
}) {
  const sh = tuning.shooting;
  const shRad = tuning.shootingRad;
  const psRad = tuning.passingRad;

  let sigma =
    shRad.errorBase *
    (2 - clamp(shootStat, 0, 1)) *
    (1 + sh.chargePenaltyMult * Math.max(0, charge - sh.chargePenaltyStart)) *
    (1 + sh.pressureMult * clamp(pressure, 0, 1)) *
    (1 + sh.offBalanceMult * (offBalance ? 1 : 0));

  if (shotType === SHOT_TYPES.POWER && charge > sh.powerAccuracyChargeAbove) {
    sigma *= 1 + sh.powerAccuracyPenalty;
  }
  if (isSweetSpot(charge, tuning)) {
    sigma *= sh.sweetSpotErrorMult;
  }
  if (shotType === SHOT_TYPES.VOLLEY) {
    sigma += shRad.volleyExtraError;
  }
  if (stretched) {
    sigma += shRad.stretchError;
  }
  if (oneTouch) {
    sigma += psRad.oneTouchError * (1 + incomingBallSpeed / 25);
  }
  if (offAxis) {
    sigma += psRad.offAxisError;
  }
  return Math.min(shRad.errorMax, sigma);
}

/**
 * Check if a ball is currently inside a player's header contact zone.
 * @param {number} bx
 * @param {number} by
 * @param {number} bz
 * @param {number} px
 * @param {number} pz
 * @param {number} jumpY
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {boolean}
 */
export function headerWindow(bx, by, bz, px, pz, jumpY, tuning) {
  const hd = tuning.shooting.header;
  if (by < hd.windowMinY || by > hd.windowMaxY) return false;
  const horiz = Math.hypot(bx - px, bz - pz);
  if (horiz > hd.reachXZ) return false;
  const headY = hd.headCenterY + jumpY;
  const dist3D = Math.hypot(bx - px, by - headY, bz - pz);
  return dist3D <= hd.headRadius + tuning.ball.radius + hd.contactRadiusExtra;
}

/**
 * Scan predicted ball path for the first time the ball enters the player's jump-reachable head sphere.
 * @param {Float32Array | Float64Array} pathXZ
 * @param {Float32Array | Float64Array} pathY
 * @param {Float32Array | Float64Array} pathT
 * @param {number} nSamples
 * @param {number} px
 * @param {number} pz
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ eligible: boolean, contactTime: number, jumpStartTime: number, contactY: number }} out
 */
export function contactTimeForHeader(pathXZ, pathY, pathT, nSamples, px, pz, tuning, out) {
  const hd = tuning.shooting.header;
  const g = tuning.ball.gravity;
  const riseTime = Math.sqrt((2 * hd.jumpApex) / g);
  const sphereR = hd.headRadius + tuning.ball.radius + hd.contactRadiusExtra;
  const maxHeadY = hd.headCenterY + hd.jumpApex;

  out.eligible = false;
  out.contactTime = -1;
  out.jumpStartTime = -1;
  out.contactY = 0;

  for (let s = 0; s < nSamples; s++) {
    const by = pathY[s];
    if (by < hd.windowMinY || by > hd.windowMaxY) continue;
    const bx = pathXZ[s * 2];
    const bz = pathXZ[s * 2 + 1];
    const horiz = Math.hypot(bx - px, bz - pz);
    if (horiz > hd.reachXZ) continue;

    // Reachable with jump in [0, jumpApex]
    const minY = hd.headCenterY - sphereR;
    const maxY = maxHeadY + sphereR;
    if (by >= minY && by <= maxY) {
      const tContact = pathT[s];
      out.eligible = true;
      out.contactTime = tContact;
      out.jumpStartTime = Math.max(0, tContact - riseTime);
      out.contactY = by;
      return;
    }
  }
}

/**
 * Compute outgoing header velocity vector (pure, zero alloc).
 * @param {number} ivx
 * @param {number} ivy
 * @param {number} ivz
 * @param {number} aimX
 * @param {number} aimZ
 * @param {number} charge
 * @param {boolean} isClearance
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ vx: number, vy: number, vz: number }} out
 */
export function headerVelocity(ivx, ivy, ivz, aimX, aimZ, charge, isClearance, tuning, out) {
  const hd = tuning.shooting.header;
  const shRad = tuning.shootingRad;
  const hMag = Math.hypot(aimX, aimZ);
  const ux = hMag > 1e-4 ? aimX / hMag : 1;
  const uz = hMag > 1e-4 ? aimZ / hMag : 0;

  const addSpd = hd.shotSpeedBase + hd.shotSpeedRange * clamp(charge, 0, 1);
  let vx = ivx * hd.incomingFactor + ux * addSpd;
  let vz = ivz * hd.incomingFactor + uz * addSpd;
  let vy = ivy * hd.incomingFactor;

  const hSpd = Math.hypot(vx, vz);
  if (isClearance) {
    vy = Math.tan(shRad.headerClearElev) * Math.max(4, hSpd);
  } else {
    const minVy = Math.tan(shRad.headerElevMin) * hSpd;
    const maxVy = Math.tan(shRad.headerElevMax) * hSpd;
    vy = clamp(vy, minVy, maxVy);
  }

  out.vx = vx;
  out.vy = vy;
  out.vz = vz;
}

/**
 * Aerial election (2-man duel cap): select at most 1 attacker (team 0) and 1 defender (team 1).
 * Others receive second-ball ring positions (3-5 m around landing point). Zero heap allocations.
 * @param {Int32Array} candidateIndices
 * @param {number} candidateCount
 * @param {import('./state.js').MatchState} state
 * @param {number} landX
 * @param {number} landZ
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ attackerIdx: number, defenderIdx: number, secondBallX: Float32Array, secondBallZ: Float32Array, isSecondBall: Uint8Array }} out
 */
export function electContestants(
  candidateIndices,
  candidateCount,
  state,
  landX,
  landZ,
  tuning,
  out
) {
  const p = state.players;
  const reach = tuning.shooting.header.headCenterY + tuning.shooting.header.jumpApex;

  let bestA = -1;
  let bestScoreA = -Infinity;
  let bestD = -1;
  let bestScoreD = -Infinity;

  for (let k = 0; k < candidateCount; k++) {
    const idx = candidateIndices[k];
    const dist = Math.hypot(p.pos[idx * 3] - landX, p.pos[idx * 3 + 2] - landZ);
    const score = reach - 0.35 * dist;
    if (p.team[idx] === 0) {
      if (score > bestScoreA || (score === bestScoreA && idx < bestA)) {
        bestScoreA = score;
        bestA = idx;
      }
    } else {
      if (score > bestScoreD || (score === bestScoreD && idx < bestD)) {
        bestScoreD = score;
        bestD = idx;
      }
    }
  }

  out.attackerIdx = bestA;
  out.defenderIdx = bestD;

  let ringIdx = 0;
  for (let k = 0; k < candidateCount; k++) {
    const idx = candidateIndices[k];
    if (idx === bestA || idx === bestD) {
      out.isSecondBall[idx] = 0;
    } else {
      out.isSecondBall[idx] = 1;
      const angle = (ringIdx * 2.3999632) % (Math.PI * 2);
      const radius = 3.5 + (ringIdx % 3) * 0.5;
      out.secondBallX[idx] = landX + Math.cos(angle) * radius;
      out.secondBallZ[idx] = landZ + Math.sin(angle) * radius;
      ringIdx++;
    }
  }
}
