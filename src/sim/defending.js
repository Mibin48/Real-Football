// @ts-check
import {
  ACTION_STATES,
  ACTION_CLIPS,
  LOCO_STATES,
  ROLES,
  TACKLE_STATES,
  TACKLE_OUTCOMES,
  GK_STATES,
  PHASES,
} from './state.js';
import { emit, EVENT_TYPES, RELEASE_REASONS } from './events.js';
import { nextFloat } from './rng.js';
import { rollingSpinFor } from './dribbleMath.js';
import {
  clamp,
  lerp,
  wrapAngle,
  computeTackleSuccessProb,
  isInTackleCone,
  speedForDistance,
  circleVsSegment2D,
  carrierApproachAngleDeg,
  computeFoulSeverity,
} from './defendMath.js';
import { computeVSprintMax } from './locomotion.js';

const TACKLE_BIT = 8;
const SLIDE_BIT = 16;
const POKE_BIT = 4096;
const _spinOut = { x: 0, y: 0, z: 0 };

/**
 * Rotate `current` toward `target` by at most `maxStep` radians.
 * @param {number} current
 * @param {number} target
 * @param {number} maxStep
 * @returns {number}
 */
function rotateToward(current, target, maxStep) {
  const diff = wrapAngle(target - current);
  if (Math.abs(diff) <= maxStep) return wrapAngle(target);
  return wrapAngle(current + Math.sign(diff) * maxStep);
}

/**
 * AI-facing and human-facing entry point to start a standing tackle or poke.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {number} targetOrNone
 * @param {boolean} poke
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {boolean}
 */
export function requestTackle(state, i, targetOrNone, poke, tuning) {
  const df = tuning.defending;
  if (!df.enabled) return false;
  const p = state.players;
  if (i < 0 || i >= p.count) return false;
  if (p.tackleState[i] !== TACKLE_STATES.NONE) return false;
  if (p.actionState[i] !== ACTION_STATES.NONE) return false;
  if (p.jumpState[i] !== 0) return false;
  if (p.stretchTimer[i] > 0) return false;

  const isPoke = Boolean(poke);
  const reach = isPoke ? df.poke.reach : df.stand.reach;
  const halfWidth = df.stand.halfWidth;
  const cosCone = Math.cos(tuning.defendingRad.standCone);
  const px = p.pos[i * 3];
  const pz = p.pos[i * 3 + 2];
  const myTeam = p.team[i];

  let target = -1;
  if (targetOrNone >= 0 && targetOrNone < p.count && p.team[targetOrNone] !== myTeam) {
    target = targetOrNone;
  } else {
    const poss = state.ball.possessor;
    if (poss >= 0 && p.team[poss] !== myTeam) {
      const dx = p.pos[poss * 3] - px;
      const dz = p.pos[poss * 3 + 2] - pz;
      if (Math.hypot(dx, dz) <= reach * 1.6) {
        target = poss;
      }
    }
    if (target < 0) {
      let bestDist = Infinity;
      for (let j = 0; j < p.count; j++) {
        if (p.team[j] === myTeam) continue;
        const tx = p.pos[j * 3];
        const tz = p.pos[j * 3 + 2];
        if (isInTackleCone(px, pz, p.rotY[i], tx, tz, reach, halfWidth, cosCone)) {
          const d = Math.hypot(tx - px, tz - pz);
          if (d < bestDist) {
            bestDist = d;
            target = j;
          }
        }
      }
    }
  }

  p.tackleState[i] = TACKLE_STATES.WINDUP;
  p.tackleTimer[i] = isPoke ? df.poke.windup : df.stand.windup;
  p.tackleType[i] = isPoke ? 1 : 0;
  p.tackleTarget[i] = target;
  p.actionClipKind[i] = ACTION_CLIPS.TACKLE_STAND;
  p.kickFoot[i] = 1;
  emit(state, EVENT_TYPES.TACKLE_STARTED, p.tackleType[i], 0, 0, 0, i, target);
  return true;
}

/**
 * AI-facing and human-facing entry point to start a slide tackle.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {number} dirX
 * @param {number} dirZ
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {boolean}
 */
