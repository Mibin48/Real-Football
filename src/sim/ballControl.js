// @ts-check
import { LOCO_STATES, ACTION_STATES, ACTION_CLIPS, TACKLE_STATES, GK_STATES, PHASES } from './state.js';
import { computeVSprintMax } from './locomotion.js';
import { nextFloat } from './rng.js';
import {
  emit,
  EVENT_TYPES,
  TOUCH_TYPES,
  TRAP_TYPES,
  RELEASE_REASONS,
} from './events.js';
import {
  clamp,
  evaluateTouchDistance,
  computeTouchInterval,
  computeTrapQuality,
  computeThighTrapForwardSpeed,
  computeChestTrapPop,
  rollingSpinFor,
  sweptBallVsCapsule,
  solveTouch,
} from './dribbleMath.js';

const _sweptOut = { t: 0, cx: 0, cy: 0, cz: 0, nx: 0, ny: 0, nz: 0, dist: 0 };
const _chestOut = { vy: 0, forwardSpeed: 0 };
const _spinOut = { x: 0, y: 0, z: 0 };
const _touchOut = { vx: 0, vz: 0, targetX: 0, targetZ: 0 };

/**
 * Sample standard normal N(0, 1) from state.rng (Box-Muller, zero allocation).
 * @param {import('./rng.js').RngState} rng
 * @returns {number}
 */
function sampleGaussian(rng) {
  const u1 = Math.max(1e-12, nextFloat(rng));
  const u2 = nextFloat(rng);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Step possession, trapping, deflections, dribbling touches, shielding, and knock-on.
 * Zero per-tick heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} _geometry
 */
