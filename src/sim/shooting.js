// @ts-check
import { ACTION_STATES, SHOT_TYPES, ACTION_CLIPS, actionClipKindForShot, chooseKickFoot } from './state.js';
import { emit, EVENT_TYPES, PASS_CANCEL_REASONS, RELEASE_REASONS } from './events.js';
import { nextFloat } from './rng.js';
import { applyKick } from './ballActions.js';
import { predictBallPath } from './ballPredict.js';
import { attackSign } from './sides.js';
import { clamp, wrapAngle, computeCharge, computeAssist } from './passMath.js';
import {
  isSweetSpot,
  chargeToSpeed,
  resolveShotType,
  computeShotAimTarget,
  solveShot,
  computeShotErrorSigma,
  headerWindow,
  contactTimeForHeader,
  headerVelocity,
} from './shotMath.js';

const BIT_PASS = 1;
const BIT_THROUGH = 2;
const BIT_SHOOT = 4;
const BIT_LOB = 128;
const BIT_FINESSE = 256;
const BIT_CHIP = 512;
const BIT_LOW = 1024;
const BIT_DIP = 2048;

export const BTN_SHOOT = 8;

const MAX_PRED_SAMPLES = 48;
const _pathXZ = new Float32Array(MAX_PRED_SAMPLES * 2);
const _pathY = new Float32Array(MAX_PRED_SAMPLES);
const _pathT = new Float32Array(MAX_PRED_SAMPLES);

// Per-player preallocated locked aim & jump schedule buffers (zero per-tick allocation)
const _lockedAimX = new Float64Array(22);
const _lockedAimY = new Float64Array(22);
const _lockedAimZ = new Float64Array(22);
const _lockedOnTarget = new Uint8Array(22);
const _lockedDirX = new Float64Array(22);
const _lockedDirZ = new Float64Array(22);
const _jumpDelay = new Float32Array(22).fill(-1);
const _pendingHeaderType = new Uint8Array(22);

const _aimOut = { x: 0, y: 1, z: 0, onTarget: 1 };
const _solveOut = {
  azimuthDeg: 0,
  elevationDeg: 0,
  backspin: 0,
  curve: 0,
  flightTime: 0.7,
  reachable: true,
};
const _hdContactOut = { eligible: false, contactTime: -1, jumpStartTime: -1, contactY: 0 };
const _hdVelOut = { vx: 0, vy: 0, vz: 0 };
const _assistOut = { target: -1, score: 0, openness: 1, aimX: 1, aimZ: 0 };

const _shotFlags = {
  errorMult: 1.0,
  aimLock: true,
  knuckle: true,
};

const _lastShotTelemetry = {
  shotType: 0,
  charge: 0,
  sweetSpot: false,
  targetY: 1.0,
  targetZ: 0,
  azimuthDeg: 0,
  elevationDeg: 0,
  sigmaDeg: 0,
  onTarget: 0,
  ballSpeed: 0,
  distanceToGoal: 0,
  flightTimeEst: 0,
  headerEligible: false,
  headerEta: -1,
  jumpScheduled: false,
  jumpY: 0,
};

/**
 * Configure runtime debug flags for shooting (called from debug panel / tests).
 * @param {Partial<typeof _shotFlags>} flags
 */
export function setShootingDebugFlags(flags) {
  if (typeof flags.errorMult === 'number') _shotFlags.errorMult = Math.max(0, flags.errorMult);
  if (typeof flags.aimLock === 'boolean') _shotFlags.aimLock = flags.aimLock;
  if (typeof flags.knuckle === 'boolean') _shotFlags.knuckle = flags.knuckle;
}

/**
 * Read latest shot & header telemetry (read-only view of preallocated object).
 */
export function getLastShotTelemetry() {
  return _lastShotTelemetry;
}

/**
 * Sample held modifier bits with priority FINESSE > DIP > CHIP > LOW.
 * @param {number} held
 * @returns {number}
 */
export function sampleShotModifier(held) {
  if ((held & BIT_FINESSE) !== 0) return BIT_FINESSE;
  if ((held & BIT_DIP) !== 0) return BIT_DIP;
  if ((held & BIT_CHIP) !== 0) return BIT_CHIP;
  if ((held & BIT_LOW) !== 0) return BIT_LOW;
  return 0;
}

/**
 * Box-Muller standard normal from deterministic state.rng.
 * @param {import('./rng.js').RngState} rng
 * @returns {number}
 */