export function requestSlide(state, i, dirX, dirZ, tuning) {
  const df = tuning.defending;
  if (!df.enabled) return false;
  const sl = df.slide;
  const p = state.players;
  if (i < 0 || i >= p.count) return false;
  if (p.tackleState[i] !== TACKLE_STATES.NONE) return false;
  if (p.slideCooldown[i] > 0) return false;
  if (p.actionState[i] !== ACTION_STATES.NONE) return false;
  if (p.jumpState[i] !== 0) return false;
  if (state.ball.possessor === i) return false;
  if (p.speed[i] < sl.minSpeed) return false;

  const spd0 = clamp(Math.max(sl.initialSpeed, p.speed[i]), sl.initialSpeed, sl.maxInitialSpeed);
  let theta = p.heading[i];
  const mag = Math.hypot(dirX, dirZ);
  if (mag >= tuning.player.inputDeadzone) {
    const reqTheta = Math.atan2(dirX, dirZ);
    const diff = wrapAngle(reqTheta - theta);
    const maxDiff = Math.PI * 0.5;
    theta = wrapAngle(theta + clamp(diff, -maxDiff, maxDiff));
  }

  p.tackleState[i] = TACKLE_STATES.SLIDE;
  p.slideSpeed[i] = spd0;
  p.slideDirX[i] = Math.sin(theta);
  p.slideDirZ[i] = Math.cos(theta);
  p.slideTime[i] = 0;
  p.slideFirstContact[i] = 0;
  p.slideCooldown[i] = sl.cooldown;
  p.rotY[i] = theta;
  p.heading[i] = theta;
  p.speed[i] = spd0;
  emit(state, EVENT_TYPES.SLIDE_STARTED, spd0, 0, 0, 0, i, -1);
  return true;
}

/**
 * Apply foul discipline, cards, and victim fall/stumble.
 * @param {import('./state.js').MatchState} state
 * @param {number} fouler
 * @param {number} victim
 * @param {number} relSpeed
 * @param {boolean} playerFirst
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
function applySlideFoul(state, fouler, victim, relSpeed, playerFirst, tuning) {
  const p = state.players;
  const sl = tuning.defending.slide;
  const fx = p.pos[fouler * 3];
  const fz = p.pos[fouler * 3 + 2];
  const vx = p.pos[victim * 3];
  const vz = p.pos[victim * 3 + 2];
  const angleDeg = carrierApproachAngleDeg(p.rotY[victim], vx, vz, fx, fz);
  const sev = computeFoulSeverity(relSpeed, angleDeg, playerFirst, sl);

  const disc = state.discipline;
  if (p.team[fouler] === 0) disc.foulsA++;
  else disc.foulsB++;
  disc.lastFoulTick = state.meta.tick;
  disc.lastFoulSeverity = sev;

  let cardFlag = 0;
  if (sev > sl.red) {
    cardFlag = 2;
    disc.red[fouler] = 1;
    emit(state, EVENT_TYPES.CARD, 2, 0, 0, 0, fouler, 0);
  } else if (sev > sl.yellow) {
    if (disc.yellow[fouler] > 0) {
      cardFlag = 2;
      disc.red[fouler] = 1;
      emit(state, EVENT_TYPES.CARD, 2, 0, 0, 0, fouler, 1);
    } else {
      cardFlag = 1;
      disc.yellow[fouler] = 1;
      emit(state, EVENT_TYPES.CARD, 1, 0, 0, 0, fouler, 0);
    }
  }

  emit(state, EVENT_TYPES.FOUL_CALLED, sev, cardFlag, fx, fz, fouler, victim);
  if (state.match?.enabled === 1 && state.match.deadBall === 0) {
    const pf = state.match.pendingFoul;
    if (pf.has === 0 || sev > pf.severity) {
      pf.has = 1;
      pf.fouler = fouler;
      pf.victim = victim;
      pf.severity = sev;
      pf.x = fx;
      pf.z = fz;
      pf.tick = state.meta.tick;
      pf.card = cardFlag;
    }
  }

  if (state.ball.possessor === victim) {
    state.ball.possessor = -1;
    state.ball.possessionTime = 0;
    p.possessionLockout[victim] = 0.3;
    emit(state, EVENT_TYPES.POSSESSION_CHANGED, RELEASE_REASONS.LOST_TO_OTHER, 0, 0, 0, victim, -1);
  }

  if (sev > sl.yellow) {
    p.tackleState[victim] = TACKLE_STATES.FALL;
    p.fallTimer[victim] = lerp(sl.fallMin, sl.fallMax, sev);
    p.actionState[victim] = ACTION_STATES.NONE;
    p.actionClipKind[victim] = ACTION_CLIPS.NONE;
  } else {
    p.speed[victim] *= 0.2;
    p.vel[victim * 3] *= 0.2;
    p.vel[victim * 3 + 2] *= 0.2;
    p.actionLock[victim] = Math.max(p.actionLock[victim], 0.3);
  }
}

/**
 * Knock the ball cleanly from a slide tackle.
 * @param {import('./state.js').MatchState} state
 * @param {number} slider
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
function applyCleanSlideKnock(state, slider, tuning) {
  const p = state.players;
  const b = state.ball;
  const sl = tuning.defending.slide;
  const radSl = tuning.defendingRad.slideKnockAngle;
  const oldPoss = b.possessor;
  if (oldPoss >= 0) {
    b.possessor = -1;
    b.possessionTime = 0;
    p.possessionLockout[oldPoss] = 0.3;
    emit(state, EVENT_TYPES.POSSESSION_CHANGED, RELEASE_REASONS.LOST_TO_OTHER, 0, 0, 0, oldPoss, -1);
  }

  const baseTheta = Math.atan2(p.slideDirX[slider], p.slideDirZ[slider]);
  const angOff = (nextFloat(state.rng) * 2 - 1) * radSl;
  const dist = lerp(sl.knockDistMin, sl.knockDistMax, nextFloat(state.rng));
  const spd = speedForDistance(dist, tuning);
  const kTheta = baseTheta + angOff;
  b.vel[0] = Math.sin(kTheta) * spd;
  b.vel[1] = 0;
  b.vel[2] = Math.cos(kTheta) * spd;
  rollingSpinFor(b.vel[0], b.vel[2], tuning.ball.radius, _spinOut);
  b.angVel[0] = _spinOut.x;
  b.angVel[1] = _spinOut.y;
  b.angVel[2] = _spinOut.z;
  b.sleeping = 0;
  b.contact = 1;
  b.lastTouchTeam = p.team[slider];
  b.lastTouchPlayer = slider;
  b.lastTouchTick = state.meta.tick;
}

/**
 * Step standing tackles, pokes, slides, fouls, and stretch intercepts.
 * Zero per-tick allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} _geometry
 */
