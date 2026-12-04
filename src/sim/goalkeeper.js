// @ts-check
import {
  PHASES,
  ROLES,
  GK_STATES,
  GK_DIVES,
  SAVE_KINDS,
  PASS_TYPES,
  SHOT_TYPES,
} from './state.js';
import { emit, EVENT_TYPES } from './events.js';
import { nextFloat } from './rng.js';
import { predictBallPath } from './ballPredict.js';
import { applyKick } from './ballActions.js';
import { attackSign, goalXOfTeam } from './sides.js';
import {
  clamp,
  lerp,
  smoothstep,
  computeGkPosition,
  computeRushScore,
  computeShotDeception,
  computeReactionDelay,
  classifyDiveKind,
  diveSpeedAt,
  computeCatchProb,
  computeParryVel,
  segmentToSegmentDistSq,
} from './gkMath.js';

const MAX_PRED_SAMPLES = 200;
const _predXZ = new Float64Array(MAX_PRED_SAMPLES * 2);
const _predY = new Float64Array(MAX_PRED_SAMPLES);
const _predT = new Float64Array(MAX_PRED_SAMPLES);
const _posOut = { x: 0, z: 0, offset: 0 };
const _rushOut = { score: 0, pFirst: 0, pLob: 0 };
const _parryOut = { vx: 0, vy: 0, vz: 0 };
const _segParams = { s: 0, t: 0 };
const _gkIndices = [0, 11];
const _boxFoulCooldown = new Float32Array(22);
const _saveCooldown = new Float32Array(22);
const _lastShotTouchTick = new Int32Array(22);
const _reactDelay = new Float32Array(22);
const _diveUrgency = new Float32Array(22);

/**
 * Helper: distance from point `(px, pz)` to segment `(ax, az)-(bx, bz)`.
 * @param {number} px
 * @param {number} pz
 * @param {number} ax
 * @param {number} az
 * @param {number} bx
 * @param {number} bz
 * @returns {number}
 */
function distPointToSeg2D(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  }
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

