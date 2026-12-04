// @ts-check
import { ACTION_STATES, PASS_TYPES, SHOT_TYPES, ACTION_CLIPS, TASKS, LOCO_STATES, PHASES, actionClipKindForPass, chooseKickFoot } from './state.js';
import { emit, EVENT_TYPES, PASS_CANCEL_REASONS, RELEASE_REASONS } from './events.js';
import { nextFloat } from './rng.js';
import { applyKick } from './ballActions.js';
import { rollingSpinFor } from './dribbleMath.js';
import { predictBallPath } from './ballPredict.js';
import { attackSign } from './sides.js';
import {
  BTN_SHOOT,
  sampleShotModifier,
  startShotWindup,
  executeShotContact,
  stepHeaders,
  updateShotPreview,
} from './shooting.js';
import {
  clamp,
  wrapAngle,
  computeCharge,
  autoPower,
  stoppingPowerForDistance,
  loftElevationForDistance,
  flightSolve,
  solveLeadTarget,
  clampCorridor,
  computeAssist,
  computeCrossInfo,
} from './passMath.js';
const BIT_PASS = 1;
const BIT_THROUGH = 2;
const BIT_SHOOT = 4;
const BIT_LOB = 128;

export const BTN_NONE = 0;
export const BTN_PASS = 1;
export const BTN_THROUGH = 2;
export const BTN_LOB = 4;
export { BTN_SHOOT };

/** Action category priority (Shoot > Pass > Skill; Shoot arrives in 6b). */
export const ACTION_PRIORITY = Object.freeze({
  SKILL: 1,
  PASS: 2,
  SHOOT: 3,
});

const MAX_PRED_SAMPLES = 48;
const _pathXZ = new Float32Array(MAX_PRED_SAMPLES * 2);
const _pathY = new Float32Array(MAX_PRED_SAMPLES);
const _pathT = new Float32Array(MAX_PRED_SAMPLES);
const _assistOut = { target: -1, score: 0, openness: 1, aimX: 1, aimZ: 0 };
const _leadOut = { x: 0, z: 0, travelTime: 0 };
const _clampOut = { x: 0, z: 0, clamped: false };
const _flightOut = { speed: 15, azOffsetRad: 0, flightTime: 1 };
const _crossOut = { inZone: false, x: 0, z: 0, zone: 1, curve: 0 };
const _spinOut = { x: 0, y: 0, z: 0 };

// Runtime toggle overrides for debug panel (resettable via tuning)
const _runtimeFlags = {
  errorMult: 1.0,
  receiverLock: true,
  laneAvoidance: true,
  autoSwitch: true,
};

/**
 * Configure optional debug flags for passing (used by panel).
 * @param {{ errorMult?: number, receiverLock?: boolean, laneAvoidance?: boolean, autoSwitch?: boolean }} opts
 */
export function setPassingDebugFlags(opts) {
  if (opts.errorMult !== undefined) _runtimeFlags.errorMult = opts.errorMult;
  if (opts.receiverLock !== undefined) _runtimeFlags.receiverLock = opts.receiverLock;
  if (opts.laneAvoidance !== undefined) _runtimeFlags.laneAvoidance = opts.laneAvoidance;
  if (opts.autoSwitch !== undefined) _runtimeFlags.autoSwitch = opts.autoSwitch;
}

/** @returns {Readonly<typeof _runtimeFlags>} */
export function getPassingDebugFlags() {
  return _runtimeFlags;
}

// Last kick telemetry for HUD
const _lastKickTelemetry = {
  passType: /** @type {number} */ (PASS_TYPES.NONE),
  sigmaDeg: 0,
  speed: 0,
  elevDeg: 0,
  contactBallDist: 0,
  targetX: 0,
  targetZ: 0,
  openness: 1,
  eta: 0,
};

export function getLastKickTelemetry() {
  return _lastKickTelemetry;
}

/**
 * @param {import('./rng.js').RngState} rng
 * @returns {number}
 */