export function stepDefending(state, dt, tuning, _geometry) {
  if (
    state.match?.enabled === 1 &&
    (state.phase === PHASES.FULL_TIME ||
      state.phase === PHASES.HALF_TIME ||
      state.phase === PHASES.GOAL_SCORED ||
      state.phase === PHASES.OUT_OF_BOUNDS)
  ) {
    return;
  }
  const df = tuning.defending;
  const p = state.players;
  const b = state.ball;
  const inp = state.inputs;
  const count = p.count;

  // Decrement per-player timers every tick
  for (let i = 0; i < count; i++) {
    if (p.slideCooldown[i] > 0) p.slideCooldown[i] = Math.max(0, p.slideCooldown[i] - dt);
    if (p.blowByTimer[i] > 0) p.blowByTimer[i] = Math.max(0, p.blowByTimer[i] - dt);
    if (p.stretchCooldown[i] > 0) p.stretchCooldown[i] = Math.max(0, p.stretchCooldown[i] - dt);
    if (p.stretchTimer[i] > 0) {
      p.stretchTimer[i] = Math.max(0, p.stretchTimer[i] - dt);
      if (p.stretchTimer[i] === 0 && p.tackleState[i] === TACKLE_STATES.NONE && p.actionState[i] === ACTION_STATES.NONE) {
        p.actionClipKind[i] = ACTION_CLIPS.NONE;
      }
    }
  }

  if (!df.enabled) return;
  if (state.match?.enabled === 1 && state.match.deadBall === 1) return;

  // Process human tackle / poke / slide edge requests
  for (let i = 0; i < count; i++) {
    const slot = p.controlledBy[i];
    if (slot < 0 || slot >= 4) continue;
    const pressed = inp.pressed[slot];
    if ((pressed & SLIDE_BIT) !== 0) {
      requestSlide(state, i, inp.dirX[slot], inp.dirZ[slot], tuning);
    } else if ((pressed & POKE_BIT) !== 0) {
      requestTackle(state, i, -1, true, tuning);
    } else if ((pressed & TACKLE_BIT) !== 0) {
      requestTackle(state, i, -1, false, tuning);
    }
  }

  const stand = df.stand;
  const poke = df.poke;
  const sl = df.slide;
  const cosCone = Math.cos(tuning.defendingRad.standCone);
  const bodyRate = tuning.playerRad.bodyRateSprint;
  const capRad = tuning.player.capsuleRadius;
  const ballRad = tuning.ball.radius;
  const slideHalfW = sl.width * 0.5;

  // Step active tackle/slide/getup/fall state machines
  for (let i = 0; i < count; i++) {
    const ts = p.tackleState[i];
    if (ts === TACKLE_STATES.NONE) continue;

    if (ts === TACKLE_STATES.WINDUP || ts === TACKLE_STATES.ACTIVE) {
      const tgt = p.tackleTarget[i];
      if (tgt >= 0 && tgt < count) {
        const dx = p.pos[tgt * 3] - p.pos[i * 3];
        const dz = p.pos[tgt * 3 + 2] - p.pos[i * 3 + 2];
        if (dx * dx + dz * dz > 1e-6) {
          p.rotY[i] = rotateToward(p.rotY[i], Math.atan2(dx, dz), bodyRate * dt);
        }
      }
    }

    if (ts === TACKLE_STATES.WINDUP) {
      p.tackleTimer[i] = Math.max(0, p.tackleTimer[i] - dt);
      if (p.tackleTimer[i] <= 0) {
        const isPoke = p.tackleType[i] === 1;
        p.tackleState[i] = TACKLE_STATES.ACTIVE;
        p.tackleTimer[i] = isPoke ? poke.active : stand.active;
      }
    } else if (ts === TACKLE_STATES.ACTIVE) {
      const isPoke = p.tackleType[i] === 1;
      const reach = isPoke ? poke.reach : stand.reach;
      const poss = b.possessor;
      if (p.tackleTarget[i] !== -2 && poss >= 0 && p.team[poss] !== p.team[i]) {
        const px = p.pos[i * 3];
        const pz = p.pos[i * 3 + 2];
        const cx = p.pos[poss * 3];
        const cz = p.pos[poss * 3 + 2];
        if (isInTackleCone(px, pz, p.rotY[i], cx, cz, reach, stand.halfWidth, cosCone)) {
          p.tackleTarget[i] = -2; // mark resolved once
          const dxDC = cx - px;
          const dzDC = cz - pz;
          const distDC = Math.hypot(dxDC, dzDC);
          const fx = Math.sin(p.rotY[i]);
          const fz = Math.cos(p.rotY[i]);
          const facingWithin60 = distDC <= 1e-6 || (dxDC * fx + dzDC * fz) / distDC >= 0.5;
          const carrierTurning =
            p.locoState[poss] === LOCO_STATES.TURN || Math.abs(p.headingRate[poss]) > 2.5;
          const carrierShielding = p.shieldSide[poss] !== 0;
          const carrierSprinting = p.speed[poss] > stand.carrierSprintSpeed;
          const cfx = Math.sin(p.rotY[poss]);
          const cfz = Math.cos(p.rotY[poss]);
          const cosCT = distDC <= 1e-6 ? 1 : ((-dxDC) * cfx + (-dzDC) * cfz) / distDC;
          const angleBonusFlag = cosCT < -0.3;

          const pWin = computeTackleSuccessProb(
            p.tackleStat[i],
            p.dribbleStat[poss],
            facingWithin60,
            carrierTurning,
            carrierShielding,
            carrierSprinting,
            angleBonusFlag,
            isPoke,
            stand,
            poke.pPenalty
          );

          const u = nextFloat(state.rng);
          if (u < pWin) {
            b.possessor = -1;
            b.possessionTime = 0;
            p.possessionLockout[poss] = 0.3;
            emit(state, EVENT_TYPES.POSSESSION_CHANGED, RELEASE_REASONS.LOST_TO_OTHER, 0, 0, 0, poss, -1);

            const uKeep = nextFloat(state.rng);
            const angOff = (nextFloat(state.rng) * 2 - 1) * (Math.PI / 6);
            const dist = lerp(stand.knockMin, stand.knockMax, nextFloat(state.rng));
            if (uKeep < stand.keepChance) {
              b.possessor = i;
              b.possessionTime = 0;
              b.lastTouchTeam = p.team[i];
              b.lastTouchPlayer = i;
              b.lastTouchTick = state.meta.tick;
              b.vel[0] = p.vel[i * 3];
              b.vel[1] = 0;
              b.vel[2] = p.vel[i * 3 + 2];
              b.sleeping = 0;
              b.contact = 1;
              emit(state, EVENT_TYPES.POSSESSION_CHANGED, 0, 0, 0, 0, i, poss);
              emit(state, EVENT_TYPES.TACKLE_RESULT, TACKLE_OUTCOMES.WON_KEEP, pWin, 0, 0, i, poss);
            } else {
              const spd = speedForDistance(dist, tuning);
              const kTheta = p.rotY[i] + angOff;
              b.vel[0] = Math.sin(kTheta) * spd;
              b.vel[1] = 0;
              b.vel[2] = Math.cos(kTheta) * spd;
              rollingSpinFor(b.vel[0], b.vel[2], ballRad, _spinOut);
              b.angVel[0] = _spinOut.x;
              b.angVel[1] = _spinOut.y;
              b.angVel[2] = _spinOut.z;
              b.sleeping = 0;
              b.contact = 1;
              b.lastTouchTeam = p.team[i];
              b.lastTouchPlayer = i;
              b.lastTouchTick = state.meta.tick;
              emit(state, EVENT_TYPES.TACKLE_RESULT, TACKLE_OUTCOMES.WON_LOOSE, pWin, 0, 0, i, poss);
            }
            p.tackleState[i] = TACKLE_STATES.RECOVER;
            p.tackleTimer[i] = isPoke ? poke.recovery : stand.recovery;
            p.actionClipKind[i] = ACTION_CLIPS.NONE;
            continue;
          } else {
            p.blowByTimer[poss] = stand.blowBySeconds;
            p.tackleState[i] = TACKLE_STATES.RECOVER;
            p.tackleTimer[i] = stand.failOut;
            p.actionClipKind[i] = ACTION_CLIPS.NONE;
            emit(state, EVENT_TYPES.TACKLE_RESULT, TACKLE_OUTCOMES.MISS, pWin, 0, 0, i, poss);
            continue;
          }
        }
      }

      p.tackleTimer[i] = Math.max(0, p.tackleTimer[i] - dt);
      if (p.tackleTimer[i] <= 0) {
        p.tackleState[i] = TACKLE_STATES.RECOVER;
        p.tackleTimer[i] = isPoke ? poke.recovery : stand.recovery;
        p.actionClipKind[i] = ACTION_CLIPS.NONE;
      }
    } else if (ts === TACKLE_STATES.RECOVER) {
      p.tackleTimer[i] = Math.max(0, p.tackleTimer[i] - dt);
      if (p.tackleTimer[i] <= 0) {
        p.tackleState[i] = TACKLE_STATES.NONE;
        p.tackleTarget[i] = -1;
        p.actionClipKind[i] = ACTION_CLIPS.NONE;
      }
    } else if (ts === TACKLE_STATES.SLIDE) {
      p.slideTime[i] += dt;
      if (
        p.slideFirstContact[i] === 0 &&
        p.slideTime[i] >= sl.activeAfter &&
        p.slideSpeed[i] >= sl.endSpeed
      ) {
        const px = p.pos[i * 3];
        const pz = p.pos[i * 3 + 2];
        const dx = p.slideDirX[i];
        const dz = p.slideDirZ[i];
        const tipX = px + dx * sl.length;
        const tipZ = pz + dz * sl.length;

        const ballHit =
          b.pos[1] <= 0.3 + ballRad &&
          circleVsSegment2D(b.pos[0], b.pos[2], ballRad + slideHalfW, px, pz, tipX, tipZ);

        let hitOpp = -1;
        for (let j = 0; j < count; j++) {
          if (p.team[j] === p.team[i]) continue;
          if (
            p.tackleState[j] === TACKLE_STATES.SLIDE ||
            p.tackleState[j] === TACKLE_STATES.GETUP ||
            p.tackleState[j] === TACKLE_STATES.FALL
          ) {
            continue;
          }
          if (circleVsSegment2D(p.pos[j * 3], p.pos[j * 3 + 2], capRad + slideHalfW, px, pz, tipX, tipZ)) {
            hitOpp = j;
            break;
          }
        }

        if (ballHit && hitOpp < 0) {
          p.slideFirstContact[i] = 1;
          applyCleanSlideKnock(state, i, tuning);
        } else if (hitOpp >= 0) {
          const oppX = p.pos[hitOpp * 3];
          const oppZ = p.pos[hitOpp * 3 + 2];
          const oppProjSpd = p.vel[hitOpp * 3] * dx + p.vel[hitOpp * 3 + 2] * dz;
          const relSpd = Math.abs(p.slideSpeed[i] - oppProjSpd);
          const angDeg = carrierApproachAngleDeg(p.rotY[hitOpp], oppX, oppZ, px, pz);
          const behindOrUnsafeSide =
            angDeg > sl.behindDeg || (angDeg > sl.sideDeg && relSpd > sl.sideRelSpeed);

          if (!ballHit || behindOrUnsafeSide) {
            p.slideFirstContact[i] = 2;
            applySlideFoul(state, i, hitOpp, relSpd, !ballHit, tuning);
          } else {
            // Simultaneous in same tick
            const uSim = nextFloat(state.rng);
            if (uSim < sl.simultaneousFoul) {
              p.slideFirstContact[i] = 2;
              applySlideFoul(state, i, hitOpp, relSpd, false, tuning);
            } else {
              p.slideFirstContact[i] = 1;
              applyCleanSlideKnock(state, i, tuning);
            }
          }
        }
      }

      if (p.slideSpeed[i] <= 0.3 || p.slideTime[i] >= sl.maxSeconds) {
        p.tackleState[i] = TACKLE_STATES.GETUP;
        p.tackleTimer[i] = sl.getUpSeconds;
        p.slideSpeed[i] = 0;
        p.speed[i] = 0;
        p.vel[i * 3] = 0;
        p.vel[i * 3 + 2] = 0;
      }
    } else if (ts === TACKLE_STATES.GETUP) {
      p.tackleTimer[i] = Math.max(0, p.tackleTimer[i] - dt);
      if (p.tackleTimer[i] <= 0) {
        p.tackleState[i] = TACKLE_STATES.NONE;
      }
    } else if (ts === TACKLE_STATES.FALL) {
      p.fallTimer[i] = Math.max(0, p.fallTimer[i] - dt);
      if (p.fallTimer[i] <= 0) {
        p.tackleState[i] = TACKLE_STATES.NONE;
      }
    }
  }

  // Stretch intercept (spec 5.4)
  const st = df.stretch;
  if (st.enabled && b.possessor === -1 && b.lastTouchTeam >= 0 && b.pos[1] < st.maxHeight) {
    const bSpd = Math.hypot(b.vel[0], b.vel[2]);
    if (bSpd >= st.minBallSpeed) {
      const bx = b.pos[0];
      const bz = b.pos[2];
      const trapRad = tuning.ballControl.trapRadius;
      const bc = tuning.ballControl;
      for (let i = 0; i < count; i++) {
        if (p.team[i] === b.lastTouchTeam) continue;
        if (p.tackleState[i] !== TACKLE_STATES.NONE) continue;
        if (p.actionState[i] !== ACTION_STATES.NONE) continue;
        if (p.gkState[i] === GK_STATES.DIVE || p.gkState[i] === GK_STATES.HOLD) continue;
        if (p.stretchCooldown[i] > 0 || p.deflectCooldown[i] > 0) continue;

        const dx = p.pos[i * 3] - bx;
        const dz = p.pos[i * 3 + 2] - bz;
        const dist = Math.hypot(dx, dz);
        if (dist <= trapRad || dist > st.reach) continue;
        if (b.vel[0] * dx + b.vel[2] * dz <= 0) continue;

        p.stretchTimer[i] = st.duration;
        p.stretchCooldown[i] = st.cooldown;
        p.actionClipKind[i] = ACTION_CLIPS.TACKLE_STAND;
        emit(state, EVENT_TYPES.STRETCH, bSpd, 0, 0, 0, i, -1);

        if (bSpd < st.fastSpeed) {
          b.possessor = i;
          b.possessionTime = 0;
          b.lastTouchTeam = p.team[i];
          b.lastTouchPlayer = i;
          b.lastTouchTick = state.meta.tick;
          b.vel[0] = p.vel[i * 3];
          b.vel[1] = 0;
          b.vel[2] = p.vel[i * 3 + 2];
          b.sleeping = 0;
          b.contact = 1;
          emit(state, EVENT_TYPES.POSSESSION_CHANGED, 0, 0, 0, 0, i, -1);
        } else {
          const uDef = nextFloat(state.rng);
          if (uDef < st.deflectChance) {
            b.vel[0] = -b.vel[0] * bc.deflectRestitution + p.vel[i * 3] * bc.deflectCarry;
            b.vel[2] = -b.vel[2] * bc.deflectRestitution + p.vel[i * 3 + 2] * bc.deflectCarry;
            p.deflectCooldown[i] = bc.deflectCooldown;
            b.lastTouchTeam = p.team[i];
            b.lastTouchPlayer = i;
            b.lastTouchTick = state.meta.tick;
            b.sleeping = 0;
          }
        }
        break;
      }
    }
  }
}