/**
 * 30 Hz goalkeeper planning (SET positioning, RUSH/CLOSE_DOWN evaluation).
 * Zero allocations.
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepGoalkeepersLogic(state, tuning, geometry) {
  const gkCfg = tuning.goalkeeper;
  if (!gkCfg.enabled) return;

  const p = state.players;
  const b = state.ball;
  const count = p.count;
  const bx = b.pos[0];
  const bz = b.pos[2];

  for (let idx = 0; idx < 2; idx++) {
    const gk = _gkIndices[idx];
    if (p.controlledBy[gk] >= 0 || p.active[gk] === 0) continue;
    if (state.match?.enabled === 1 && state.match.deadBall === 1 && p.gkState[gk] !== GK_STATES.PENALTY_SET) {
      continue;
    }

    const gks = p.gkState[gk];
    const team = p.team[gk];
    const defendDir = attackSign(state, team);
    const goalX = goalXOfTeam(state, team, true, geometry);
    const gkX = p.pos[gk * 3];
    const gkZ = p.pos[gk * 3 + 2];

    if (state.phase === PHASES.PENALTY) {
      if (gks === GK_STATES.SET || gks === GK_STATES.NONE) {
        p.gkState[gk] = GK_STATES.PENALTY_SET;
        p.gkPenaltySide[gk] = 2;
      }
      if (p.gkState[gk] === GK_STATES.PENALTY_SET) {
        p.gkTargetX[gk] = goalX + defendDir * 0.5;
        p.gkTargetZ[gk] = 0;
      }
      continue;
    }

    if (gks !== GK_STATES.SET && gks !== GK_STATES.RUSH && gks !== GK_STATES.CLOSE_DOWN) {
      continue;
    }

    // Compute SET position
    computeGkPosition(
      bx,
      bz,
      goalX,
      defendDir,
      geometry.goalWidth,
      geometry.penaltyAreaWidth * 0.5,
      gkCfg.position,
      tuning.goalkeeperRad.nearPostAngle,
      _posOut
    );

    if (gks === GK_STATES.SET) {
      p.gkTargetX[gk] = _posOut.x;
      p.gkTargetZ[gk] = _posOut.z;
    }

    // Evaluate RUSH / CLOSE_DOWN
    const rush = gkCfg.rush;
    const distBallToGoal = Math.hypot(bx - goalX, bz);
    const distFromLine = defendDir * (bx - goalX);
    const poss = b.possessor;
    const oppPoss = poss >= 0 && p.team[poss] !== team;
    const wideAngle = Math.abs(bz) > geometry.goalWidth * 3 && distBallToGoal > 8.0;

    if (distBallToGoal > rush.stayDist || wideAngle) {
      if (gks === GK_STATES.RUSH || gks === GK_STATES.CLOSE_DOWN) {
        if (p.gkLock[gk] <= 0) {
          p.gkState[gk] = GK_STATES.SET;
          p.gkTargetX[gk] = _posOut.x;
          p.gkTargetZ[gk] = _posOut.z;
        }
      }
      continue;
    }

    // Nearest opponent to ball
    let nearestOppDist = Infinity;
    let oppShootStat = 0.5;
    if (oppPoss) {
      nearestOppDist = 0;
      oppShootStat = p.shootStat[poss];
    } else {
      for (let j = 0; j < count; j++) {
        if (p.team[j] === team) continue;
        const d = Math.hypot(p.pos[j * 3] - bx, p.pos[j * 3 + 2] - bz);
        if (d < nearestOppDist) {
          nearestOppDist = d;
          oppShootStat = p.shootStat[j];
        }
      }
    }

    // Check if teammate defender is goal-side between ball and goal centre
    let defenderInLane = false;
    for (let j = 0; j < count; j++) {
      if (j === gk || p.team[j] !== team) continue;
      if (distPointToSeg2D(p.pos[j * 3], p.pos[j * 3 + 2], bx, bz, goalX, 0) < 2.0) {
        defenderInLane = true;
        break;
      }
    }

    const gkOffset = Math.max(0, defendDir * (gkX - goalX));
    let candidate = false;
    let tGK = Math.hypot(gkX - bx, gkZ - bz) / Math.max(0.5, rush.speed);
    let tAtt = nearestOppDist / 8.0;

    if (oppPoss && distFromLine <= rush.maxCarrierDist && !defenderInLane) {
      candidate = true;
      const meetDist = Math.max(0, (distFromLine - gkOffset) * 0.5);
      tGK = meetDist / Math.max(0.5, rush.speed);
      tAtt = meetDist / 6.0;
    } else if (poss === -1) {
      const nSamp = predictBallPath(state, 2.0, 0.05, tuning, geometry, _predXZ, _predY, _predT);
      for (let s = 0; s < nSamp; s++) {
        const px = _predXZ[s * 2];
        const pz = _predXZ[s * 2 + 1];
        const tg = Math.hypot(px - gkX, pz - gkZ) / Math.max(0.5, rush.speed);
        if (tg <= _predT[s]) {
          tGK = tg;
          break;
        }
      }
      const inSweeperZone =
        distFromLine >= rush.sweeperMinBox &&
        distFromLine <= rush.sweeperMaxDist &&
        tGK + rush.sweeperMargin < tAtt;
      if (tGK + rush.looseMargin < tAtt || inSweeperZone) {
        candidate = true;
      }
    }

    computeRushScore(tGK, tAtt, gkOffset, oppShootStat, rush, _rushOut);

    if (gks === GK_STATES.SET) {
      if (candidate && _rushOut.score > rush.scoreThreshold) {
        p.gkState[gk] = GK_STATES.RUSH;
        p.gkLock[gk] = rush.lockSeconds;
        p.gkTargetX[gk] = bx;
        p.gkTargetZ[gk] = bz;
        emit(state, EVENT_TYPES.GK_RUSH, _rushOut.score, 0, 0, 0, gk, -1);
      }
    } else {
      // Currently RUSH or CLOSE_DOWN
      const movedBack = defendDir * (bx - p.gkTargetX[gk]) > rush.backwardPassDist;
      const ownTeamPoss = poss >= 0 && p.team[poss] === team;
      if (
        ownTeamPoss ||
        movedBack ||
        (p.gkLock[gk] <= 0 && _rushOut.score < rush.scoreThreshold - 0.1)
      ) {
        p.gkState[gk] = GK_STATES.SET;
        p.gkTargetX[gk] = _posOut.x;
        p.gkTargetZ[gk] = _posOut.z;
      } else if (oppPoss && Math.hypot(p.pos[poss * 3] - gkX, p.pos[poss * 3 + 2] - gkZ) <= rush.closeDownDist) {
        p.gkState[gk] = GK_STATES.CLOSE_DOWN;
      } else if (gks === GK_STATES.CLOSE_DOWN && (!oppPoss || Math.hypot(p.pos[poss * 3] - gkX, p.pos[poss * 3 + 2] - gkZ) > rush.closeDownDist + 1.0)) {
        p.gkState[gk] = GK_STATES.RUSH;
      }
    }
  }
}

/**
 * Step all goalkeeper physics-tick actions: movement intents, shot detection, reaction, dives, saves, distribution.
 * Zero per-tick allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepGoalkeepers(state, dt, tuning, geometry) {
  const gkCfg = tuning.goalkeeper;
  const p = state.players;
  const b = state.ball;
  const count = p.count;

  for (let i = 0; i < count; i++) {
    if (_boxFoulCooldown[i] > 0) _boxFoulCooldown[i] = Math.max(0, _boxFoulCooldown[i] - dt);
    if (_saveCooldown[i] > 0) _saveCooldown[i] = Math.max(0, _saveCooldown[i] - dt);
  }

  if (!gkCfg.enabled) return;

  const g = tuning.ball.gravity;
  const ballRad = tuning.ball.radius;
  const capRad = tuning.player.capsuleRadius;
  const posCfg = gkCfg.position;
  const rushCfg = gkCfg.rush;
  const reactCfg = gkCfg.react;
  const diveCfg = gkCfg.dive;
  const catchCfg = gkCfg.catch;
  const parryCfg = gkCfg.parry;
  const tipCfg = gkCfg.tipOver;
  const palmCfg = gkCfg.palm;
  const fumbleCfg = gkCfg.fumble;
  const reflexCfg = gkCfg.reflex;
  const distCfg = gkCfg.distribution;
  const penCfg = gkCfg.penalty;

  for (let idx = 0; idx < 2; idx++) {
    const gk = _gkIndices[idx];
    if (p.controlledBy[gk] >= 0 || p.active[gk] === 0) continue;
    if (state.match?.enabled === 1 && state.match.deadBall === 1 && p.gkState[gk] !== GK_STATES.PENALTY_SET) {
      continue;
    }

    if (p.gkLock[gk] > 0) p.gkLock[gk] = Math.max(0, p.gkLock[gk] - dt);

    const team = p.team[gk];
    const oppTeam = 1 - team;
    const defendDir = attackSign(state, team);
    const goalX = goalXOfTeam(state, team, true, geometry);
    const gk3 = gk * 3;
    const gkX = p.pos[gk3];
    const gkZ = p.pos[gk3 + 2];
    const gks = p.gkState[gk];

    const bx = b.pos[0];
    const by = b.pos[1];
    const bz = b.pos[2];
    const bSpd = Math.hypot(b.vel[0], b.vel[1], b.vel[2]);
    const bHorizSpd = Math.hypot(b.vel[0], b.vel[2]);

    // 1) Box immunity foul check (spec 9.3)
    if (gks === GK_STATES.HOLD || gks === GK_STATES.DIVE || p.jumpState[gk] === 1) {
      const inSixYard =
        defendDir * (gkX - goalX) <= geometry.sixYardLength &&
        Math.abs(gkZ) <= geometry.sixYardWidth * 0.5;
      if (inSixYard) {
        const minD = 2 * capRad;
        for (let j = 0; j < count; j++) {
          if (p.team[j] === team || _boxFoulCooldown[j] > 0) continue;
          const dx = p.pos[j * 3] - gkX;
          const dz = p.pos[j * 3 + 2] - gkZ;
          if (dx * dx + dz * dz < minD * minD) {
            _boxFoulCooldown[j] = 0.5;
            if (p.team[j] === 0) state.discipline.foulsA++;
            else state.discipline.foulsB++;
            state.discipline.lastFoulTick = state.meta.tick;
            state.discipline.lastFoulSeverity = 0.5;
            emit(state, EVENT_TYPES.FOUL_CALLED, 0.5, 0, gkX, gkZ, j, gk);
            if (state.match?.enabled === 1 && state.match.deadBall === 0) {
              const pf = state.match.pendingFoul;
              if (pf.has === 0 || 0.5 > pf.severity) {
                pf.has = 1;
                pf.fouler = j;
                pf.victim = gk;
                pf.severity = 0.5;
                pf.x = gkX;
                pf.z = gkZ;
                pf.tick = state.meta.tick;
                pf.card = 0;
              }
            }
          }
        }
      }
    }

    // 2) PENALTY MODE (spec 5.9)
    if (state.phase === PHASES.PENALTY && gks === GK_STATES.PENALTY_SET) {
      p.speedCap[gk] = posCfg.lateralSpeed;
      const dx = p.gkTargetX[gk] - gkX;
      const dz = p.gkTargetZ[gk] - gkZ;
      const d = Math.hypot(dx, dz);
      if (d > posCfg.arriveRadius) {
        p.intentX[gk] = dx / d;
        p.intentZ[gk] = dz / d;
      } else {
        p.intentX[gk] = 0;
        p.intentZ[gk] = 0;
        p.rotY[gk] = Math.atan2(bz - gkZ, bx - gkX);
      }

      // Listen for SHOT_STARTED in current tick's event queue
      if (p.gkPenaltySide[gk] === 2) {
        const evItems = state.events.items;
        const evCount = state.events.count;
        for (let e = 0; e < evCount; e++) {
          if (evItems[e].type === EVENT_TYPES.SHOT_STARTED && evItems[e].i >= 0 && p.team[evItems[e].i] === oppTeam) {
            const u = nextFloat(state.rng);
            if (u < penCfg.sideProbs[0]) p.gkPenaltySide[gk] = -1;
            else if (u < penCfg.sideProbs[0] + penCfg.sideProbs[1]) p.gkPenaltySide[gk] = 1;
            else p.gkPenaltySide[gk] = 0;
            break;
          }
        }
      }

      // Launch pre-committed dive at the shot's contact tick
      if (
        p.gkPenaltySide[gk] !== 2 &&
        b.possessor === -1 &&
        b.lastTouchTeam === oppTeam &&
        bSpd >= 5.0 &&
        b.vel[0] * (-defendDir) > 0
      ) {
        const worldSide = defendDir === 1 ? p.gkPenaltySide[gk] : -p.gkPenaltySide[gk];
        const kind = worldSide === 0 ? GK_DIVES.STEP : GK_DIVES.LOW;
        p.gkState[gk] = GK_STATES.DIVE;
        p.gkDiveKind[gk] = kind;
        p.gkDiveTime[gk] = 0;
        p.gkDiveDirX[gk] = 0;
        p.gkDiveDirZ[gk] = worldSide;
        p.gkHandsY[gk] = worldSide === 0 ? 1.1 : 0.7;
        p.gkTargetZ[gk] = worldSide * 2.5;
        p.gkPlannedSave[gk] = 1;
        p.gkDiveSpeed[gk] = 0;
        emit(state, EVENT_TYPES.GK_DIVE, 0, kind, worldSide, 0.4, gk, -1);
        continue;
      }
    }

    // 2.5) Close-range body block during SET / RUSH / CLOSE_DOWN / REACT / early DIVE
    if (
      _saveCooldown[gk] === 0 &&
      (gks === GK_STATES.SET ||
        gks === GK_STATES.RUSH ||
        gks === GK_STATES.CLOSE_DOWN ||
        gks === GK_STATES.REACT ||
        (gks === GK_STATES.DIVE && p.gkDiveTime[gk] < diveCfg.extendSeconds)) &&
      b.possessor === -1 &&
      b.goalLatched === 0 &&
      bSpd >= 4.0 &&
      b.vel[0] * (-defendDir) > 0
    ) {
      const bodyDistSq = segmentToSegmentDistSq(
        b.prevPos[0],
        b.prevPos[1],
        b.prevPos[2],
        bx,
        by,
        bz,
        gkX,
        0.1,
        gkZ,
        gkX,
        1.75,
        gkZ,
        _segParams
      );
      const bodyRad = capRad + ballRad + diveCfg.tolerance;
      if (bodyDistSq <= bodyRad * bodyRad) {
        const crossedSameTick =
          defendDir === 1 ? b.prevPos[0] > goalX && bx <= goalX : b.prevPos[0] < goalX && bx >= goalX;
        const tGoal = crossedSameTick
          ? Math.abs(goalX - b.prevPos[0]) / Math.max(1e-6, Math.abs(bx - b.prevPos[0]))
          : 2.0;
        if (_segParams.s <= tGoal + 0.05) {
          const handsDist = Math.sqrt(bodyDistSq);
          p.gkPlannedSave[gk] = 0;
          _saveCooldown[gk] = 0.15;
          const pCatch = computeCatchProb(bSpd, handsDist, by, 0, p.gkHandling[gk], catchCfg);
          let saveKind = /** @type {number} */ (SAVE_KINDS.PARRY);
          if (pCatch > 0 && nextFloat(state.rng) < pCatch) {
            saveKind = SAVE_KINDS.CATCH;
            b.possessor = gk;
            b.possessionTime = 0;
            b.vel.fill(0);
            b.angVel.fill(0);
            b.sleeping = 0;
            p.gkState[gk] = GK_STATES.HOLD;
            p.gkHoldTimer[gk] = lerp(distCfg.holdMin, distCfg.holdMax, nextFloat(state.rng));
            p.gkTimer[gk] = 0;
          } else {
            const isPalm = bSpd > palmCfg.minSpeed;
            saveKind = isPalm ? SAVE_KINDS.PALM : SAVE_KINDS.PARRY;
            const angRad = lerp(tuning.goalkeeperRad.parryAngleMin, tuning.goalkeeperRad.parryAngleMax, nextFloat(state.rng));
            const jitRad = (nextFloat(state.rng) * 2 - 1) * tuning.goalkeeperRad.parryJitter;
            const spdMult = isPalm ? palmCfg.speedMult : parryCfg.speedMult;
            computeParryVel(b.vel[0], b.vel[2], bz, defendDir, angRad, jitRad, spdMult, parryCfg.zDeadband, _parryOut);
            b.vel[0] = _parryOut.vx;
            b.vel[1] = _parryOut.vy;
            b.vel[2] = _parryOut.vz;
            b.contact = 0;
            p.gkState[gk] = GK_STATES.RECOVER;
            p.gkTimer[gk] = diveCfg.recoverySeconds;
          }
          b.lastTouchTeam = team;
          b.lastTouchPlayer = gk;
          b.lastTouchTick = state.meta.tick;
          b.sleeping = 0;
          emit(state, EVENT_TYPES.GK_SAVE, bSpd, saveKind, handsDist, 0, gk, -1);
          continue;
        }
      }
    }

    // 3) Shot detection (and deflection re-planning) while SET / RUSH / CLOSE_DOWN / RECOVER / REACT / early DIVE
    const canReplanDeflect =
      p.gkPlannedSave[gk] === 1 &&
      b.lastTouchTick !== _lastShotTouchTick[gk] &&
      b.lastTouchTeam === oppTeam &&
      (gks === GK_STATES.REACT || (gks === GK_STATES.DIVE && p.gkDiveTime[gk] < diveCfg.extendSeconds));
    if (canReplanDeflect) {
      p.gkPlannedSave[gk] = 0;
    }

    if (
      _saveCooldown[gk] === 0 &&
      (gks === GK_STATES.SET ||
        gks === GK_STATES.RUSH ||
        gks === GK_STATES.CLOSE_DOWN ||
        gks === GK_STATES.RECOVER ||
        canReplanDeflect) &&
      p.gkPlannedSave[gk] === 0 &&
      b.possessor === -1 &&
      b.lastTouchTeam === oppTeam &&
      bSpd >= diveCfg.minShotSpeed &&
      b.vel[0] * (-defendDir) > 0
    ) {
      const nSamp = predictBallPath(state, 1.5, 0.01, tuning, geometry, _predXZ, _predY, _predT);
      const targetPlaneX = defendDir * (gkX - goalX) > 0.1 ? gkX : goalX;
      let crossY = -1;
      let crossZ = 0;
      let arrivalT = -1;
      for (let s = 1; s < nSamp; s++) {
        const x0 = _predXZ[(s - 1) * 2];
        const x1 = _predXZ[s * 2];
        const crossed =
          defendDir === 1
            ? x0 > targetPlaneX && x1 <= targetPlaneX
            : x0 < targetPlaneX && x1 >= targetPlaneX;
        if (crossed) {
          const frac = Math.abs(targetPlaneX - x0) / Math.max(1e-6, Math.abs(x1 - x0));
          crossZ = lerp(_predXZ[(s - 1) * 2 + 1], _predXZ[s * 2 + 1], frac);
          crossY = lerp(_predY[s - 1], _predY[s], frac);
          arrivalT = lerp(_predT[s - 1], _predT[s], frac);
          break;
        }
      }

      if (
        arrivalT > 0 &&
        Math.abs(crossZ) <= geometry.goalWidth * 0.5 + 1.0 &&
        crossY <= geometry.goalHeight + 0.5
      ) {
        const angMag = Math.hypot(b.angVel[0], b.angVel[1], b.angVel[2]);
        const deception = computeShotDeception(angMag, b.knuckleAmp, reactCfg);
        const tReact =
          computeReactionDelay(p.gkReflex[gk], deception, reactCfg, bSpd) * (canReplanDeflect ? 0.5 : 1.0);
        const spdLow = reactCfg.speedRefLow ?? 14.0;
        const spdHigh = reactCfg.speedRefHigh ?? 32.0;
        const spdT = clamp((bSpd - spdLow) / Math.max(1e-6, spdHigh - spdLow), 0, 1);
        _reactDelay[gk] = tReact;
        _diveUrgency[gk] = lerp(0.9, 1.08, spdT);
        p.gkState[gk] = GK_STATES.REACT;
        p.gkReact[gk] = tReact;
        p.gkHandsY[gk] = crossY;
        p.gkTargetZ[gk] = crossZ;
        p.gkTimer[gk] = arrivalT;
        p.gkDiveSpeed[gk] = deception;
        p.gkPlannedSave[gk] = 1;
        _lastShotTouchTick[gk] = b.lastTouchTick;
        continue;
      }
    }

    // 4) REACT countdown -> start DIVE (gated by arrivalT so slow shots don't dive prematurely)
    if (gks === GK_STATES.REACT) {
      p.gkReact[gk] = Math.max(0, p.gkReact[gk] - dt);
      p.gkTimer[gk] = Math.max(0, p.gkTimer[gk] - dt);
      p.rotY[gk] = Math.atan2(bx - gkX, bz - gkZ);
      const arrivalT = p.gkTimer[gk];
      if (p.gkReact[gk] <= 0 && arrivalT <= diveCfg.maxSeconds) {
        const crossY = p.gkHandsY[gk];
        const crossZ = p.gkTargetZ[gk];
        const latZ = crossZ - gkZ;
        const shotDist = Math.hypot(bx - gkX, bz - gkZ);
        const kind = classifyDiveKind(
          latZ,
          crossY,
          shotDist,
          bSpd,
          arrivalT + (_reactDelay[gk] || 0.25),
          _reactDelay[gk] || 0.25,
          diveCfg,
          reflexCfg
        );
        const dirZ = kind === GK_DIVES.STEP || kind === GK_DIVES.REFLEX ? 0 : Math.sign(latZ);
        p.gkState[gk] = GK_STATES.DIVE;
        p.gkDiveKind[gk] = kind;
        p.gkDiveTime[gk] = 0;
        p.gkDiveDirX[gk] = 0;
        p.gkDiveDirZ[gk] = dirZ;
        if (kind === GK_DIVES.HIGH) {
          p.jumpState[gk] = 1;
          p.jumpVy0[gk] = Math.sqrt(2 * g * diveCfg.jumpApex);
          p.jumpVy[gk] = p.jumpVy0[gk];
        }
        emit(state, EVENT_TYPES.GK_DIVE, p.gkReact[gk], kind, dirZ, arrivalT, gk, -1);
      } else if (p.gkReact[gk] <= 0) {
        // Ball is still far away (slow shot): track across goal mouth before committing to dive
        const latZ = p.gkTargetZ[gk] - gkZ;
        if (Math.abs(latZ) > posCfg.arriveRadius) {
          p.intentX[gk] = 0;
          p.intentZ[gk] = Math.sign(latZ);
          p.speedCap[gk] = posCfg.lateralSpeed;
        } else {
          p.intentX[gk] = 0;
          p.intentZ[gk] = 0;
          p.speedCap[gk] = 0.5;
        }
      } else {
        p.intentX[gk] = 0;
        p.intentZ[gk] = 0;
        p.speedCap[gk] = 0.5;
      }
      continue;
    }

    // 5) DIVE motion & save resolution
    if (gks === GK_STATES.DIVE) {
      p.gkDiveTime[gk] += dt;
      const dtDive = p.gkDiveTime[gk];
      const kind = p.gkDiveKind[gk];
      const vDive = kind === GK_DIVES.STEP || kind === GK_DIVES.REFLEX ? 0 : diveSpeedAt(dtDive, diveCfg);
      p.vel[gk3] = p.gkDiveDirX[gk] * vDive;
      p.vel[gk3 + 2] = p.gkDiveDirZ[gk] * vDive;
      p.speed[gk] = vDive;

      const reachMult = p.gkReachMult[gk];
      const ext = smoothstep(0, diveCfg.extendSeconds, dtDive);
      const hx = gkX;
      const hy = lerp(0.9, clamp(p.gkHandsY[gk], 0.2, diveCfg.reachV * reachMult), ext);
      const maxReachZ = diveCfg.reachH * reachMult;
      const hz =
        kind === GK_DIVES.STEP || kind === GK_DIVES.REFLEX
          ? gkZ + clamp(p.gkTargetZ[gk] - gkZ, -maxReachZ, maxReachZ) * ext
          : gkZ + p.gkDiveDirZ[gk] * maxReachZ * ext;

      if (
        _saveCooldown[gk] === 0 &&
        p.gkPlannedSave[gk] === 1 &&
        b.possessor === -1 &&
        b.goalLatched === 0 &&
        b.vel[0] * (-defendDir) > 0
      ) {
        const bodyY = clamp(p.gkHandsY[gk], 0.4, 1.4);
        const distSq = segmentToSegmentDistSq(
          b.prevPos[0],
          b.prevPos[1],
          b.prevPos[2],
          bx,
          by,
          bz,
          gkX,
          bodyY,
          gkZ,
          hx,
          hy,
          hz,
          _segParams
        );
        const saveRad = diveCfg.handsRadius + ballRad;
        const crossedSameTick =
          defendDir === 1 ? b.prevPos[0] > goalX && bx <= goalX : b.prevPos[0] < goalX && bx >= goalX;
        const tGoal = crossedSameTick
          ? Math.abs(goalX - b.prevPos[0]) / Math.max(1e-6, Math.abs(bx - b.prevPos[0]))
          : 2.0;

        if (distSq <= saveRad * saveRad && _segParams.s <= tGoal + 0.05) {
          const handsDist = Math.sqrt(distSq);
          p.gkPlannedSave[gk] = 0;
          _saveCooldown[gk] = 0.15;
          const deception = p.gkDiveSpeed[gk];
          let saveKind = /** @type {number} */ (SAVE_KINDS.PARRY);

          if (p.gkHandsY[gk] > tipCfg.minY && Math.abs(bz) > tipCfg.minAbsZ && nextFloat(state.rng) < tipCfg.chance) {
            saveKind = SAVE_KINDS.TIP;
            const tSign = Math.abs(bz) >= parryCfg.zDeadband ? Math.sign(bz) : Math.sign(b.vel[2]) || 1;
            b.vel[0] = defendDir * tipCfg.outSpeed;
            b.vel[1] = tipCfg.upSpeed;
            b.vel[2] = tSign * 1.0;
            b.contact = 0;
          } else {
            const pCatch = computeCatchProb(bSpd, handsDist, by, deception, p.gkHandling[gk], catchCfg);
            if (pCatch > 0 && nextFloat(state.rng) < pCatch) {
              saveKind = SAVE_KINDS.CATCH;
              b.possessor = gk;
              b.possessionTime = 0;
              b.vel.fill(0);
              b.angVel.fill(0);
              b.sleeping = 0;
              p.gkState[gk] = GK_STATES.HOLD;
              p.gkHoldTimer[gk] = lerp(distCfg.holdMin, distCfg.holdMax, nextFloat(state.rng));
              p.gkTimer[gk] = 0;
            } else if (bSpd > fumbleCfg.minSpeed && by < fumbleCfg.maxY && nextFloat(state.rng) < fumbleCfg.chance) {
              saveKind = SAVE_KINDS.FUMBLE;
              const dropD = lerp(fumbleCfg.dropMin, fumbleCfg.dropMax, nextFloat(state.rng));
              b.pos[0] = gkX + defendDir * dropD;
              b.pos[1] = ballRad;
              b.pos[2] = gkZ;
              b.vel[0] = defendDir * 1.0;
              b.vel[1] = 0;
              b.vel[2] = 0;
              b.contact = 1;
            } else {
              const isPalm = bSpd > palmCfg.minSpeed;
              saveKind = isPalm ? SAVE_KINDS.PALM : SAVE_KINDS.PARRY;
              const angRad = lerp(tuning.goalkeeperRad.parryAngleMin, tuning.goalkeeperRad.parryAngleMax, nextFloat(state.rng));
              const jitRad = (nextFloat(state.rng) * 2 - 1) * tuning.goalkeeperRad.parryJitter;
              const spdMult = isPalm ? palmCfg.speedMult : parryCfg.speedMult;
              computeParryVel(b.vel[0], b.vel[2], bz, defendDir, angRad, jitRad, spdMult, parryCfg.zDeadband, _parryOut);
              b.vel[0] = _parryOut.vx;
              b.vel[1] = _parryOut.vy;
              b.vel[2] = _parryOut.vz;
              b.contact = 0;
            }
          }

          b.lastTouchTeam = team;
          b.lastTouchPlayer = gk;
          b.lastTouchTick = state.meta.tick;
          b.sleeping = 0;
          emit(state, EVENT_TYPES.GK_SAVE, bSpd, saveKind, handsDist, 0, gk, -1);

          if (p.gkState[gk] !== GK_STATES.HOLD) {
            p.gkState[gk] = GK_STATES.RECOVER;
            p.gkTimer[gk] = diveCfg.recoverySeconds;
          }
          continue;
        }
      }

      if (dtDive >= diveCfg.maxSeconds) {
        p.gkPlannedSave[gk] = 0;
        p.gkState[gk] = GK_STATES.RECOVER;
        p.gkTimer[gk] = diveCfg.recoverySeconds;
      }
      continue;
    }

    // 6) RECOVER
    if (gks === GK_STATES.RECOVER) {
      p.gkTimer[gk] = Math.max(0, p.gkTimer[gk] - dt);
      p.intentX[gk] = 0;
      p.intentZ[gk] = 0;
      p.speedCap[gk] = 0;
      if (p.gkTimer[gk] <= 0) {
        p.gkState[gk] = state.phase === PHASES.PENALTY ? GK_STATES.PENALTY_SET : GK_STATES.SET;
        p.gkPenaltySide[gk] = 2;
      }
      continue;
    }

    // 7) HOLD & DISTRIBUTION
    if (gks === GK_STATES.HOLD) {
      p.gkTimer[gk] += dt;
      p.intentX[gk] = 0;
      p.intentZ[gk] = 0;
      p.speedCap[gk] = 0.1;
      if (b.possessor === gk && (p.gkTimer[gk] >= p.gkHoldTimer[gk] || p.gkTimer[gk] >= distCfg.autoSeconds)) {
        // Find best teammate for roll (12..28 m)
        let bestTeammate = -1;
        let bestScore = -Infinity;
        for (let j = 0; j < count; j++) {
          if (j === gk || p.team[j] !== team) continue;
          const d = Math.hypot(p.pos[j * 3] - gkX, p.pos[j * 3 + 2] - gkZ);
          if (d < distCfg.minTargetDist || d > distCfg.rollMaxDist) continue;
          let minOpp = Infinity;
          for (let k = 0; k < count; k++) {
            if (p.team[k] === team) continue;
            const od = Math.hypot(p.pos[k * 3] - p.pos[j * 3], p.pos[k * 3 + 2] - p.pos[j * 3 + 2]);
            if (od < minOpp) minOpp = od;
          }
          if (minOpp > bestScore) {
            bestScore = minOpp;
            bestTeammate = j;
          }
        }

        b.possessor = -1;
        b.possessionTime = 0;
        p.possessionLockout[gk] = 0.35;
        if (bestTeammate >= 0) {
          const azDeg = (Math.atan2(p.pos[bestTeammate * 3 + 2] - bz, p.pos[bestTeammate * 3] - bx) * 180) / Math.PI;
          applyKick(state, distCfg.rollSpeed, 0, azDeg, 0, 0, team, gk, tuning);
          emit(state, EVENT_TYPES.GK_DISTRIBUTE, 0, 0, 0, 0, gk, bestTeammate);
        } else {
          const azDeg = defendDir === 1 ? 0 : 180;
          applyKick(state, distCfg.puntSpeed, distCfg.puntElevDeg, azDeg, 10, 0, team, gk, tuning);
          emit(state, EVENT_TYPES.GK_DISTRIBUTE, 1, 0, 0, 0, gk, -1);
        }
        p.gkState[gk] = GK_STATES.SET;
        p.gkTimer[gk] = 0;
      }
      continue;
    }

    // 8) Claim / Sweeper clearance during SET / RUSH / CLOSE_DOWN
    if (b.possessor === -1 && by <= 2.2) {
      const dBall = Math.hypot(bx - gkX, bz - gkZ);
      if (dBall <= rushCfg.claimRadius) {
        if (bSpd <= 12.0) {
          b.possessor = gk;
          b.possessionTime = 0;
          b.vel.fill(0);
          b.angVel.fill(0);
          b.sleeping = 0;
          b.lastTouchTeam = team;
          b.lastTouchPlayer = gk;
          b.lastTouchTick = state.meta.tick;
          p.gkState[gk] = GK_STATES.HOLD;
          p.gkHoldTimer[gk] = lerp(distCfg.holdMin, distCfg.holdMax, nextFloat(state.rng));
          p.gkTimer[gk] = 0;
          emit(state, EVENT_TYPES.POSSESSION_CHANGED, 0, 0, 0, 0, gk, -1);
          continue;
        } else {
          // Sweeper clearance
          const clearZ = bz >= 0 ? 15 : -15;
          const azDeg = (Math.atan2(clearZ, defendDir * 25) * 180) / Math.PI;
          applyKick(state, distCfg.clearSpeed, distCfg.clearElevDeg, azDeg, 10, 0, team, gk, tuning);
          emit(state, EVENT_TYPES.GK_DISTRIBUTE, 2, 0, 0, 0, gk, -1);
          p.gkState[gk] = GK_STATES.SET;
          continue;
        }
      }
    }

    // 9) Movement intents for SET / RUSH / CLOSE_DOWN
    if (gks === GK_STATES.RUSH || gks === GK_STATES.CLOSE_DOWN) {
      const tx = b.possessor >= 0 ? p.pos[b.possessor * 3] : bx;
      const tz = b.possessor >= 0 ? p.pos[b.possessor * 3 + 2] : bz;
      const dx = tx - gkX;
      const dz = tz - gkZ;
      const d = Math.hypot(dx, dz);
      p.speedCap[gk] = gks === GK_STATES.CLOSE_DOWN ? rushCfg.closeDownSpeed : rushCfg.speed;
      if (d > posCfg.arriveRadius) {
        p.intentX[gk] = dx / d;
        p.intentZ[gk] = dz / d;
      } else {
        p.intentX[gk] = 0;
        p.intentZ[gk] = 0;
      }
    } else if (gks === GK_STATES.SET) {
      p.speedCap[gk] = posCfg.lateralSpeed;
      const dx = p.gkTargetX[gk] - gkX;
      const dz = p.gkTargetZ[gk] - gkZ;
      const d = Math.hypot(dx, dz);
      if (d > posCfg.arriveRadius) {
        p.intentX[gk] = dx / d;
        p.intentZ[gk] = dz / d;
      } else {
        p.intentX[gk] = 0;
        p.intentZ[gk] = 0;
        p.rotY[gk] = Math.atan2(bx - gkX, bz - gkZ);
      }
    }
  }
}