function sampleGaussian(rng) {
  const u1 = Math.max(1e-12, nextFloat(rng));
  const u2 = nextFloat(rng);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * @param {number} btn
 * @returns {number}
 */
function btnToInputBit(btn) {
  if (btn === BTN_PASS) return BIT_PASS;
  if (btn === BTN_THROUGH) return BIT_THROUGH;
  if (btn === BTN_LOB) return BIT_LOB;
  if (btn === BTN_SHOOT) return BIT_SHOOT;
  return 0;
}

/**
 * @param {number} btn
 * @returns {number}
 */
function btnToPassKind(btn) {
  if (btn === BTN_THROUGH) return 1;
  if (btn === BTN_LOB) return 2;
  return 0;
}

/**
 * @param {number} btn
 * @param {number} holdTime
 * @param {boolean} inCrossZone
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ type: number, charge: number, isTap: boolean }} out
 */
/**
 * @param {number} btn
 * @param {number} holdTime
 * @param {boolean} inCrossZone
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ type: number, charge: number, isTap: boolean }} out
 */
function resolveTypeAndCharge(btn, holdTime, inCrossZone, tuning, out) {
  const ps = tuning.passing;
  const isTap = holdTime < ps.tapMaxSeconds;
  const c = isTap ? ps.tapCharge : computeCharge(holdTime, ps);
  out.charge = c;
  out.isTap = isTap;

  if (btn === BTN_PASS) {
    out.type = !isTap && c >= ps.drivenMinCharge ? PASS_TYPES.DRIVEN : PASS_TYPES.GROUND;
  } else if (btn === BTN_THROUGH) {
    out.type =
      isTap || ps.throughHoldMode === 'ground' ? PASS_TYPES.THROUGH : PASS_TYPES.THROUGH_LOFT;
  } else if (btn === BTN_LOB) {
    out.type = inCrossZone ? PASS_TYPES.CROSS : PASS_TYPES.LOFT;
  } else {
    out.type = PASS_TYPES.GROUND;
  }
}

const _resolveOut = { type: 0, charge: 0, isTap: true };

/**
 * @param {number} passType
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig['passing']>} ps
 * @returns {number}
 */
function windupDurationFor(passType, ps) {
  if (passType === PASS_TYPES.LOFT || passType === PASS_TYPES.THROUGH_LOFT) return ps.windupLoft;
  if (passType === PASS_TYPES.CROSS) return ps.windupCross;
  if (passType === PASS_TYPES.THROUGH) return ps.windupThrough;
  return ps.windupGround;
}

/**
 * @param {number} passType
 * @returns {number}
 */
function passTypeToKind(passType) {
  if (passType === PASS_TYPES.THROUGH || passType === PASS_TYPES.THROUGH_LOFT) return 1;
  if (passType === PASS_TYPES.LOFT || passType === PASS_TYPES.CROSS) return 2;
  return 0;
}

/**
 * Compute horizontal ETA for ball to come within `maxDist` of player (px, pz).
 * Returns Infinity if closest approach exceeds `maxDist`.
 * @param {Float64Array} bPos
 * @param {Float64Array} bVel
 * @param {number} px
 * @param {number} pz
 * @param {number} maxDist
 * @returns {number}
 */
function computeIncomingEta(bPos, bVel, px, pz, maxDist) {
  const rx = bPos[0] - px;
  const rz = bPos[2] - pz;
  const vx = bVel[0];
  const vz = bVel[2];
  const vSq = vx * vx + vz * vz;
  if (vSq < 0.25) {
    return Math.hypot(rx, rz) <= maxDist ? 0 : Infinity;
  }
  const tCa = clamp(-(rx * vx + rz * vz) / vSq, 0, 1.5);
  const cx = rx + vx * tCa;
  const cz = rz + vz * tCa;
  if (Math.hypot(cx, cz) <= maxDist) {
    return tCa;
  }
  return Infinity;
}

/**
 * Shared internal entry point to initiate a pass action (used by controlled input and scripted/AI callers).
 * @param {import('./state.js').MatchState} state
 * @param {number} playerIdx
 * @param {number} button - BTN_PASS | BTN_THROUGH | BTN_LOB
 * @param {number} charge - [0, 1]
 * @param {boolean} isTap
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {number} [dirXOverride]
 * @param {number} [dirZOverride]
 * @param {number} [modifierBit=0]
 * @returns {boolean}
 */
export function requestAction(
  state,
  playerIdx,
  button,
  charge,
  isTap,
  tuning,
  geometry,
  dirXOverride,
  dirZOverride,
  modifierBit = 0
) {
  const p = state.players;
  if (button === BTN_SHOOT) {
    const sh = tuning.shooting;
    if (!sh.enabled || p.actionState[playerIdx] !== ACTION_STATES.NONE || p.actionLock[playerIdx] > 0 || p.shotLockout[playerIdx] > 0) {
      return false;
    }
    const poss = state.ball.possessor === playerIdx;
    const bx = state.ball.pos[0];
    const by = state.ball.pos[1];
    const bz = state.ball.pos[2];
    const dist = Math.hypot(bx - p.pos[playerIdx * 3], bz - p.pos[playerIdx * 3 + 2]);
    const canVolley = !poss && state.ball.possessor < 0 && by >= sh.volley.minHeight && by <= sh.volley.maxHeight && dist <= sh.kickReach;
    if (!poss && !canVolley) return false;
    const slot = p.controlledBy[playerIdx];
    let sx = dirXOverride ?? (slot >= 0 ? state.inputs.dirX[slot] : Math.sin(p.rotY[playerIdx]));
    let sz = dirZOverride ?? (slot >= 0 ? state.inputs.dirZ[slot] : Math.cos(p.rotY[playerIdx]));
    if (Math.hypot(sx, sz) < 1e-4) {
      sx = Math.sin(p.rotY[playerIdx]);
      sz = Math.cos(p.rotY[playerIdx]);
    }
    const effC = isTap ? sh.tapCharge : clamp(charge, 0, 1);
    startShotWindup(state, playerIdx, effC, isTap, modifierBit, sx, sz, !poss, tuning, geometry);
    return true;
  }

  const ps = tuning.passing;
  if (!ps.enabled || state.ball.possessor !== playerIdx) return false;
  if (p.actionState[playerIdx] !== ACTION_STATES.NONE || p.actionLock[playerIdx] > 0) {
    return false;
  }

  const i3 = playerIdx * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const team = p.team[playerIdx];
  const attackDir = team === 0 ? 1 : -1;
  const slot = p.controlledBy[playerIdx];

  let sx = dirXOverride ?? (slot >= 0 ? state.inputs.dirX[slot] : Math.sin(p.rotY[playerIdx]));
  let sz = dirZOverride ?? (slot >= 0 ? state.inputs.dirZ[slot] : Math.cos(p.rotY[playerIdx]));
  const sMag = Math.hypot(sx, sz);
  if (sMag < 1e-4) {
    sx = Math.sin(p.rotY[playerIdx]);
    sz = Math.cos(p.rotY[playerIdx]);
  }

  computeCrossInfo(px, pz, sz, attackDir, geometry, tuning, state, playerIdx, 1, _crossOut);

  /** @type {number} */
  let passType = PASS_TYPES.GROUND;
  if (button === BTN_PASS) {
    passType = !isTap && charge >= ps.drivenMinCharge ? PASS_TYPES.DRIVEN : PASS_TYPES.GROUND;
  } else if (button === BTN_THROUGH) {
    passType =
      isTap || ps.throughHoldMode === 'ground' ? PASS_TYPES.THROUGH : PASS_TYPES.THROUGH_LOFT;
  } else if (button === BTN_LOB) {
    passType = _crossOut.inZone ? PASS_TYPES.CROSS : PASS_TYPES.LOFT;
  }

  const c = isTap ? ps.tapCharge : clamp(charge, 0, 1);
  const kind = passTypeToKind(passType);
  computeAssist(state, playerIdx, sx, sz, kind, p.assistTarget[playerIdx], tuning, _assistOut);

  p.pendingReceiver[playerIdx] = _assistOut.target;
  p.actionState[playerIdx] = ACTION_STATES.WINDUP;
  p.actionType[playerIdx] = passType;
  p.actionTimer[playerIdx] = windupDurationFor(passType, ps);
  p.actionDuration[playerIdx] = p.actionTimer[playerIdx];
  p.kickFoot[playerIdx] = chooseKickFoot(p.rotY[playerIdx], px, pz, state.ball.pos[0], state.ball.pos[2]);
  p.actionClipKind[playerIdx] = actionClipKindForPass(passType);
  p.reactTimer[playerIdx] = 0;
  p.reactDuration[playerIdx] = 0;
  p.reactType[playerIdx] = ACTION_CLIPS.NONE;
  p.chargeButton[playerIdx] = button;
  p.queuedCharge[playerIdx] = c;
  p.queuedType[playerIdx] = isTap ? 1 : 0; // 1 = tap (auto power), 0 = hold (manual)
  p.oneTouch[playerIdx] = 0;

  emit(state, EVENT_TYPES.PASS_STARTED, c, passType, 0, 0, playerIdx, _assistOut.target);
  return true;
}

/**
 * Execute kick at CONTACT when windup reaches 0.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
function executeContactKick(state, i, tuning, geometry) {
  const ps = tuning.passing;
  const rad = tuning.passingRad;
  const p = state.players;
  const b = state.ball;
  const i3 = i * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const bx = b.pos[0];
  const bz = b.pos[2];

  const ballDist = Math.hypot(bx - px, bz - pz);
  _lastKickTelemetry.contactBallDist = ballDist;
  if (ballDist > ps.kickAbortReach) {
    p.actionState[i] = ACTION_STATES.NONE;
    p.actionType[i] = PASS_TYPES.NONE;
    emit(state, EVENT_TYPES.PASS_CANCELLED, PASS_CANCEL_REASONS.TOO_FAR, 0, 0, 0, i, -1);
    return;
  }
  const stretched = ballDist > ps.kickReach;

  const passType = p.actionType[i];
  const c = p.queuedCharge[i];
  const isTap = p.queuedType[i] === 1;
  const lockedRecv = p.pendingReceiver[i];
  const team = p.team[i];
  const attackDir = team === 0 ? 1 : -1;
  const slot = p.controlledBy[i];

  let stickX = slot >= 0 ? state.inputs.dirX[slot] : Math.sin(p.rotY[i]);
  let stickZ = slot >= 0 ? state.inputs.dirZ[slot] : Math.cos(p.rotY[i]);
  const sMag = Math.hypot(stickX, stickZ);
  const rawDirX = sMag > 0.35 ? stickX / sMag : Math.sin(p.rotY[i]);
  const rawDirZ = sMag > 0.35 ? stickZ / sMag : Math.cos(p.rotY[i]);

  const levelKey = /** @type {'high'|'medium'|'low'|'manual'} */ (ps.assistLevel);
  let alpha = ps.assistLevels[levelKey].alpha;
  if (sMag > ps.manualBreakout) alpha *= 0.5;

  let targetX = px + rawDirX * 16;
  let targetZ = pz + rawDirZ * 16;
  let aimX = rawDirX;
  let aimZ = rawDirZ;
  let launchSpeed = 12;
  let elevRad = 0;
  let backspin = 0;
  let curve = 0;
  let travelTime = 1.0;

  if (passType === PASS_TYPES.CROSS) {
    computeCrossInfo(px, pz, rawDirZ, attackDir, geometry, tuning, state, i, alpha, _crossOut);
    targetX = _crossOut.x;
    targetZ = _crossOut.z;
    curve = _crossOut.curve;
    backspin = ps.loftBackspin;

    const dist = Math.max(1, Math.hypot(targetX - px, targetZ - pz));
    const elT = clamp(dist / 45, 0, 1);
    elevRad = rad.crossElevMin + (rad.crossElevMax - rad.crossElevMin) * elT;
    flightSolve(dist, elevRad, backspin, curve, tuning, _flightOut);

    if (isTap) {
      launchSpeed = _flightOut.speed;
    } else {
      launchSpeed = ps.cross.speedBase + ps.cross.speedRange * c;
    }
    const baseAz = Math.atan2(targetZ - pz, targetX - px) + _flightOut.azOffsetRad;
    aimX = Math.cos(baseAz);
    aimZ = Math.sin(baseAz);
    travelTime = _flightOut.flightTime;
  } else {
    // Recompute aim vs locked receiver only (do not re-pick target)
    if (lockedRecv >= 0 && lockedRecv < p.count) {
      const r3 = lockedRecv * 3;
      const rx = p.pos[r3];
      const rz = p.pos[r3 + 2];
      const rvx = p.vel[r3];
      const rvz = p.vel[r3 + 2];
      const baseDist = Math.max(0.5, Math.hypot(rx - px, rz - pz));

      if (passType === PASS_TYPES.LOFT || passType === PASS_TYPES.THROUGH_LOFT) {
        elevRad = loftElevationForDistance(baseDist, tuning);
        backspin = ps.loftBackspin;
        flightSolve(baseDist, elevRad, backspin, 0, tuning, _flightOut);
        const ft = _flightOut.flightTime;
        const rSpd = Math.hypot(rvx, rvz);
        const leadMult = passType === PASS_TYPES.THROUGH_LOFT ? ps.lead.lambdaThrough : ps.lead.lambdaGround;
        let lx = rSpd > 0.05 ? rvx * ft * leadMult : 0;
        let lz = rSpd > 0.05 ? rvz * ft * leadMult : 0;
        const lMag = Math.hypot(lx, lz);
        if (lMag > ps.lead.maxLead && lMag > 1e-9) {
          lx *= ps.lead.maxLead / lMag;
          lz *= ps.lead.maxLead / lMag;
        }
        targetX = rx + lx;
        targetZ = rz + lz;
        clampCorridor(targetX, targetZ, c, attackDir, geometry, tuning, _clampOut);
        targetX = _clampOut.x;
        targetZ = _clampOut.z;

        const leadDist = Math.max(1, Math.hypot(targetX - px, targetZ - pz));
        elevRad = loftElevationForDistance(leadDist, tuning);
        flightSolve(leadDist, elevRad, backspin, 0, tuning, _flightOut);
        if (isTap) {
          launchSpeed = _flightOut.speed;
        } else {
          launchSpeed =
            passType === PASS_TYPES.THROUGH_LOFT
              ? ps.throughLoftBase + ps.throughLoftRange * c
              : ps.loftSpeedBase + ps.loftSpeedRange * c;
          if (_clampOut.clamped) {
            launchSpeed = Math.min(launchSpeed, _flightOut.speed);
          }
        }
        travelTime = _flightOut.flightTime;
      } else {
        // GROUND, DRIVEN, or THROUGH (ground)
        const isThrough = passType === PASS_TYPES.THROUGH;
        const targetArrival = isThrough ? ps.autoArrivalSpeedThrough : ps.autoArrivalSpeed;
        let estSpeed = isTap
          ? autoPower(baseDist, targetArrival, tuning)
          : isThrough
            ? ps.throughGroundBase + ps.throughGroundRange * c
            : ps.groundSpeedBase + ps.groundSpeedRange * c;

        if (passType === PASS_TYPES.DRIVEN) {
          estSpeed *= ps.drivenMult;
          elevRad = rad.drivenElev;
        }

        solveLeadTarget(px, pz, rx, rz, rvx, rvz, attackDir, estSpeed, isThrough, tuning, _leadOut);
        targetX = _leadOut.x;
        targetZ = _leadOut.z;
        clampCorridor(targetX, targetZ, c, attackDir, geometry, tuning, _clampOut);
        targetX = _clampOut.x;
        targetZ = _clampOut.z;

        const finalDist = Math.max(0.5, Math.hypot(targetX - px, targetZ - pz));
        if (isTap) {
          launchSpeed = autoPower(finalDist, targetArrival, tuning);
        } else {
          launchSpeed = estSpeed;
          if (_clampOut.clamped) {
            launchSpeed = Math.min(launchSpeed, stoppingPowerForDistance(finalDist, tuning));
          }
        }
        travelTime = _leadOut.travelTime;
      }

      const tx = targetX - px;
      const tz = targetZ - pz;
      const tLen = Math.max(1e-6, Math.hypot(tx, tz));
      const bxDir = tx / tLen;
      const bzDir = tz / tLen;
      // Blend direction using assist alpha for ground/through/loft when stick is active
      if (sMag > 0.35 && passType !== PASS_TYPES.THROUGH && passType !== PASS_TYPES.THROUGH_LOFT) {
        const ax = rawDirX * (1 - alpha) + bxDir * alpha;
        const az = rawDirZ * (1 - alpha) + bzDir * alpha;
        const aLen = Math.max(1e-6, Math.hypot(ax, az));
        aimX = ax / aLen;
        aimZ = az / aLen;
      } else {
        aimX = bxDir;
        aimZ = bzDir;
      }
    } else {
      // No target (manual or empty cone)
      const defaultDist = 18;
      if (passType === PASS_TYPES.LOFT || passType === PASS_TYPES.THROUGH_LOFT) {
        elevRad = loftElevationForDistance(defaultDist, tuning);
        backspin = ps.loftBackspin;
        flightSolve(defaultDist, elevRad, backspin, 0, tuning, _flightOut);
        launchSpeed = isTap
          ? _flightOut.speed
          : passType === PASS_TYPES.THROUGH_LOFT
            ? ps.throughLoftBase + ps.throughLoftRange * c
            : ps.loftSpeedBase + ps.loftSpeedRange * c;
      } else {
        launchSpeed = isTap
          ? ps.autoPowerMin + 6
          : passType === PASS_TYPES.THROUGH
            ? ps.throughGroundBase + ps.throughGroundRange * c
            : ps.groundSpeedBase + ps.groundSpeedRange * c;
        if (passType === PASS_TYPES.DRIVEN) {
          launchSpeed *= ps.drivenMult;
          elevRad = rad.drivenElev;
        }
      }
      targetX = px + aimX * defaultDist;
      targetZ = pz + aimZ * defaultDist;
    }
  }

  // Error sigma composition (spec 3.4 / section 6f)
  const fx = Math.sin(p.rotY[i]);
  const fz = Math.cos(p.rotY[i]);
  const offAxis = Math.acos(clamp(aimX * fx + aimZ * fz, -1, 1));
  const isOffBalance =
    p.locoState[i] === LOCO_STATES.TURN || Math.abs(p.headingRate[i]) * p.speed[i] > 6.0;

  let hasPress = false;
  const pressSq = ps.pressureRadius * ps.pressureRadius;
  for (let k = 0; k < p.count; k++) {
    if (p.team[k] === team) continue;
    const ox = p.pos[k * 3] - px;
    const oz = p.pos[k * 3 + 2] - pz;
    if (ox * ox + oz * oz <= pressSq) {
      hasPress = true;
      break;
    }
  }

  let sigma =
    rad.errorBase * (1.5 - p.passStat[i]) +
    (offAxis > rad.offAxisThreshold ? rad.offAxisError : 0) +
    (isOffBalance ? rad.offBalanceError : 0) +
    (hasPress ? rad.pressureError : 0) +
    (p.oneTouch[i] === 1 ? rad.oneTouchError * clamp(Math.hypot(b.vel[0], b.vel[2]) / 15, 0, 1) : 0) +
    (stretched ? rad.stretchError : 0);

  if (c > ps.overchargeAt) sigma *= ps.overchargeErrorMult;
  sigma = Math.min(sigma, rad.errorMax) * _runtimeFlags.errorMult;

  const azNoise = sigma > 0 ? sampleGaussian(state.rng) * sigma : 0;
  const elNoise = sigma > 0 && elevRad > 0 ? sampleGaussian(state.rng) * sigma * 0.5 : 0;

  const azDeg = ((Math.atan2(aimZ, aimX) + azNoise) * 180) / Math.PI;
  const elDeg = (Math.max(0, elevRad + elNoise) * 180) / Math.PI;

  applyKick(state, launchSpeed, elDeg, azDeg, backspin, curve, team, i, tuning);

  // For flat ground/through passes, set rolling contact and pure-roll spin (zero slip)
  if (elDeg <= 0.01) {
    b.contact = 1;
    b.pos[1] = tuning.ball.radius;
    b.prevPos[1] = tuning.ball.radius;
    rollingSpinFor(b.vel[0], b.vel[2], tuning.ball.radius, _spinOut);
    b.angVel[0] = _spinOut.x;
    b.angVel[1] = _spinOut.y;
    b.angVel[2] = _spinOut.z;
  }

  // Release possession cleanly and set passer lockout
  const prevPoss = b.possessor;
  if (prevPoss >= 0) {
    b.possessor = -1;
    b.possessionTime = 0;
    b.releaseTimer = 0;
    emit(state, EVENT_TYPES.POSSESSION_CHANGED, RELEASE_REASONS.MANUAL, 0, 0, 0, -1, prevPoss);
  }
  p.possessionLockout[i] = ps.receiver.passerLockout;

  b.intendedReceiver = lockedRecv;
  b.passerTeam = team;
  b.passFlightTimer = 0;
  b.passType = passType;

  const targetDist = Math.hypot(targetX - px, targetZ - pz);
  emit(
    state,
    EVENT_TYPES.PASS_KICKED,
    launchSpeed,
    passType,
    c,
    targetDist,
    i,
    lockedRecv
  );

  // Telemetry for HUD
  _lastKickTelemetry.passType = passType;
  _lastKickTelemetry.sigmaDeg = (sigma * 180) / Math.PI;
  _lastKickTelemetry.speed = launchSpeed;
  _lastKickTelemetry.elevDeg = elDeg;
  _lastKickTelemetry.targetX = targetX;
  _lastKickTelemetry.targetZ = targetZ;
  _lastKickTelemetry.eta = travelTime;

  // Enter FOLLOW
  p.actionState[i] = ACTION_STATES.FOLLOW;
  p.actionTimer[i] = passType === PASS_TYPES.CROSS ? Math.max(ps.followSeconds, ps.followCarrySeconds) : ps.followSeconds;
  p.actionDuration[i] = p.actionTimer[i];
  p.oneTouch[i] = 0;

  // Start RECEIVE on locked receiver & lane avoidance on nearby teammates
  if (lockedRecv >= 0 && lockedRecv < p.count) {
    p.task[lockedRecv] = TASKS.RECEIVE;
    p.receiveTimer[lockedRecv] = 0;
    emit(state, EVENT_TYPES.RECEIVE_STARTED, travelTime, 0, 0, 0, lockedRecv, i);
  }

  if (_runtimeFlags.laneAvoidance) {
    const segDx = targetX - px;
    const segDz = targetZ - pz;
    const segLenSq = segDx * segDx + segDz * segDz;
    if (segLenSq > 1e-4) {
      for (let k = 0; k < p.count; k++) {
        if (k === i || k === lockedRecv || p.team[k] !== team) continue;
        const kx = p.pos[k * 3];
        const kz = p.pos[k * 3 + 2];
        const tProj = ((kx - px) * segDx + (kz - pz) * segDz) / segLenSq;
        if (tProj > 0.05 && tProj < 0.95) {
          const cx = px + segDx * tProj;
          const cz = pz + segDz * tProj;
          const dLane = Math.hypot(kx - cx, kz - cz);
          if (dLane <= ps.receiver.laneAvoidRadius) {
            // Only avoid if no opponent is within 1.5 m of intercepting that spot
            let oppClose = false;
            for (let o = 0; o < p.count; o++) {
              if (p.team[o] === team) continue;
              if (Math.hypot(p.pos[o * 3] - cx, p.pos[o * 3 + 2] - cz) <= 1.5) {
                oppClose = true;
                break;
              }
            }
            if (!oppClose) {
              p.laneAvoidTimer[k] = ps.receiver.laneAvoidSeconds;
              p.intentX[k] = 0;
              p.intentZ[k] = 0;
              p.intentSprint[k] = 0;
            }
          }
        }
      }
    }
  }
}