export function stepBallControl(state, dt, tuning, _geometry) {
  if (
    state.match?.enabled === 1 &&
    (state.phase === PHASES.FULL_TIME ||
      state.phase === PHASES.HALF_TIME ||
      state.phase === PHASES.GOAL_SCORED ||
      state.phase === PHASES.OUT_OF_BOUNDS)
  ) {
    return;
  }
  const bc = tuning.ballControl;
  if (!bc.enabled) return;

  const radBc = tuning.ballControlRad;
  const pCfg = tuning.player;
  const bCfg = tuning.ball;
  const p = state.players;
  const b = state.ball;
  const inp = state.inputs;
  const count = p.count;

  for (let i = 0; i < count; i++) {
    p.touchTimer[i] += dt;
    if (p.possessionLockout[i] > 0) {
      p.possessionLockout[i] = Math.max(0, p.possessionLockout[i] - dt);
    }
    if (p.actionLock[i] > 0) {
      p.actionLock[i] = Math.max(0, p.actionLock[i] - dt);
    }
    if (p.deflectCooldown[i] > 0) {
      p.deflectCooldown[i] = Math.max(0, p.deflectCooldown[i] - dt);
    }
    if (p.reactTimer[i] > 0) {
      p.reactTimer[i] = Math.max(0, p.reactTimer[i] - dt);
      if (p.reactTimer[i] === 0) {
        p.reactDuration[i] = 0;
        p.reactType[i] = ACTION_CLIPS.NONE;
      }
    }
    p.shieldSide[i] = 0;
  }

  const bx = b.pos[0];
  const by = b.pos[1];
  const bz = b.pos[2];
  const bvx = b.vel[0];
  const bvy = b.vel[1];
  const bvz = b.vel[2];
  const prevBx = b.prevPos[0];
  const prevBy = b.prevPos[1];
  const prevBz = b.prevPos[2];

  const curPoss = b.possessor;
  const cosCone = Math.cos(radBc.facingCone);
  const earlyOutRad = bc.trapRadius + 3.0;
  const earlyOutSq = earlyOutRad * earlyOutRad;
  const combinedCapRad = pCfg.capsuleRadius + bCfg.radius;

  // Evaluate current possessor's dribble-possession test
  let curPossValid = false;
  let curPossHorizDist = Infinity;
  /** @type {number} */
  let curPossReason = RELEASE_REASONS.TOO_FAR;
  let curPossREff = bc.controlRadius;
  let curPossInCone = false;

  if (curPoss >= 0 && curPoss < count && p.gkState[curPoss] === GK_STATES.HOLD) {
    curPossValid = true;
  } else if (curPoss >= 0 && curPoss < count) {
    const c3 = curPoss * 3;
    const cdx = bx - p.pos[c3];
    const cdz = bz - p.pos[c3 + 2];
    curPossHorizDist = Math.hypot(cdx, cdz);
    const vSprintMax = computeVSprintMax(p.speedStat[curPoss], pCfg);
    curPossREff =
      bc.controlRadius +
      bc.controlRadiusSprintExtra * clamp(p.speed[curPoss] / vSprintMax, 0, 1);

    const fx = Math.sin(p.rotY[curPoss]);
    const fz = Math.cos(p.rotY[curPoss]);
    curPossInCone =
      p.locoState[curPoss] === LOCO_STATES.TURN ||
      curPossHorizDist <= pCfg.capsuleRadius ||
      (cdx * fx + cdz * fz) / curPossHorizDist >= cosCone;
    const relSpd = Math.hypot(bvx - p.vel[c3], bvy - p.vel[c3 + 1], bvz - p.vel[c3 + 2]);

    if (by >= bc.possessionHeightMax) {
      curPossReason = RELEASE_REASONS.TOO_HIGH;
    } else if (
      curPossHorizDist <= curPossREff &&
      relSpd < bc.maxPossessionRelSpeed &&
      curPossInCone &&
      p.possessionLockout[curPoss] === 0
    ) {
      curPossValid = true;
    } else if (
      curPossHorizDist <= curPossREff + bc.releaseRadiusExtra &&
      by < bc.possessionHeightMax &&
      relSpd < bc.maxPossessionRelSpeed &&
      curPossInCone &&
      p.possessionLockout[curPoss] === 0
    ) {
      // Inside hysteresis buffer: valid enough to not drop immediately
      curPossValid = true;
    }
  }

  // Scan nearby players for claiming / trapping / deflection
  let bestClaimant = -1;
  let bestDist = Infinity;
  let bestControl = -1;

  let bestDeflectIdx = -1;
  let bestDeflectDist = Infinity;
  let bestDeflectNx = 0;
  let bestDeflectNy = 0;
  let bestDeflectNz = 0;

  const isDeadBall = state.match?.enabled === 1 && state.match.deadBall === 1;
  const takerIdx = isDeadBall ? state.match.takerIndex : -1;

  for (let i = 0; i < count; i++) {
    if (i === curPoss) continue;
    if (p.active[i] === 0) continue;
    if (isDeadBall && i !== takerIdx) continue;
    const gks = p.gkState[i];
    if (gks === GK_STATES.REACT || gks === GK_STATES.DIVE || gks === GK_STATES.RECOVER) continue;
    const ts = p.tackleState[i];
    if (
      ts === TACKLE_STATES.SLIDE ||
      ts === TACKLE_STATES.GETUP ||
      ts === TACKLE_STATES.FALL ||
      p.gkState[i] === GK_STATES.DIVE ||
      p.gkState[i] === GK_STATES.RECOVER
    ) {
      continue;
    }
    const i3 = i * 3;
    const px = p.pos[i3];
    const pz = p.pos[i3 + 2];
    const dx = bx - px;
    const dz = bz - pz;
    const distSq = dx * dx + dz * dz;
    if (distSq > earlyOutSq) continue;

    const horizDist = Math.sqrt(distSq);
    const sweptHit = sweptBallVsCapsule(
      prevBx,
      prevBy,
      prevBz,
      bx,
      by,
      bz,
      px,
      pz,
      pCfg.capsuleHeight,
      combinedCapRad,
      _sweptOut
    );

    const effDist = sweptHit ? Math.min(horizDist, Math.hypot(_sweptOut.cx - px, _sweptOut.cz - pz)) : horizDist;
    const effY = sweptHit ? Math.min(by, _sweptOut.cy) : by;
    if (effY > bc.trapHeightMax) {
      // Above trapHeightMax: passes over in Phase 5 (headers are Phase 6)
      continue;
    }

    const fx = Math.sin(p.rotY[i]);
    const fz = Math.cos(p.rotY[i]);
    // For swept hits, check incoming side (prevPos) so a ball hitting the player's back cannot trap after crossing center
    const coneDx = sweptHit ? prevBx - px : dx;
    const coneDz = sweptHit ? prevBz - pz : dz;
    const coneLen = Math.hypot(coneDx, coneDz);
    const inCone = coneLen <= 1e-6 || (coneDx * fx + coneDz * fz) / coneLen >= cosCone;
    const relSpd = Math.hypot(bvx - p.vel[i3], bvy - p.vel[i3 + 1], bvz - p.vel[i3 + 2]);

    const canTrap =
      p.possessionLockout[i] === 0 &&
      p.actionLock[i] === 0 &&
      !(b.lastTouchPlayer === i && by > bc.possessionHeightMax && p.touchTimer[i] < 0.75) &&
      effDist <= bc.trapRadius &&
      inCone &&
      relSpd <= bc.maxTrapRelSpeed;

    if (canTrap) {
      const beatsPossessor =
        curPoss === -1 || !curPossValid || effDist + bc.switchMargin < curPossHorizDist;
      if (beatsPossessor) {
        const ctrl = p.controlStat[i];
        if (
          effDist < bestDist - 1e-9 ||
          (Math.abs(effDist - bestDist) <= 1e-9 &&
            (ctrl > bestControl + 1e-9 || (Math.abs(ctrl - bestControl) <= 1e-9 && i < bestClaimant)))
        ) {
          bestClaimant = i;
          bestDist = effDist;
          bestControl = ctrl;
        }
      }
    } else if (sweptHit && p.deflectCooldown[i] === 0) {
      if (_sweptOut.dist < bestDeflectDist) {
        bestDeflectDist = _sweptOut.dist;
        bestDeflectIdx = i;
        bestDeflectNx = _sweptOut.nx;
        bestDeflectNy = _sweptOut.ny;
        bestDeflectNz = _sweptOut.nz;
      }
    }
  }

  // Handle claim / trap
  if (bestClaimant >= 0) {
    const c3 = bestClaimant * 3;
    const cTeam = p.team[bestClaimant];
    const px = p.pos[c3];
    const pz = p.pos[c3 + 2];
    const pvx = p.vel[c3];
    const pvy = p.vel[c3 + 1];
    const pvz = p.vel[c3 + 2];
    const rvx = bvx - pvx;
    const rvz = bvz - pvz;
    const relSpd = Math.hypot(rvx, bvy - pvy, rvz);

    // Check pressure: nearest opponent within pressureRadius
    let hasPressure = false;
    const pressSq = bc.pressureRadius * bc.pressureRadius;
    for (let k = 0; k < count; k++) {
      if (p.team[k] === cTeam) continue;
      const k3 = k * 3;
      const ox = p.pos[k3] - px;
      const oz = p.pos[k3 + 2] - pz;
      if (ox * ox + oz * oz <= pressSq) {
        hasPressure = true;
        break;
      }
    }

    const q = computeTrapQuality(p.controlStat[bestClaimant], relSpd, hasPressure, bc);
    /** @type {number} */
    let trapType = TRAP_TYPES.GROUND;

    b.lastTouchTeam = cTeam;
    b.lastTouchPlayer = bestClaimant;
    b.lastTouchTick = state.meta.tick;
    p.touchTimer[bestClaimant] = 0;
    b.sleeping = 0;

    if (q < bc.poorTrapQ) {
      trapType = TRAP_TYPES.POOR;
      const horizRel = Math.hypot(rvx, rvz);
      const maxOutSpd = Math.sqrt(2 * bCfg.rollLinearDecel * bc.poorTrapMaxKick);
      const outSpd = Math.min(horizRel * 0.6, maxOutSpd);
      const baseDir = horizRel > 1e-6 ? Math.atan2(rvx, rvz) : p.rotY[bestClaimant];
      const angJitter = (nextFloat(state.rng) * 2 - 1) * radBc.poorTrapAngle;
      const outAng = baseDir + angJitter;
      b.vel[0] = pvx + Math.sin(outAng) * outSpd;
      b.vel[1] = bvy < 0 ? 0 : bvy;
      b.vel[2] = pvz + Math.cos(outAng) * outSpd;
      p.possessionLockout[bestClaimant] = bc.poorTrapLockout;
    } else {
      const fx = Math.sin(p.rotY[bestClaimant]);
      const fz = Math.cos(p.rotY[bestClaimant]);

      if (by <= bc.trapGroundMax) {
        trapType = TRAP_TYPES.GROUND;
        const keep = 1 - bc.trapEffectiveness * q;
        let newRelX = rvx * keep;
        let newRelZ = rvz * keep;

        const slot = p.controlledBy[bestClaimant];
        if (slot >= 0 && slot < 4) {
          const ix = inp.moveX[slot];
          const iz = inp.moveY[slot];
          const im = Math.hypot(ix, iz);
          if (im >= pCfg.inputDeadzone) {
            newRelX += (ix / im) * bc.touchOnSpeed * q;
            newRelZ += (iz / im) * bc.touchOnSpeed * q;
          }
        }

        b.vel[0] = pvx + newRelX;
        b.vel[2] = pvz + newRelZ;
        if (b.vel[1] < 0) b.vel[1] = 0;
        const spinKeep = 1 - q;
        b.angVel[0] *= spinKeep;
        b.angVel[1] *= spinKeep;
        b.angVel[2] *= spinKeep;
      } else if (by <= bc.trapThighMax) {
        trapType = TRAP_TYPES.THIGH;
        const fwdSpd = computeThighTrapForwardSpeed(
          bc.thighDropDistance,
          bc.thighHopVy,
          bCfg.gravity
        );
        const keep = 1 - q;
        b.vel[0] = pvx + rvx * keep + fx * fwdSpd;
        b.vel[1] = bc.thighHopVy;
        b.vel[2] = pvz + rvz * keep + fz * fwdSpd;
        b.contact = 0;
      } else {
        trapType = TRAP_TYPES.CHEST;
        computeChestTrapPop(bc.chestPopHeight, bc.chestForward, bCfg.gravity, _chestOut);
        b.vel[0] = pvx + fx * _chestOut.forwardSpeed;
        b.vel[1] = _chestOut.vy;
        b.vel[2] = pvz + fz * _chestOut.forwardSpeed;
        b.contact = 0;
        p.actionLock[bestClaimant] = bc.chestActionLock;
      }

      const postRelSpd = Math.hypot(b.vel[0] - pvx, b.vel[1] - pvy, b.vel[2] - pvz);
      if (postRelSpd < bc.maxPossessionRelSpeed) {
        const prev = b.possessor;
        if (prev !== bestClaimant) {
          b.possessor = bestClaimant;
          b.possessionTime = 0;
          b.releaseTimer = 0;
          p.touchStepCounter[bestClaimant] = 0;
          emit(
            state,
            EVENT_TYPES.POSSESSION_CHANGED,
            prev >= 0 ? RELEASE_REASONS.LOST_TO_OTHER : RELEASE_REASONS.MANUAL,
            0,
            0,
            0,
            bestClaimant,
            prev
          );
        }
      }
    }

    const postBallSpd = Math.hypot(b.vel[0], b.vel[2]);
    const reactSec = tuning.anim?.actions?.reactSeconds ?? 0.45;
    p.reactDuration[bestClaimant] = reactSec;
    p.reactTimer[bestClaimant] = reactSec;
    p.reactType[bestClaimant] =
      trapType === TRAP_TYPES.THIGH
        ? ACTION_CLIPS.TRAP_THIGH
        : trapType === TRAP_TYPES.CHEST
          ? ACTION_CLIPS.TRAP_CHEST
          : ACTION_CLIPS.TRAP_GROUND;
    emit(state, EVENT_TYPES.TRAP, q, relSpd, by, 0, bestClaimant, trapType);
    emit(
      state,
      EVENT_TYPES.BALL_TOUCH,
      postBallSpd,
      TOUCH_TYPES.TRAP,
      q,
      0,
      bestClaimant,
      -1
    );
    return;
  }

  // Handle release if current possessor failed check
  if (curPoss >= 0) {
    if (!curPossValid) {
      b.releaseTimer += dt;
      if (b.releaseTimer >= bc.releaseSeconds) {
        b.possessor = -1;
        b.possessionTime = 0;
        b.releaseTimer = 0;
        emit(
          state,
          EVENT_TYPES.POSSESSION_CHANGED,
          curPossReason,
          0,
          0,
          0,
          -1,
          curPoss
        );
      }
    } else {
      b.releaseTimer = 0;
      b.possessionTime += dt;
    }
  }

  // Handle deflection if free ball hit a non-trapping capsule
  if (bestDeflectIdx >= 0) {
    const d3 = bestDeflectIdx * 3;
    const pvx = p.vel[d3];
    const pvy = p.vel[d3 + 1];
    const pvz = p.vel[d3 + 2];
    const rvx = bvx - pvx;
    const rvy = bvy - pvy;
    const rvz = bvz - pvz;
    const vn = rvx * bestDeflectNx + rvy * bestDeflectNy + rvz * bestDeflectNz;
    const e = bc.deflectRestitution;
    const carry = bc.deflectCarry;
    if (vn < 0) {
      b.vel[0] = bvx - (1 + e) * vn * bestDeflectNx + carry * pvx;
      b.vel[1] = bvy - (1 + e) * vn * bestDeflectNy + carry * pvy;
      b.vel[2] = bvz - (1 + e) * vn * bestDeflectNz + carry * pvz;
    } else {
      b.vel[0] = bvx + carry * pvx;
      b.vel[1] = bvy + carry * pvy;
      b.vel[2] = bvz + carry * pvz;
    }
    if (b.vel[1] > 0) b.contact = 0;
    p.deflectCooldown[bestDeflectIdx] = bc.deflectCooldown;
    b.lastTouchTeam = p.team[bestDeflectIdx];
    b.lastTouchPlayer = bestDeflectIdx;
    b.lastTouchTick = state.meta.tick;
    b.sleeping = 0;
    emit(
      state,
      EVENT_TYPES.BALL_TOUCH,
      Math.hypot(b.vel[0], b.vel[2]),
      TOUCH_TYPES.DEFLECT,
      0,
      0,
      bestDeflectIdx,
      -1
    );
  }

  // Active possessor ball control (Knock-on, Hold, or Stride-synced Dribble / Guidance)
  const poss = b.possessor;
  if (poss < 0) return;

  const i3 = poss * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const pvx = p.vel[i3];
  const pvz = p.vel[i3 + 2];
  const spd = p.speed[poss];
  const vSprintMax = computeVSprintMax(p.speedStat[poss], pCfg);
  const slot = p.controlledBy[poss];

  // 1) Knock-on burst (spec 9.1.8)
  if (
    slot >= 0 &&
    slot < 4 &&
    (inp.pressed[slot] & 64) !== 0 &&
    p.knockOnCooldown[poss] === 0 &&
    spd >= pCfg.jogSpeed * 0.98
  ) {
    const hx = Math.sin(p.heading[poss]);
    const hz = Math.cos(p.heading[poss]);
    b.vel[0] = pvx + bc.knockOnDeltaV * hx;
    b.vel[2] = pvz + bc.knockOnDeltaV * hz;
    if (by < bc.touchLiftMaxY) {
      b.vel[1] = Math.max(b.vel[1], bc.touchLiftVy);
      if (b.vel[1] > 0) b.contact = 0;
    }
    rollingSpinFor(b.vel[0], b.vel[2], bCfg.radius, _spinOut);
    b.angVel[0] = _spinOut.x;
    b.angVel[1] = _spinOut.y;
    b.angVel[2] = _spinOut.z;

    p.knockOnTimer[poss] = bc.knockOnBoostSeconds;
    p.knockOnCooldown[poss] = bc.knockOnCooldown;
    p.touchTimer[poss] = 0;
    b.lastTouchTeam = p.team[poss];
    b.lastTouchPlayer = poss;
    b.lastTouchTick = state.meta.tick;
    b.sleeping = 0;

    emit(
      state,
      EVENT_TYPES.BALL_TOUCH,
      Math.hypot(b.vel[0], b.vel[2]),
      TOUCH_TYPES.KNOCKON,
      0,
      0,
      poss,
      -1
    );
    return;
  }

  // 2) Hold mode (stationary, very slow, or jockeying; allow TURN touches down to 0.15 m/s)
  const inTurn = p.locoState[poss] === LOCO_STATES.TURN;
  if ((spd < bc.holdSpeedMax && (!inTurn || spd < 0.15)) || p.locoState[poss] === LOCO_STATES.JOCKEY) {
    const fx = Math.sin(p.rotY[poss]);
    const fz = Math.cos(p.rotY[poss]);
    const latOffset = inTurn ? 0.22 : 0;
    const targetX = px + fx * bc.holdDistance + fz * latOffset;
    const targetZ = pz + fz * bc.holdDistance - fx * latOffset;
    const omega = bc.holdSpringOmega;
    let ax = omega * omega * (targetX - bx) - 2 * omega * (bvx - pvx);
    let az = omega * omega * (targetZ - bz) - 2 * omega * (bvz - pvz);
    const aMag = Math.hypot(ax, az);
    if (aMag > bc.holdMaxAccel && aMag > 1e-9) {
      const s = bc.holdMaxAccel / aMag;
      ax *= s;
      az *= s;
    }
    b.vel[0] += ax * dt;
    b.vel[2] += az * dt;
    b.sleeping = 0;
    return;
  }

  // Suppress dribble touches and guidance during pass windup / follow-through
  if (p.actionState[poss] === ACTION_STATES.WINDUP || p.actionState[poss] === ACTION_STATES.FOLLOW) {
    return;
  }

  // 3) Dribble mode: stride-synced touches + shielding + close-control guidance
  const relPhase = (((p.stridePhase[poss] - bc.touchPhaseOffset) % 1) + 1) % 1;
  const phaseIdx = Math.floor(relPhase * 2);
  let crossed = false;
  if (phaseIdx !== p.prevTouchPhaseIndex[poss]) {
    p.prevTouchPhaseIndex[poss] = phaseIdx;
    p.touchStepCounter[poss]++;
    crossed = true;
  }

  // N = 2 at sprint (>= sprintTouchSpeedFraction * vSprintMax with 3% hysteresis)
  const sprintThresh = bc.sprintTouchSpeedFraction * vSprintMax;
  const nSteps =
    spd >= sprintThresh * 1.03
      ? 2
      : spd < sprintThresh * 0.97
        ? 1
        : p.locoState[poss] === LOCO_STATES.SPRINT
          ? 2
          : 1;

  // Touch direction: input dir if active, else velocity heading
  let dirX = Math.sin(p.heading[poss]);
  let dirZ = Math.cos(p.heading[poss]);
  let hasTouchInput = false;
  if (slot >= 0 && slot < 4) {
    const ix = inp.moveX[slot];
    const iz = inp.moveY[slot];
    const im = Math.hypot(ix, iz);
    if (im >= pCfg.inputDeadzone) {
      dirX = ix / im;
      dirZ = iz / im;
      hasTouchInput = true;
    }
  }

  let D = evaluateTouchDistance(spd, bc.touchDistanceAnchors);
  let shieldOffsetX = 0;
  let shieldOffsetZ = 0;

  // Shielding (section 8)
  const possTeam = p.team[poss];
  const shieldRadSq = bc.shieldRadius * bc.shieldRadius;
  const aheadRadSq = bc.shieldAheadRadius * bc.shieldAheadRadius;
  const cosAhead = Math.cos((60 * Math.PI) / 180);
  let nearestOppSq = Infinity;
  let nearestOppDx = 0;
  let nearestOppDz = 0;
  let oppAhead = false;

  for (let k = 0; k < count; k++) {
    if (p.team[k] === possTeam) continue;
    const k3 = k * 3;
    const odx = p.pos[k3] - px;
    const odz = p.pos[k3 + 2] - pz;
    const d2 = odx * odx + odz * odz;
    if (d2 <= shieldRadSq && d2 < nearestOppSq) {
      nearestOppSq = d2;
      nearestOppDx = odx;
      nearestOppDz = odz;
    }
    if (d2 <= aheadRadSq && d2 > 1e-6) {
      const cosAng = (dirX * odx + dirZ * odz) / Math.sqrt(d2);
      if (cosAng >= cosAhead) {
        oppAhead = true;
      }
    }
  }

  if (nearestOppSq < Infinity) {
    // Perpendicular to dir: (-dirZ, dirX); cross = dirX * odz - dirZ * odx
    const cross = dirX * nearestOppDz - dirZ * nearestOppDx;
    const side = cross >= 0 ? -1 : 1;
    p.shieldSide[poss] = side;
    shieldOffsetX = -dirZ * side * bc.shieldLateral;
    shieldOffsetZ = dirX * side * bc.shieldLateral;
  }
  if (oppAhead) {
    D *= 1 - bc.shieldCarryShrink;
  }

  const rEff =
    bc.controlRadius + bc.controlRadiusSprintExtra * clamp(spd / vSprintMax, 0, 1);
  const bdX0 = bx - px;
  const bdZ0 = bz - pz;
  const bdLen0 = Math.hypot(bdX0, bdZ0);
  const bearingAngle0 =
    bdLen0 > 1e-4 ? Math.acos(clamp((dirX * bdX0 + dirZ * bdZ0) / bdLen0, -1, 1)) : 0;
  const turnCutTrigger =
    hasTouchInput &&
    bearingAngle0 > radBc.turnTouchAngle &&
    p.touchTimer[poss] >= (p.locoState[poss] === LOCO_STATES.TURN ? 0.02 : 0.12) &&
    curPossHorizDist <= rEff + bc.releaseRadiusExtra;
  // Fire initial push-off touch when exiting HOLD or picking up a ground ball on the move
  const firstPush =
    p.touchStepCounter[poss] === 0 &&
    spd >= bc.holdSpeedMax &&
    curPossValid &&
    by <= bc.trapGroundMax;
  const canFireTouch =
    (firstPush ||
      ((turnCutTrigger || (crossed && p.touchStepCounter[poss] % nSteps === 0)) &&
        b.possessionTime > 0.1)) &&
    curPossHorizDist <= rEff + bc.releaseRadiusExtra &&
    (curPossInCone || turnCutTrigger);

  if (canFireTouch) {
    const bdX = bx - px;
    const bdZ = bz - pz;
    const bdLen = Math.hypot(bdX, bdZ);
    let bearingAngle = 0;
    if (bdLen > 1e-4) {
      bearingAngle = Math.acos(clamp((dirX * bdX + dirZ * bdZ) / bdLen, -1, 1));
    }
    const headX = Math.sin(p.heading[poss]);
    const headZ = Math.cos(p.heading[poss]);
    const turnAngle = Math.acos(clamp(dirX * headX + dirZ * headZ, -1, 1));
    const isTurn =
      p.locoState[poss] === LOCO_STATES.TURN ||
      turnAngle > radBc.turnTouchAngle ||
      (bdLen > 0.35 && bearingAngle > radBc.turnTouchAngle);

    let T = computeTouchInterval(spd, nSteps, tuning);
    const turnBias =
      p.locoState[poss] === LOCO_STATES.TURN && turnAngle > (150 * Math.PI) / 180 && spd < 2.5
        ? 0.65
        : 0.5;
    let predVx =
      p.locoState[poss] === LOCO_STATES.TURN
        ? pvx * (1 - turnBias) + dirX * p.turnTargetSpeed[poss] * turnBias
        : pvx;
    let predVz =
      p.locoState[poss] === LOCO_STATES.TURN
        ? pvz * (1 - turnBias) + dirZ * p.turnTargetSpeed[poss] * turnBias
        : pvz;
    if (firstPush) {
      T = Math.min(T, 0.28);
      const boostSpd = Math.min(vSprintMax, spd + 0.85 * pCfg.accel0 * T);
      predVx = dirX * boostSpd;
      predVz = dirZ * boostSpd;
    } else if (
      hasTouchInput &&
      p.locoState[poss] !== LOCO_STATES.TURN &&
      p.accelLong[poss] > 1.0 &&
      spd < vSprintMax * 0.92
    ) {
      const antSpd = Math.min(vSprintMax, spd + 0.35 * pCfg.accel0 * T);
      predVx = dirX * antSpd;
      predVz = dirZ * antSpd;
    }

    solveTouch(
      {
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
        speed: spd,
        sprintMax: vSprintMax,
        jogSpeed: pCfg.jogSpeed,
        controlStat: p.controlStat[poss],
        D,
        shieldOffsetX,
        shieldOffsetZ,
        T,
        isTurn,
        turnAngle,
        ballTuning: bCfg,
        bc,
      },
      _touchOut
    );

    let outVx = _touchOut.vx;
    let outVz = _touchOut.vz;

    // Seeded directional and speed noise
    const sigma =
      (1 - p.controlStat[poss]) * radBc.noiseDirBase +
      (nSteps === 2 ? radBc.noiseDirSprintExtra : 0) +
      (turnAngle > Math.PI * 0.5 ? radBc.noiseDirTurnExtra : 0);
    if (sigma > 0 || bc.noiseDistFrac > 0) {
      const dAng = sigma > 0 ? sampleGaussian(state.rng) * sigma : 0;
      const spdScale =
        bc.noiseDistFrac > 0
          ? 1 + (nextFloat(state.rng) * 2 - 1) * bc.noiseDistFrac
          : 1;
      const cA = Math.cos(dAng);
      const sA = Math.sin(dAng);
      const rx = outVx * cA - outVz * sA;
      const rz = outVx * sA + outVz * cA;
      outVx = rx * spdScale;
      outVz = rz * spdScale;
    }

    b.vel[0] = outVx;
    b.vel[2] = outVz;

    if (by < bc.touchLiftMaxY) {
      b.vel[1] = Math.max(b.vel[1], bc.touchLiftVy);
      if (b.vel[1] > 0) b.contact = 0;
    }
    rollingSpinFor(b.vel[0], b.vel[2], bCfg.radius, _spinOut);
    b.angVel[0] = _spinOut.x;
    b.angVel[1] = _spinOut.y;
    b.angVel[2] = _spinOut.z;

    b.lastTouchTeam = possTeam;
    b.lastTouchPlayer = poss;
    b.lastTouchTick = state.meta.tick;
    b.sleeping = 0;
    p.touchTimer[poss] = 0;
    if (firstPush) p.touchStepCounter[poss] = 1;

    emit(
      state,
      EVENT_TYPES.BALL_TOUCH,
      Math.hypot(b.vel[0], b.vel[2]),
      isTurn ? TOUCH_TYPES.TURN : TOUCH_TYPES.DRIBBLE,
      D,
      0,
      poss,
      -1
    );
  } else if (
    curPossHorizDist >
      bc.guidanceMinSeparation * (p.locoState[poss] === LOCO_STATES.TURN ? 0.85 : 1.0) &&
    spd < 0.95 * vSprintMax &&
    bc.guidancePull > 0
  ) {
    // Close-control guidance (section 7g)
    const carryX = px + dirX * D + shieldOffsetX;
    const carryZ = pz + dirZ * D + shieldOffsetZ;
    const gx = carryX - bx;
    const gz = carryZ - bz;
    const gLen = Math.hypot(gx, gz);
    if (gLen > 1e-6) {
      b.vel[0] += (gx / gLen) * bc.guidancePull * dt;
      b.vel[2] += (gz / gLen) * bc.guidancePull * dt;
      b.sleeping = 0;
    }
  }
}