function sampleGaussian(rng) {
  const u1 = Math.max(1e-12, nextFloat(rng));
  const u2 = nextFloat(rng);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Compute normalized defender pressure in [0, 1] around player `i`.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
function computePressure(state, i, tuning) {
  const p = state.players;
  const px = p.pos[i * 3];
  const pz = p.pos[i * 3 + 2];
  const team = p.team[i];
  const rad = tuning.passing.pressureRadius;
  let minDist = rad;
  for (let k = 0; k < p.count; k++) {
    if (p.team[k] === team) continue;
    const d = Math.hypot(p.pos[k * 3] - px, p.pos[k * 3 + 2] - pz);
    if (d < minDist) minDist = d;
  }
  return clamp(1 - minDist / Math.max(1e-4, rad), 0, 1);
}

/**
 * Start shot windup for player `i` at release (or scripted request).
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {number} charge
 * @param {boolean} isTap
 * @param {number} modifierBit
 * @param {number} stickX
 * @param {number} stickZ
 * @param {boolean} isOneTouch
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function startShotWindup(
  state,
  i,
  charge,
  isTap,
  modifierBit,
  stickX,
  stickZ,
  isOneTouch,
  tuning,
  geometry
) {
  const p = state.players;
  const b = state.ball;
  const sh = tuning.shooting;
  const i3 = i * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const attackDir = attackSign(state, p.team[i]);

  let effCharge = clamp(charge, 0, 1);
  if (isOneTouch && effCharge < sh.oneTouchMinCharge) {
    effCharge = sh.oneTouchMinCharge;
  }

  const isAirborneForVolley =
    b.contact === 0 || b.pos[1] > tuning.ball.radius + 0.05;
  const shotType = resolveShotType({
    modifierBit,
    isTap,
    ballY: b.pos[1],
    isAirborneForVolley,
    px,
    pz,
    heading: p.heading[i],
    attackDir,
    geometry,
    tuning,
  });

  const sMag = Math.hypot(stickX, stickZ);
  const hasStick = sMag > 0.25;
  const dirX = hasStick ? stickX / sMag : Math.sin(p.rotY[i]);
  const dirZ = hasStick ? stickZ / sMag : Math.cos(p.rotY[i]);

  _lockedDirX[i] = dirX;
  _lockedDirZ[i] = dirZ;

  // Lock aim target at release
  const aimCharge = _shotFlags.aimLock ? effCharge : 1.0;
  computeShotAimTarget(
    px,
    pz,
    dirX,
    dirZ,
    hasStick,
    shotType,
    aimCharge,
    attackDir,
    geometry,
    tuning,
    _aimOut
  );
  _lockedAimX[i] = _aimOut.x;
  _lockedAimY[i] = _aimOut.y;
  _lockedAimZ[i] = _aimOut.z;
  _lockedOnTarget[i] = _aimOut.onTarget;

  p.actionState[i] = ACTION_STATES.WINDUP;
  p.actionType[i] = 0;
  p.shotType[i] = shotType;
  p.shotModifier[i] = modifierBit === BIT_FINESSE ? 1 : modifierBit === BIT_CHIP ? 2 : modifierBit === BIT_LOW ? 3 : modifierBit === BIT_DIP ? 4 : 0;
  p.chargeButton[i] = BTN_SHOOT;
  p.queuedCharge[i] = effCharge;
  p.queuedType[i] = isTap ? 1 : 0;
  p.sweetSpot[i] = isSweetSpot(effCharge, tuning) ? 1 : 0;
  p.oneTouch[i] = isOneTouch ? 1 : 0;
  p.actionTimer[i] = isOneTouch ? sh.windupOneTouch : sh.windup;
  p.actionDuration[i] = p.actionTimer[i];
  p.kickFoot[i] = chooseKickFoot(p.rotY[i], px, pz, b.pos[0], b.pos[2]);
  p.actionClipKind[i] = actionClipKindForShot(shotType);
  p.reactTimer[i] = 0;
  p.reactDuration[i] = 0;
  p.reactType[i] = ACTION_CLIPS.NONE;

  // Update preview telemetry
  _lastShotTelemetry.shotType = shotType;
  _lastShotTelemetry.charge = effCharge;
  _lastShotTelemetry.sweetSpot = p.sweetSpot[i] === 1;
  _lastShotTelemetry.targetY = _aimOut.y;
  _lastShotTelemetry.targetZ = _aimOut.z;
  _lastShotTelemetry.onTarget = _aimOut.onTarget;
  _lastShotTelemetry.distanceToGoal = Math.hypot(_aimOut.x - px, -pz);

  emit(state, EVENT_TYPES.SHOT_STARTED, effCharge, shotType, 0, 0, i, -1);
}

/**
 * Execute shot contact at end of windup (or immediate volley contact).
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {boolean} isVolleyImmediate
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function executeShotContact(state, i, isVolleyImmediate, tuning, geometry) {
  const p = state.players;
  const b = state.ball;
  const sh = tuning.shooting;
  const i3 = i * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const bx = b.pos[0];
  const by = b.pos[1];
  const bz = b.pos[2];
  const dist = Math.hypot(bx - px, bz - pz);

  if (dist > sh.kickAbortReach) {
    p.actionState[i] = ACTION_STATES.NONE;
    p.shotType[i] = SHOT_TYPES.NONE;
    p.chargeButton[i] = 0;
    p.actionDuration[i] = 0;
    p.actionClipKind[i] = ACTION_CLIPS.NONE;
    emit(state, EVENT_TYPES.PASS_CANCELLED, PASS_CANCEL_REASONS.SHOT_CANCELLED, 0, 0, 0, i, -1);
    return;
  }

  const stretched = dist > sh.kickReach;
  const team = p.team[i];
  const attackDir = attackSign(state, team);
  const c = p.queuedCharge[i];
  let shotType = p.shotType[i];

  // Re-check volley classification at contact if airborne
  if (
    (shotType === SHOT_TYPES.NORMAL || shotType === SHOT_TYPES.POWER) &&
    (b.contact === 0 || by > tuning.ball.radius + 0.05) &&
    by >= sh.volley.minHeight &&
    by <= sh.volley.maxHeight
  ) {
    shotType = SHOT_TYPES.VOLLEY;
    p.shotType[i] = shotType;
  }

  let speed = 0;
  let azDeg = 0;
  let elDeg = 0;
  let backspin = 0;
  let curve = 0;
  let onTarget = _lockedOnTarget[i];
  const distToGoal = Math.hypot(
    (attackDir > 0 ? geometry.halfLength : -geometry.halfLength) - px,
    -pz
  );

  if (shotType === SHOT_TYPES.CLEARANCE) {
    const clearZ = Math.abs(_lockedDirZ[i]) > 0.35 ? Math.sign(_lockedDirZ[i]) : pz >= 0 ? 1 : -1;
    const clearX = -attackDir * 0.35;
    azDeg = (Math.atan2(clearZ, clearX) * 180) / Math.PI;
    elDeg = sh.clearance.minElevDeg + (sh.clearance.maxElevDeg - sh.clearance.minElevDeg) * c;
    speed = sh.clearance.minSpeed + (sh.clearance.maxSpeed - sh.clearance.minSpeed) * c;
    onTarget = 0;
  } else {
    speed = chargeToSpeed(shotType, c, tuning);
    const tx = _lockedAimX[i];
    const ty = _lockedAimY[i];
    const tz = _lockedAimZ[i];

    // Solve trajectory from ball's current position (vertical solve recomputed at contact)
    solveShot(bx, by, bz, tx, ty, tz, speed, shotType, c, attackDir, tuning, _solveOut);
    azDeg = _solveOut.azimuthDeg;
    elDeg = _solveOut.elevationDeg;
    backspin = _solveOut.backspin;
    curve = _solveOut.curve;

    // Off-axis check (> 25 deg from facing)
    const aimRad = (azDeg * Math.PI) / 180;
    const aimDiff = Math.abs(wrapAngle(aimRad - p.rotY[i]));
    const offAxis = aimDiff > tuning.passingRad.snapMax;

    const pressure = computePressure(state, i, tuning);
    const offBalance =
      p.locoState[i] === 4 || Math.abs(p.headingRate[i]) * p.speed[i] > 6;
    const incomingSpd = Math.hypot(b.vel[0], b.vel[2]);
    const sigmaRad =
      computeShotErrorSigma({
        shootStat: p.shootStat[i],
        charge: c,
        shotType,
        pressure,
        offBalance,
        stretched,
        oneTouch: p.oneTouch[i] === 1 || isVolleyImmediate,
        incomingBallSpeed: incomingSpd,
        offAxis,
        tuning,
      }) * _shotFlags.errorMult;

    const sigmaDeg = (sigmaRad * 180) / Math.PI;
    if (sigmaDeg > 0) {
      azDeg += sampleGaussian(state.rng) * sigmaDeg;
      elDeg += sampleGaussian(state.rng) * sigmaDeg * 0.6;
    }

    _lastShotTelemetry.sigmaDeg = sigmaDeg;
    _lastShotTelemetry.azimuthDeg = azDeg;
    _lastShotTelemetry.elevationDeg = elDeg;
    _lastShotTelemetry.flightTimeEst = _solveOut.flightTime;
  }

  const prevPoss = b.possessor;
  applyKick(state, speed, elDeg, azDeg, backspin, curve, team, i, tuning);

  // Knuckle term for high-charge POWER shots
  if (
    shotType === SHOT_TYPES.POWER &&
    sh.knuckle.enabled &&
    _shotFlags.knuckle &&
    c >= sh.knuckle.minCharge
  ) {
    b.knuckleAmp = sh.knuckle.amp;
    b.knuckleFreq =
      sh.knuckle.freqMin + (sh.knuckle.freqMax - sh.knuckle.freqMin) * nextFloat(state.rng);
    b.knucklePhase = nextFloat(state.rng) * Math.PI * 2;
  }

  b.possessor = -1;
  b.possessionTime = 0;
  b.lastShotTeam = team;
  p.shotLockout[i] = 0.35;
  p.possessionLockout[i] = Math.max(p.possessionLockout[i], 0.35);
  p.actionState[i] = ACTION_STATES.FOLLOW;
  p.actionTimer[i] = sh.follow;
  p.actionDuration[i] = sh.follow;
  p.chargeButton[i] = 0;
  p.oneTouch[i] = 0;

  if (prevPoss === i) {
    emit(state, EVENT_TYPES.POSSESSION_CHANGED, RELEASE_REASONS.MANUAL, 0, 0, 0, -1, i);
  }

  _lastShotTelemetry.shotType = shotType;
  _lastShotTelemetry.charge = c;
  _lastShotTelemetry.sweetSpot = p.sweetSpot[i] === 1;
  _lastShotTelemetry.ballSpeed = speed;
  _lastShotTelemetry.onTarget = onTarget;
  _lastShotTelemetry.distanceToGoal = distToGoal;

  emit(
    state,
    EVENT_TYPES.SHOT_KICKED,
    speed,
    shotType,
    c,
    distToGoal,
    i,
    onTarget
  );
}

/**
 * Trigger a jump for a header.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {number} headerType
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
function triggerHeaderJump(state, i, headerType, tuning) {
  const p = state.players;
  const hd = tuning.shooting.header;
  const g = tuning.ball.gravity;
  const vy = Math.sqrt(2 * g * hd.jumpApex);
  const apexTime = vy / g;
  p.jumpState[i] = 1;
  p.jumpVy[i] = vy;
  p.jumpVy0[i] = vy;
  p.aerialTarget[i] = 0;
  p.actionClipKind[i] = ACTION_CLIPS.HEADER;
  p.reactTimer[i] = 0;
  p.reactDuration[i] = 0;
  p.reactType[i] = ACTION_CLIPS.NONE;
  _pendingHeaderType[i] = headerType;
  _jumpDelay[i] = -1;
  _lastShotTelemetry.jumpScheduled = false;
  emit(state, EVENT_TYPES.JUMP, apexTime, 0, 0, 0, i, -1);
}

/**
 * Check and schedule/execute header jumps and contacts for controlled players.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepHeaders(state, dt, tuning, geometry) {
  const sh = tuning.shooting;
  if (!sh.enabled) return;

  const p = state.players;
  const b = state.ball;
  const inp = state.inputs;
  const hd = sh.header;

  for (let i = 0; i < p.count; i++) {
    if (p.headerTimer[i] > 0) p.headerTimer[i] = Math.max(0, p.headerTimer[i] - dt);
    if (p.shotLockout[i] > 0) p.shotLockout[i] = Math.max(0, p.shotLockout[i] - dt);

    const slot = p.controlledBy[i];
    if (slot < 0 || slot >= 4) continue;

    // Countdown scheduled jump
    if (_jumpDelay[i] >= 0 && p.jumpState[i] === 0) {
      _jumpDelay[i] -= dt;
      if (_jumpDelay[i] <= 0) {
        triggerHeaderJump(state, i, _pendingHeaderType[i], tuning);
      }
    }

    // Check header press while ball is loose & airborne
    if (b.possessor < 0 && p.jumpState[i] === 0 && p.headerTimer[i] === 0 && _jumpDelay[i] < 0) {
      const pressed = inp.pressed[slot];
      let hType = 0;
      if ((pressed & BIT_SHOOT) !== 0) hType = SHOT_TYPES.HEADER_SHOT;
      else if ((pressed & BIT_PASS) !== 0) hType = SHOT_TYPES.HEADER_PASS;
      else if ((pressed & BIT_LOB) !== 0) hType = SHOT_TYPES.HEADER_CLEAR;

      if (hType !== 0) {
        const nSamples = predictBallPath(state, hd.buffer + 0.5, 0.05, tuning, geometry, _pathXZ, _pathY, _pathT);
        contactTimeForHeader(
          _pathXZ,
          _pathY,
          _pathT,
          nSamples,
          p.pos[i * 3],
          p.pos[i * 3 + 2],
          tuning,
          _hdContactOut
        );
        _lastShotTelemetry.headerEligible = _hdContactOut.eligible;
        _lastShotTelemetry.headerEta = _hdContactOut.contactTime;

        if (_hdContactOut.eligible && _hdContactOut.contactTime <= hd.buffer + 0.35) {
          if (_hdContactOut.jumpStartTime <= 0.02) {
            triggerHeaderJump(state, i, hType, tuning);
          } else {
            _jumpDelay[i] = _hdContactOut.jumpStartTime;
            _pendingHeaderType[i] = hType;
            _lastShotTelemetry.jumpScheduled = true;
          }
        }
      }
    }

    // Header contact at/near apex
    if (
      b.possessor < 0 &&
      p.jumpState[i] === 1 &&
      p.headerTimer[i] === 0 &&
      Math.abs(p.jumpVy[i]) < 1.5 &&
      headerWindow(b.pos[0], b.pos[1], b.pos[2], p.pos[i * 3], p.pos[i * 3 + 2], p.jumpY[i], tuning)
    ) {
      const hType = _pendingHeaderType[i] || SHOT_TYPES.HEADER_SHOT;
      const team = p.team[i];
      const attackDir = attackSign(state, team);
      const sx = inp.dirX[slot];
      const sz = inp.dirZ[slot];
      const sMag = Math.hypot(sx, sz);
      const hasStick = sMag > 0.25;

      let aimX = attackDir;
      let aimZ = 0;

      if (hType === SHOT_TYPES.HEADER_SHOT) {
        computeShotAimTarget(
          p.pos[i * 3],
          p.pos[i * 3 + 2],
          hasStick ? sx / sMag : attackDir,
          hasStick ? sz / sMag : 0,
          hasStick,
          SHOT_TYPES.NORMAL,
          0.5,
          attackDir,
          geometry,
          tuning,
          _aimOut
        );
        aimX = _aimOut.x - p.pos[i * 3];
        aimZ = _aimOut.z - p.pos[i * 3 + 2];
        // Clamp to swivelMaxDeg around player facing
        const faceAz = p.rotY[i];
        const desiredAz = Math.atan2(aimZ, aimX);
        const clampedAz = faceAz + clamp(wrapAngle(desiredAz - faceAz), -tuning.shootingRad.headerSwivelMax, tuning.shootingRad.headerSwivelMax);
        aimX = Math.sin(clampedAz);
        aimZ = Math.cos(clampedAz);
      } else if (hType === SHOT_TYPES.HEADER_PASS) {
        computeAssist(state, i, sx, sz, 0, -1, tuning, _assistOut);
        if (_assistOut.target >= 0) {
          aimX = p.pos[_assistOut.target * 3] - p.pos[i * 3];
          aimZ = p.pos[_assistOut.target * 3 + 2] - p.pos[i * 3 + 2];
        } else {
          aimX = _assistOut.aimX;
          aimZ = _assistOut.aimZ;
        }
      } else {
        // HEADER_CLEAR
        aimX = -attackDir * 0.4;
        aimZ = p.pos[i * 3 + 2] >= 0 ? 1 : -1;
      }

      headerVelocity(
        b.vel[0],
        b.vel[1],
        b.vel[2],
        aimX,
        aimZ,
        0.5,
        hType === SHOT_TYPES.HEADER_CLEAR,
        tuning,
        _hdVelOut
      );

      let outVx = _hdVelOut.vx;
      let outVy = _hdVelOut.vy;
      let outVz = _hdVelOut.vz;

      if (hType === SHOT_TYPES.HEADER_PASS) {
        const hSpd = Math.hypot(outVx, outVz);
        if (hSpd > 14) {
          const sc = 14 / hSpd;
          outVx *= sc;
          outVz *= sc;
        }
      } else if (hType === SHOT_TYPES.HEADER_SHOT) {
        const errRad =
          (tuning.shootingRad.headerBaseError + tuning.shootingRad.headerHeightError * 0.5) *
          _shotFlags.errorMult;
        if (errRad > 0) {
          const dAz = sampleGaussian(state.rng) * errRad;
          const cA = Math.cos(dAz);
          const sA = Math.sin(dAz);
          const nx = outVx * cA - outVz * sA;
          const nz = outVx * sA + outVz * cA;
          outVx = nx;
          outVz = nz;
        }
      }

      b.vel[0] = outVx;
      b.vel[1] = outVy;
      b.vel[2] = outVz;
      b.angVel[0] = 0;
      b.angVel[1] = 0;
      b.angVel[2] = 0;
      b.contact = 0;
      b.sleeping = 0;
      b.flightTime = 0;
      b.knuckleAmp = 0;
      b.lastTouchTeam = team;
      b.lastTouchPlayer = i;
      b.lastTouchTick = state.meta.tick;
      p.headerTimer[i] = hd.cooldown;
      p.aerialTarget[i] = -1;
      _pendingHeaderType[i] = 0;

      const afterSpd = Math.hypot(outVx, outVy, outVz);
      _lastShotTelemetry.shotType = hType;
      _lastShotTelemetry.ballSpeed = afterSpd;
      emit(state, EVENT_TYPES.HEADER, afterSpd, b.pos[1], hType, 0, i, -1);
    }
  }
}

/**
 * Update preview shot target for the currently controlled possessor (for HUD & aim ring).
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function updateShotPreview(state, tuning, geometry) {
  const p = state.players;
  const b = state.ball;
  const poss = b.possessor;
  if (poss < 0) {
    _lastShotTelemetry.jumpY = 0;
    return;
  }
  const slot = p.controlledBy[poss];
  if (slot < 0 || slot >= 4) return;
  const inp = state.inputs;
  const sx = inp.dirX[slot];
  const sz = inp.dirZ[slot];
  const sMag = Math.hypot(sx, sz);
  const hasStick = sMag > 0.25;
  const attackDir = p.team[poss] === 0 ? 1 : -1;
  const heldMod = sampleShotModifier(inp.held[slot]);
  const isChargingShot = p.actionState[poss] === ACTION_STATES.CHARGING && p.chargeButton[poss] === BTN_SHOOT;
  const c = isChargingShot ? computeCharge(p.chargeTime[poss], tuning.passing) : tuning.shooting.tapCharge;
  const previewType = resolveShotType({
    modifierBit: heldMod,
    isTap: !isChargingShot,
    ballY: b.pos[1],
    isAirborneForVolley: false,
    px: p.pos[poss * 3],
    pz: p.pos[poss * 3 + 2],
    heading: p.heading[poss],
    attackDir,
    geometry,
    tuning,
  });
  computeShotAimTarget(
    p.pos[poss * 3],
    p.pos[poss * 3 + 2],
    hasStick ? sx / sMag : Math.sin(p.rotY[poss]),
    hasStick ? sz / sMag : Math.cos(p.rotY[poss]),
    hasStick,
    previewType,
    _shotFlags.aimLock ? c : 1.0,
    attackDir,
    geometry,
    tuning,
    _aimOut
  );
  _lastShotTelemetry.shotType = previewType;
  _lastShotTelemetry.charge = c;
  _lastShotTelemetry.sweetSpot = isSweetSpot(c, tuning);
  _lastShotTelemetry.targetY = _aimOut.y;
  _lastShotTelemetry.targetZ = _aimOut.z;
  _lastShotTelemetry.onTarget = _aimOut.onTarget;
  _lastShotTelemetry.distanceToGoal = Math.hypot(_aimOut.x - p.pos[poss * 3], -p.pos[poss * 3 + 2]);
  _lastShotTelemetry.jumpY = p.jumpY[poss];
}

/**
 * Reset module-level per-player shot buffers (for scenario loads / clean tests).
 */
export function resetShootingRuntime() {
  _jumpDelay.fill(-1);
  _pendingHeaderType.fill(0);
}