/**
 * Update receiver intercept intents and preview assist at 30 Hz (or from logicStep).
 * Zero per-call heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepPassingLogic(state, tuning, geometry) {
  const ps = tuning.passing;
  if (!ps.enabled) return;

  const p = state.players;
  const b = state.ball;

  // Preview assist for human-controlled possessors
  for (let i = 0; i < p.count; i++) {
    const slot = p.controlledBy[i];
    if (slot >= 0 && b.possessor === i) {
      const sx = state.inputs.dirX[slot];
      const sz = state.inputs.dirZ[slot];
      const kind = p.actionState[i] === ACTION_STATES.CHARGING ? btnToPassKind(p.chargeButton[i]) : 0;
      computeAssist(state, i, sx, sz, kind, p.assistTarget[i], tuning, _assistOut);
      p.assistTarget[i] = _assistOut.target;
      p.assistScore[i] = _assistOut.score;
      _lastKickTelemetry.openness = _assistOut.openness;
    } else if (slot < 0) {
      p.assistTarget[i] = -1;
      p.assistScore[i] = 0;
    }
  }

  // Receiver intercept steering
  const recv = b.intendedReceiver;
  if (recv >= 0 && recv < p.count && p.task[recv] === TASKS.RECEIVE) {
    const slot = p.controlledBy[recv];
    if (
      slot >= 0 &&
      Math.hypot(state.inputs.moveX[slot], state.inputs.moveY[slot]) >= tuning.player.inputDeadzone
    ) {
      p.intentX[recv] = 0;
      p.intentZ[recv] = 0;
      p.intentSprint[recv] = 0;
      return;
    }
    const nSamples = predictBallPath(
      state,
      ps.receiver.pathHorizon,
      ps.receiver.pathStep,
      tuning,
      geometry,
      _pathXZ,
      _pathY,
      _pathT
    );

    const r3 = recv * 3;
    const rx = p.pos[r3];
    const rz = p.pos[r3 + 2];
    const jogSpd = tuning.player.jogSpeed;
    const sprintSpd =
      tuning.player.sprintSpeedAtStat05 +
      ((p.speedStat[recv] - 0.5) / 0.5) *
        (tuning.player.sprintSpeedAtStat10 - tuning.player.sprintSpeedAtStat05);

    let chosenIdx = nSamples - 1;
    let useSprint = 1;
    const isAir = b.passType === PASS_TYPES.LOFT || b.passType === PASS_TYPES.CROSS || b.passType === PASS_TYPES.THROUGH_LOFT;

    for (let s = 0; s < nSamples; s++) {
      const t = _pathT[s];
      if (isAir && t >= 0.2 && _pathY[s] > tuning.ballControl.trapHeightMax) continue;
      if (isAir && t < 0.2) continue;
      const sx = _pathXZ[s * 2];
      const sz = _pathXZ[s * 2 + 1];
      const d = Math.hypot(sx - rx, sz - rz);
      if (d <= jogSpd * Math.max(0, t - ps.receiver.sprintSlack)) {
        chosenIdx = s;
        useSprint = 0;
        break;
      }
      if (d <= sprintSpd * Math.max(0, t - ps.receiver.sprintSlack * 0.5)) {
        chosenIdx = s;
        useSprint = 1;
        break;
      }
    }

    const tx = _pathXZ[chosenIdx * 2];
    const tz = _pathXZ[chosenIdx * 2 + 1];
    const dx = tx - rx;
    const dz = tz - rz;
    const dist = Math.hypot(dx, dz);
    if (dist <= ps.receiver.arriveRadius && Math.hypot(b.vel[0], b.vel[2]) < 9.0) {
      p.intentX[recv] = 0;
      p.intentZ[recv] = 0;
      p.intentSprint[recv] = 0;
    } else if (dist > 1e-4) {
      p.intentX[recv] = dx / dist;
      p.intentZ[recv] = dz / dist;
      p.intentSprint[recv] = useSprint;
    }
  }
}

/**
 * Per-physics-tick action pipeline (charging, buffering, windup, contact, follow, receiver locks).
 * Zero per-tick heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepActions(state, dt, tuning, geometry) {
  if (
    state.match?.enabled === 1 &&
    (state.phase === PHASES.FULL_TIME ||
      state.phase === PHASES.HALF_TIME ||
      state.phase === PHASES.GOAL_SCORED ||
      state.phase === PHASES.OUT_OF_BOUNDS)
  ) {
    return;
  }
  const ps = tuning.passing;
  const sh = tuning.shooting;
  if (!ps.enabled && !sh.enabled) return;

  if (sh.enabled) {
    stepHeaders(state, dt, tuning, geometry);
  }

  const p = state.players;
  const b = state.ball;
  const inp = state.inputs;
  const count = p.count;

  // a) Stick direction smoothing
  const smoothAlpha = 1 - Math.exp(-dt / Math.max(1e-4, ps.stickSmoothTau));
  for (let s = 0; s < 4; s++) {
    inp.dirX[s] += (inp.moveX[s] - inp.dirX[s]) * smoothAlpha;
    inp.dirZ[s] += (inp.moveY[s] - inp.dirZ[s]) * smoothAlpha;
  }

  // Track coyote timer when possessor loses ball
  for (let i = 0; i < count; i++) {
    if (p.coyoteTimer[i] > 0) p.coyoteTimer[i] = Math.max(0, p.coyoteTimer[i] - dt);
    if (p.laneAvoidTimer[i] > 0) {
      p.laneAvoidTimer[i] = Math.max(0, p.laneAvoidTimer[i] - dt);
      if (p.laneAvoidTimer[i] === 0 && p.task[i] === TASKS.NONE) {
        p.intentX[i] = 0;
        p.intentZ[i] = 0;
      }
    }
  }
  if (b.possessor < 0 && b.lastTouchPlayer >= 0 && b.lastTouchTick === state.meta.tick - 1) {
    // Only set coyote on unexpected loss (not our own kick)
    const lp = b.lastTouchPlayer;
    if (p.actionState[lp] === ACTION_STATES.NONE && p.possessionLockout[lp] === 0) {
      p.coyoteTimer[lp] = ps.coyote;
    }
  }

  // Pass flight tracking, hard receiver lock, and control switch
  if (b.intendedReceiver >= 0) {
    b.passFlightTimer += dt;
    const recv = b.intendedReceiver;
    p.receiveTimer[recv] += dt;

    // Auto-switch human control to receiver after switchDelay
    if (
      _runtimeFlags.autoSwitch &&
      b.lastTouchPlayer >= 0 &&
      p.controlledBy[b.lastTouchPlayer] >= 0 &&
      p.receiveTimer[recv] >= ps.receiver.switchDelay &&
      p.controlledBy[recv] < 0
    ) {
      const slot = p.controlledBy[b.lastTouchPlayer];
      p.controlledBy[b.lastTouchPlayer] = -1;
      p.controlledBy[recv] = slot;
      p.intentX[recv] = 0;
      p.intentZ[recv] = 0;
      p.intentSprint[recv] = 0;
      p.intentX[b.lastTouchPlayer] = 0;
      p.intentZ[b.lastTouchPlayer] = 0;
      emit(state, EVENT_TYPES.PLAYER_SWITCHED, 0, 0, 0, 0, recv, b.lastTouchPlayer);
    }

    // Hard receiver lock (anti-hijack) on teammates
    if (_runtimeFlags.receiverLock) {
      for (let k = 0; k < count; k++) {
        if (k !== recv && p.team[k] === b.passerTeam && p.possessionLockout[k] < 0.1) {
          p.possessionLockout[k] = 0.1;
        }
      }
    }

    // End RECEIVE check: opponent touch/claim, receiver claimed, timeout, or out of bounds
    const oppTouched =
      b.lastTouchPlayer >= 0 && p.team[b.lastTouchPlayer] !== b.passerTeam && b.passFlightTimer > dt;
    const oppPoss = b.possessor >= 0 && p.team[b.possessor] !== b.passerTeam;
    const recvPoss = b.possessor === recv;
    const outBounds =
      Math.abs(b.pos[0]) > geometry.halfLength + 4 || Math.abs(b.pos[2]) > geometry.halfWidth + 4;

    if (recvPoss || oppPoss || oppTouched || p.receiveTimer[recv] > ps.receiver.lockTimeout || outBounds) {
      p.task[recv] = TASKS.NONE;
      p.intentX[recv] = 0;
      p.intentZ[recv] = 0;
      p.intentSprint[recv] = 0;
      b.intendedReceiver = -1;
      b.passerTeam = -1;
      b.passFlightTimer = 0;
      b.passType = PASS_TYPES.NONE;
    }
  }

  // Per-player action state machine
  for (let i = 0; i < count; i++) {
    const slot = p.controlledBy[i];
    const isPoss = b.possessor === i;

    // Update buffer timer
    if (p.queuedTimer[i] > 0) {
      p.queuedTimer[i] -= dt;
      if (p.queuedTimer[i] <= 0) {
        p.queuedTimer[i] = 0;
        p.queuedButton[i] = BTN_NONE;
        p.queuedType[i] = 0;
        p.chargeTime[i] = 0;
      } else if (slot >= 0 && (inp.held[slot] & btnToInputBit(p.queuedButton[i])) !== 0) {
        p.chargeTime[i] += dt;
      }
    }

    // Handle controlled player input edges
    if (slot >= 0 && slot < 4) {
      const pressed = inp.pressed[slot];
      const released = inp.released[slot];
      const held = inp.held[slot];

      let pressedBtn = BTN_NONE;
      if (sh.enabled && (pressed & BIT_SHOOT) !== 0) pressedBtn = BTN_SHOOT;
      else if (ps.enabled && (pressed & BIT_PASS) !== 0) pressedBtn = BTN_PASS;
      else if (ps.enabled && (pressed & BIT_THROUGH) !== 0) pressedBtn = BTN_THROUGH;
      else if (ps.enabled && (pressed & BIT_LOB) !== 0) pressedBtn = BTN_LOB;

      if (pressedBtn !== BTN_NONE) {
        const lockout = pressedBtn === BTN_SHOOT ? p.shotLockout[i] : p.possessionLockout[i];
        if (isPoss && p.actionState[i] === ACTION_STATES.NONE && lockout === 0 && p.actionLock[i] === 0) {
          p.actionState[i] = ACTION_STATES.CHARGING;
          p.chargeButton[i] = pressedBtn;
          p.chargeTime[i] = 0;
          p.oneTouch[i] = b.possessionTime <= (pressedBtn === BTN_SHOOT ? sh.lateBuffer : ps.bufferLate) ? 1 : 0;
        } else if (
          p.actionState[i] === ACTION_STATES.CHARGING &&
          pressedBtn !== p.chargeButton[i] &&
          (p.chargeTime[i] < ps.tapMaxSeconds || (pressedBtn === BTN_SHOOT && p.chargeTime[i] <= 0.12))
        ) {
          // SHOOT cancels a recent pass charge (<= 0.12 s); same-category switches within tapMaxSeconds
          p.chargeButton[i] = pressedBtn;
          p.chargeTime[i] = 0;
        } else if (!isPoss) {
          const bufWin =
            pressedBtn === BTN_SHOOT
              ? sh.bufferShoot
              : pressedBtn === BTN_THROUGH
                ? ps.bufferThrough
                : pressedBtn === BTN_LOB
                  ? ps.bufferLob
                  : ps.bufferPass;
          const eta = computeIncomingEta(b.pos, b.vel, p.pos[i * 3], p.pos[i * 3 + 2], ps.bufferMaxDistance);
          const sameTeamPoss = b.possessor >= 0 && p.team[b.possessor] === p.team[i];
          const canReplaceQueue =
            p.queuedButton[i] === BTN_NONE ||
            pressedBtn === BTN_SHOOT ||
            p.queuedButton[i] !== BTN_SHOOT;
          if (
            (p.coyoteTimer[i] > 0 || (eta <= bufWin && !sameTeamPoss)) &&
            p.actionState[i] === ACTION_STATES.NONE &&
            canReplaceQueue
          ) {
            p.queuedButton[i] = pressedBtn;
            p.queuedTimer[i] = bufWin;
            p.queuedType[i] = 0; // not yet released
            p.chargeTime[i] = 0;
          }
        }
      }

      // Charging state -> check release (released edge OR held bit clear)
      if (p.actionState[i] === ACTION_STATES.CHARGING) {
        const bit = btnToInputBit(p.chargeButton[i]);
        const wasReleased = (released & bit) !== 0 || (held & bit) === 0;
        if (wasReleased) {
          if (p.chargeButton[i] === BTN_SHOOT) {
            if (isPoss) {
              const isTap = p.chargeTime[i] <= ps.tapMaxSeconds;
              const c = isTap ? sh.tapCharge : computeCharge(p.chargeTime[i], ps);
              const modBit = sampleShotModifier(held);
              startShotWindup(
                state,
                i,
                c,
                isTap,
                modBit,
                inp.dirX[slot],
                inp.dirZ[slot],
                p.oneTouch[i] === 1,
                tuning,
                geometry
              );
            } else {
              p.actionState[i] = ACTION_STATES.NONE;
            }
          } else {
            const team = p.team[i];
            const attackDir = attackSign(state, team);
            computeCrossInfo(
              p.pos[i * 3],
              p.pos[i * 3 + 2],
              inp.dirZ[slot],
              attackDir,
              geometry,
              tuning,
              state,
              i,
              1,
              _crossOut
            );
            resolveTypeAndCharge(p.chargeButton[i], p.chargeTime[i], _crossOut.inZone, tuning, _resolveOut);

            if (isPoss) {
              const kind = passTypeToKind(_resolveOut.type);
              computeAssist(state, i, inp.dirX[slot], inp.dirZ[slot], kind, p.assistTarget[i], tuning, _assistOut);
              p.pendingReceiver[i] = _assistOut.target;
              p.actionState[i] = ACTION_STATES.WINDUP;
              p.actionType[i] = _resolveOut.type;
              p.actionTimer[i] = p.oneTouch[i] === 1 ? ps.oneTouchWindup : windupDurationFor(_resolveOut.type, ps);
              p.actionDuration[i] = p.actionTimer[i];
              p.kickFoot[i] = chooseKickFoot(p.rotY[i], p.pos[i * 3], p.pos[i * 3 + 2], b.pos[0], b.pos[2]);
              p.actionClipKind[i] = actionClipKindForPass(_resolveOut.type);
              p.reactTimer[i] = 0;
              p.reactDuration[i] = 0;
              p.reactType[i] = ACTION_CLIPS.NONE;
              p.queuedCharge[i] = _resolveOut.charge;
              p.queuedType[i] = _resolveOut.isTap ? 1 : 0;
              emit(state, EVENT_TYPES.PASS_STARTED, _resolveOut.charge, _resolveOut.type, 0, 0, i, _assistOut.target);
            } else {
              p.actionState[i] = ACTION_STATES.NONE;
            }
          }
        } else {
          p.chargeTime[i] += dt;
        }
      }

      // Check if queued button was released before claim
      if (p.queuedButton[i] !== BTN_NONE && p.queuedType[i] === 0) {
        const qBit = btnToInputBit(p.queuedButton[i]);
        if ((released & qBit) !== 0 || (held & qBit) === 0) {
          p.queuedCharge[i] = p.chargeTime[i];
          p.queuedType[i] = 1; // released & ready
        }
      }
    }

    // Execute queued one-touch volley on airborne ball
    if (
      !isPoss &&
      b.possessor < 0 &&
      p.queuedButton[i] === BTN_SHOOT &&
      p.actionState[i] === ACTION_STATES.NONE &&
      b.pos[1] >= sh.volley.minHeight &&
      b.pos[1] <= sh.volley.maxHeight &&
      Math.hypot(b.pos[0] - p.pos[i * 3], b.pos[2] - p.pos[i * 3 + 2]) <= sh.kickReach
    ) {
      const holdT = p.queuedType[i] === 1 ? p.queuedCharge[i] : p.chargeTime[i];
      const isTap = holdT <= ps.tapMaxSeconds;
      const c = Math.max(sh.oneTouchMinCharge, isTap ? sh.tapCharge : computeCharge(holdT, ps));
      const sx = slot >= 0 ? inp.dirX[slot] : Math.sin(p.rotY[i]);
      const sz = slot >= 0 ? inp.dirZ[slot] : Math.cos(p.rotY[i]);
      const modBit = slot >= 0 ? sampleShotModifier(inp.held[slot]) : 0;
      p.queuedButton[i] = BTN_NONE;
      p.queuedTimer[i] = 0;
      p.chargeTime[i] = 0;
      startShotWindup(state, i, c, isTap, modBit, sx, sz, true, tuning, geometry);
      executeShotContact(state, i, true, tuning, geometry);
    }

    // Execute queued one-touch at claim tick
    if (isPoss && p.queuedButton[i] !== BTN_NONE && p.actionState[i] === ACTION_STATES.NONE) {
      const holdT = p.queuedType[i] === 1 ? p.queuedCharge[i] : p.chargeTime[i];
      const sx = slot >= 0 ? inp.dirX[slot] : Math.sin(p.rotY[i]);
      const sz = slot >= 0 ? inp.dirZ[slot] : Math.cos(p.rotY[i]);
      if (p.queuedButton[i] === BTN_SHOOT) {
        const isTap = holdT <= ps.tapMaxSeconds;
        const c = Math.max(sh.oneTouchMinCharge, isTap ? sh.tapCharge : computeCharge(holdT, ps));
        const modBit = slot >= 0 ? sampleShotModifier(inp.held[slot]) : 0;
        p.queuedButton[i] = BTN_NONE;
        p.queuedTimer[i] = 0;
        p.chargeTime[i] = 0;
        startShotWindup(state, i, c, isTap, modBit, sx, sz, true, tuning, geometry);
      } else {
        const team = p.team[i];
        const attackDir = attackSign(state, team);
        computeCrossInfo(p.pos[i * 3], p.pos[i * 3 + 2], sz, attackDir, geometry, tuning, state, i, 1, _crossOut);
        resolveTypeAndCharge(p.queuedButton[i], holdT, _crossOut.inZone, tuning, _resolveOut);

        const kind = passTypeToKind(_resolveOut.type);
        computeAssist(state, i, sx, sz, kind, p.assistTarget[i], tuning, _assistOut);
        p.pendingReceiver[i] = _assistOut.target;
        p.actionState[i] = ACTION_STATES.WINDUP;
        p.actionType[i] = _resolveOut.type;
        p.actionTimer[i] = ps.oneTouchWindup;
        p.actionDuration[i] = ps.oneTouchWindup;
        p.kickFoot[i] = chooseKickFoot(p.rotY[i], p.pos[i * 3], p.pos[i * 3 + 2], b.pos[0], b.pos[2]);
        p.actionClipKind[i] = actionClipKindForPass(_resolveOut.type);
        p.reactTimer[i] = 0;
        p.reactDuration[i] = 0;
        p.reactType[i] = ACTION_CLIPS.NONE;
        p.queuedCharge[i] = _resolveOut.charge;
        p.queuedType[i] = _resolveOut.isTap ? 1 : 0;
        p.oneTouch[i] = 1;

        p.queuedButton[i] = BTN_NONE;
        p.queuedTimer[i] = 0;
        p.chargeTime[i] = 0;
        emit(state, EVENT_TYPES.PASS_STARTED, _resolveOut.charge, _resolveOut.type, 0, 0, i, _assistOut.target);
      }
    }

    // WINDUP progression
    if (p.actionState[i] === ACTION_STATES.WINDUP) {
      if (p.shotType[i] !== SHOT_TYPES.NONE) {
        if (!isPoss && p.shotType[i] !== SHOT_TYPES.VOLLEY) {
          p.actionState[i] = ACTION_STATES.NONE;
          p.shotType[i] = SHOT_TYPES.NONE;
          p.chargeButton[i] = 0;
          emit(state, EVENT_TYPES.PASS_CANCELLED, PASS_CANCEL_REASONS.SHOT_CANCELLED, 0, 0, 0, i, -1);
        } else {
          const attackDir = attackSign(state, p.team[i]);
          const aimX = (attackDir > 0 ? geometry.halfLength : -geometry.halfLength) - p.pos[i * 3];
          const aimZ = -p.pos[i * 3 + 2];
          const aimAngle = Math.atan2(aimX, aimZ);
          const totalW = Math.max(0.05, p.oneTouch[i] === 1 ? sh.windupOneTouch : sh.windup);
          const maxStep = (tuning.passingRad.snapMax / totalW) * dt;
          const diff = wrapAngle(aimAngle - p.rotY[i]);
          p.rotY[i] = wrapAngle(p.rotY[i] + clamp(diff, -maxStep, maxStep));

          p.actionTimer[i] -= dt;
          if (p.actionTimer[i] <= 0) {
            executeShotContact(state, i, false, tuning, geometry);
          }
        }
      } else if (!isPoss) {
        p.actionState[i] = ACTION_STATES.NONE;
        p.actionType[i] = PASS_TYPES.NONE;
        p.actionDuration[i] = 0;
        p.actionClipKind[i] = ACTION_CLIPS.NONE;
        emit(state, EVENT_TYPES.PASS_CANCELLED, PASS_CANCEL_REASONS.LOST_BALL, 0, 0, 0, i, -1);
      } else {
        // Snap body toward locked receiver / aim direction up to snapMaxDeg total over windup
        const locked = p.pendingReceiver[i];
        let aimAngle = p.rotY[i];
        if (locked >= 0 && locked < count) {
          aimAngle = Math.atan2(p.pos[locked * 3] - p.pos[i * 3], p.pos[locked * 3 + 2] - p.pos[i * 3 + 2]);
        } else if (slot >= 0 && Math.hypot(inp.dirX[slot], inp.dirZ[slot]) > 0.35) {
          aimAngle = Math.atan2(inp.dirX[slot], inp.dirZ[slot]);
        }
        const totalW = Math.max(0.05, windupDurationFor(p.actionType[i], ps));
        const maxStep = (tuning.passingRad.snapMax / totalW) * dt;
        const diff = wrapAngle(aimAngle - p.rotY[i]);
        p.rotY[i] = wrapAngle(p.rotY[i] + clamp(diff, -maxStep, maxStep));

        p.actionTimer[i] -= dt;
        if (p.actionTimer[i] <= 0) {
          executeContactKick(state, i, tuning, geometry);
        }
      }
    } else if (p.actionState[i] === ACTION_STATES.FOLLOW) {
      p.actionTimer[i] -= dt;
      if (p.actionTimer[i] <= 0) {
        p.actionState[i] = ACTION_STATES.NONE;
        p.actionType[i] = PASS_TYPES.NONE;
        p.shotType[i] = SHOT_TYPES.NONE;
        p.actionDuration[i] = 0;
        p.actionClipKind[i] = ACTION_CLIPS.NONE;
      }
    }
  }
  if (sh.enabled) {
    updateShotPreview(state, tuning, geometry);
  }
}