/**
 * 30 Hz auto-switch for human slot 0 when opponent possesses the ball (spec 5.5).
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function stepAutoSwitch(state, tuning) {
  if (
    state.match?.enabled === 1 &&
    (state.phase === PHASES.FULL_TIME ||
      state.phase === PHASES.HALF_TIME ||
      state.phase === PHASES.GOAL_SCORED ||
      state.phase === PHASES.OUT_OF_BOUNDS)
  ) {
    return;
  }
  const asCfg = tuning.defending.autoSwitch;
  if (!asCfg.enabled) return;
  const p = state.players;
  const b = state.ball;
  const count = p.count;

  let curIdx = -1;
  for (let i = 0; i < count; i++) {
    if (p.controlledBy[i] === 0) {
      curIdx = i;
      break;
    }
  }
  if (curIdx < 0) return;
  if (b.possessor < 0 || p.team[b.possessor] === p.team[curIdx]) return;

  const curTs = p.tackleState[curIdx];
  if (
    curTs === TACKLE_STATES.WINDUP ||
    curTs === TACKLE_STATES.ACTIVE ||
    curTs === TACKLE_STATES.SLIDE
  ) {
    return;
  }

  const lockTicks = Math.round(asCfg.lockSeconds * tuning.loop.physicsHz);
  if (state.meta.tick - state.inputs.lastSwitchTick[0] < lockTicks) return;

  const bx = b.pos[0];
  const bz = b.pos[2];
  const jogSpd = Math.max(0.5, asCfg.jogSpeedForEta);
  const etaCur = Math.hypot(p.pos[curIdx * 3] - bx, p.pos[curIdx * 3 + 2] - bz) / jogSpd;
  const myTeam = p.team[curIdx];

  let bestIdx = -1;
  let bestEta = Infinity;
  for (let i = 0; i < count; i++) {
    if (i === curIdx) continue;
    if (p.team[i] !== myTeam) continue;
    if (p.role[i] === ROLES.GK) continue;
    const ts = p.tackleState[i];
    if (ts !== TACKLE_STATES.NONE && ts !== TACKLE_STATES.RECOVER) continue;
    const eta = Math.hypot(p.pos[i * 3] - bx, p.pos[i * 3 + 2] - bz) / jogSpd;
    if (eta < bestEta) {
      bestEta = eta;
      bestIdx = i;
    }
  }

  if (bestIdx >= 0 && bestEta < etaCur - asCfg.hysteresis) {
    p.controlledBy[curIdx] = -1;
    p.controlledBy[bestIdx] = 0;
    const inp = state.inputs;
    inp.moveX[0] = 0;
    inp.moveY[0] = 0;
    inp.sprint[0] = 0;
    inp.jockey[0] = 0;
    inp.held[0] = 0;
    inp.pressed[0] = 0;
    inp.released[0] = 0;
    inp.lastSwitchTick[0] = state.meta.tick;
    emit(state, EVENT_TYPES.PLAYER_SWITCHED, 0, 0, 0, 0, bestIdx, curIdx);
  }
}
