// @ts-check
import {
  LOCO_STATES,
  ACTION_STATES,
  PASS_TYPES,
  SHOT_TYPES,
  ACTION_CLIPS,
  TASKS,
  TACKLE_STATES,
  GK_STATES,
  PHASES,
  ROLES,
} from './state.js';
import { resolvePlayerSeparation } from './playerSeparation.js';
import { emit, EVENT_TYPES } from './events.js';
import { attackSign, goalXOfTeam } from './sides.js';

const _clampPos = { x: 0, y: 0, z: 0 };
const _prevSpeeds = new Float64Array(22);
const _prevHeadings = new Float64Array(22);
const MAX_STRIDE_ANCHORS = 16;
const _anchorSpeeds = new Float64Array(MAX_STRIDE_ANCHORS);
const _anchorLengths = new Float64Array(MAX_STRIDE_ANCHORS);
let _anchorCount = 0;

/**
 * Precompute stride anchor lookup into module-level typed arrays (zero per-tick allocation).
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function rebuildStrideTable(tuning) {
  const anchors = tuning.player.strideAnchors;
  const n = Math.min(anchors.length, MAX_STRIDE_ANCHORS);
  for (let i = 0; i < n; i++) {
    _anchorSpeeds[i] = anchors[i][0];
    _anchorLengths[i] = anchors[i][1];
  }
  _anchorCount = n;
}

/**
 * Piecewise-linear stride length (meters per full left-right cycle) clamped at both ends.
 * // spec 9.3 (revised)
 * @param {number} speed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function strideLengthAt(speed, tuning) {
  if (_anchorCount === 0) {
    rebuildStrideTable(tuning);
  }
  if (_anchorCount === 0) return 1.0;
  if (speed <= _anchorSpeeds[0]) return _anchorLengths[0];
  const last = _anchorCount - 1;
  if (speed >= _anchorSpeeds[last]) return _anchorLengths[last];
  for (let i = 0; i < last; i++) {
    const s0 = _anchorSpeeds[i];
    const s1 = _anchorSpeeds[i + 1];
    if (speed <= s1) {
      const t = (speed - s0) / (s1 - s0);
      return _anchorLengths[i] + (_anchorLengths[i + 1] - _anchorLengths[i]) * t;
    }
  }
  return _anchorLengths[last];
}

/**
 * Stride cycles per second at `speed` (0 when below strideIdleSpeed).
 * // spec 9.3 (revised)
 * @param {number} speed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function cyclesPerSecondAt(speed, tuning) {
  if (speed < tuning.player.strideIdleSpeed) return 0;
  return speed / strideLengthAt(speed, tuning);
}

/**
 * Get max sprint speed for player `i`.
 * @param {import('./state.js').MatchState} state
 * @param {number} i
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function getSprintMax(state, i, tuning) {
  return computeVSprintMax(state.players.speedStat[i], tuning.player);
}

/**
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Wrap angle to (-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Rotate `current` toward `target` by at most `maxStep` radians along shortest arc.
 * @param {number} current
 * @param {number} target
 * @param {number} maxStep
 * @returns {number}
 */
function rotateToward(current, target, maxStep) {
  const diff = wrapAngle(target - current);
  if (Math.abs(diff) <= maxStep) {
    return wrapAngle(target);
  }
  return wrapAngle(current + Math.sign(diff) * maxStep);
}

/**
 * Compute max sprint speed for a given speedStat.
 * @param {number} speedStat
 * @param {{ sprintSpeedAtStat05: number, sprintSpeedAtStat10: number }} playerCfg
 * @returns {number}
 */
export function computeVSprintMax(speedStat, playerCfg) {
  const t = clamp((speedStat - 0.5) / 0.5, 0, 1);
  return lerp(playerCfg.sprintSpeedAtStat05, playerCfg.sprintSpeedAtStat10, t);
}

/**
 * Compute stamina speed multiplier in [staminaMinMult, 1.0]. // spec 4.7
 * @param {number} stamina
 * @param {{ staminaSoftLow: number, staminaMinMult: number }} playerCfg
 * @returns {number}
 */
export function computeStaminaMult(stamina, playerCfg) {
  if (stamina >= playerCfg.staminaSoftLow) {
    return 1.0;
  }
  const t = clamp(stamina / playerCfg.staminaSoftLow, 0, 1);
  return clamp(
    playerCfg.staminaMinMult + t * (1.0 - playerCfg.staminaMinMult),
    playerCfg.staminaMinMult,
    1.0
  );
}

/**
 * Step all 22 players' locomotion, separation, bounds, and stamina.
 * Zero per-tick heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepPlayers(state, dt, tuning, geometry) {
  const p = state.players;
  const inp = state.inputs;
  const cfg = tuning.player;
  const radCfg = tuning.playerRad;
  const count = p.count;

  p.prevPos.set(p.pos);
  p.prevRotY.set(p.rotY);

  const prevSpeeds = _prevSpeeds;
  const prevHeadings = _prevHeadings;
  for (let i = 0; i < count; i++) {
    prevSpeeds[i] = p.speed[i];
    prevHeadings[i] = p.heading[i];
  }

  for (let i = 0; i < count; i++) {
    if (p.active[i] === 0) {
      p.speed[i] = 0;
      p.vel[i * 3] = 0;
      p.vel[i * 3 + 2] = 0;
      continue;
    }
    if (p.restartRole[i] === 2) {
      // Wall player stands still until kick
      p.speed[i] = 0;
      p.vel[i * 3] = 0;
      p.vel[i * 3 + 2] = 0;
      p.animState[i] = LOCO_STATES.IDLE;
      continue;
    }
    if (p.knockOnTimer[i] > 0) {
      p.knockOnTimer[i] = Math.max(0, p.knockOnTimer[i] - dt);
    }
    if (p.knockOnCooldown[i] > 0) {
      p.knockOnCooldown[i] = Math.max(0, p.knockOnCooldown[i] - dt);
    }

    const slot = p.controlledBy[i];
    let dirX = 0;
    let dirZ = 0;
    let sprint = 0;
    let jockeyFlag = 0;
    let jockeyHasTarget = 0;
    let jtx = 0;
    let jtz = 0;

    if (slot >= 0 && slot < 4) {
      dirX = inp.moveX[slot];
      dirZ = inp.moveY[slot];
      sprint = inp.sprint[slot];
      jockeyFlag = inp.jockey[slot];
      jockeyHasTarget = inp.jockeyHasTarget[slot];
      jtx = inp.jockeyTargetX[slot];
      jtz = inp.jockeyTargetZ[slot];
      if (p.task[i] === TASKS.RECEIVE && Math.hypot(dirX, dirZ) < cfg.inputDeadzone) {
        dirX = p.intentX[i];
        dirZ = p.intentZ[i];
        sprint = p.intentSprint[i];
      }
    } else {
      dirX = p.intentX[i];
      dirZ = p.intentZ[i];
      const iLen = Math.hypot(dirX, dirZ);
      if (iLen > 1) {
        dirX /= iLen;
        dirZ /= iLen;
      }
      sprint = p.intentSprint[i];
    }

    if (state.match?.enabled === 1) {
      if (state.phase === PHASES.FULL_TIME || state.phase === PHASES.HALF_TIME) {
        dirX = 0;
        dirZ = 0;
        sprint = 0;
        jockeyFlag = 0;
      } else if (state.phase === PHASES.GOAL_SCORED) {
        if (p.restartRole[i] === 5) {
          dirX = attackSign(state, p.team[i]) * 0.4;
          dirZ = p.pos[i * 3 + 2] >= 0 ? 0.9 : -0.9;
          sprint = 0;
          jockeyFlag = 0;
        } else {
          dirX = 0;
          dirZ = 0;
          sprint = 0;
          jockeyFlag = 0;
        }
      }
    }

    const m = Math.hypot(dirX, dirZ);
    const hasInput = m >= cfg.inputDeadzone;
    const thetaD = hasInput ? Math.atan2(dirX, dirZ) : p.heading[i];

    const i3 = i * 3;
    const ts = p.tackleState[i];
    const gks = p.gkState[i];

    if (ts === TACKLE_STATES.SLIDE) {
      const sl = tuning.defending.slide;
      let sSpd = Math.max(0, p.slideSpeed[i] - sl.decel * dt);
      p.slideSpeed[i] = sSpd;
      if (hasInput && sSpd > 0.1) {
        const curTheta = Math.atan2(p.slideDirX[i], p.slideDirZ[i]);
        const maxSteerStep = (tuning.defendingRad.slideSteer / Math.max(0.1, sl.maxSeconds)) * dt;
        const nextTheta = rotateToward(curTheta, thetaD, maxSteerStep);
        p.slideDirX[i] = Math.sin(nextTheta);
        p.slideDirZ[i] = Math.cos(nextTheta);
        p.heading[i] = nextTheta;
        p.rotY[i] = nextTheta;
      }
      p.vel[i3] = p.slideDirX[i] * sSpd;
      p.vel[i3 + 1] = 0;
      p.vel[i3 + 2] = p.slideDirZ[i] * sSpd;
      p.speed[i] = sSpd;
      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 1] = 0;
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
      p.animState[i] = p.locoState[i];
      continue;
    }

    if (
      ts === TACKLE_STATES.FALL ||
      ts === TACKLE_STATES.GETUP ||
      gks === GK_STATES.RECOVER
    ) {
      const spd = Math.max(0, p.speed[i] - 9.0 * dt);
      p.speed[i] = spd;
      p.vel[i3] = spd * Math.sin(p.heading[i]);
      p.vel[i3 + 1] = 0;
      p.vel[i3 + 2] = spd * Math.cos(p.heading[i]);
      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 1] = 0;
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
      p.animState[i] = LOCO_STATES.IDLE;
      continue;
    }

    if (gks === GK_STATES.DIVE) {
      if (p.jumpState[i] === 1) {
        p.jumpVy[i] -= tuning.ball.gravity * dt;
        p.jumpY[i] += p.jumpVy[i] * dt;
        if (p.jumpY[i] <= 0) {
          p.jumpY[i] = 0;
          p.jumpVy[i] = 0;
          p.jumpState[i] = 0;
        }
        p.pos[i3 + 1] = p.jumpY[i];
      } else {
        p.pos[i3 + 1] = 0;
      }
      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
      p.animState[i] = LOCO_STATES.IDLE;
      continue;
    }

    const inTackle = ts !== TACKLE_STATES.NONE;
    const effHasInput = inTackle ? false : hasInput;
    const effSprint = inTackle ? 0 : sprint;

    const vSprintMax = computeVSprintMax(p.speedStat[i], cfg);
    const sMult = computeStaminaMult(p.stamina[i], cfg);
    const isPossessor = state.ball.possessor === i;
    const hasKnockOn = p.knockOnTimer[i] > 0;
    const dribbleMult = isPossessor && !hasKnockOn ? tuning.ballControl.dribbleSpeedMult : 1.0;
    const accelMult = isPossessor && hasKnockOn ? tuning.ballControl.knockOnAccelBoost : 1.0;
    const inAction =
      p.actionState[i] === ACTION_STATES.WINDUP || p.actionState[i] === ACTION_STATES.FOLLOW;
    const isShotAction = p.shotType[i] !== SHOT_TYPES.NONE || p.chargeButton[i] === 8;
    const actionMult = inAction
      ? isShotAction
        ? tuning.shooting.actionSpeedMult
        : tuning.passing.actionSpeedMult
      : 1.0;
    const tackleMult = inTackle
      ? p.tackleType[i] === 1
        ? tuning.defending.poke.speedMult
        : tuning.defending.stand.speedMult
      : 1.0;
    const jumpMult = p.jumpState[i] === 1 ? 0.9 : 1.0;
    const blowByExtra = p.blowByTimer[i] > 0 ? tuning.defending.stand.blowByBoost : 0;
    let vTop = vSprintMax * sMult * dribbleMult * actionMult * tackleMult * jumpMult + blowByExtra;
    if (p.speedCap[i] > 0) {
      vTop = Math.min(vTop, p.speedCap[i]);
    }
    const cappedSprint = p.speedCap[i] > 0 && p.speedCap[i] < cfg.jogSpeed ? 0 : effSprint;

    const isJockey = slot >= 0 && !inTackle && jockeyFlag === 1 && jockeyHasTarget === 1;

    if (isJockey) {
      // g) Jockey // spec 4.5
      p.turnTimer[i] = 0;
      const fx = jtx - p.pos[i3];
      const fz = jtz - p.pos[i3 + 2];
      const fLen = Math.hypot(fx, fz);
      const targetPsi = fLen > 1e-6 ? Math.atan2(fx, fz) : p.rotY[i];
      p.rotY[i] = rotateToward(p.rotY[i], targetPsi, radCfg.jockeyBodyRate * dt);

      const faceX = Math.sin(p.rotY[i]);
      const faceZ = Math.cos(p.rotY[i]);

      let desVx = 0;
      let desVz = 0;
      if (hasInput) {
        const inX = dirX / m;
        const inZ = dirZ / m;
        const cosPhi = clamp(inX * faceX + inZ * faceZ, -1, 1);
        const sinPhiSq = Math.max(0, 1 - cosPhi * cosPhi);
        const aF = cosPhi >= 0 ? cfg.jockeyForward : cfg.jockeyBackward;
        const aL = cfg.jockeyLateral;
        const denom = Math.sqrt((cosPhi * cosPhi) / (aF * aF) + sinPhiSq / (aL * aL));
        const capPhi = denom > 1e-9 ? 1 / denom : aF;
        const magScale = Math.min(m, 1) * capPhi * sMult;
        desVx = inX * magScale;
        desVz = inZ * magScale;
      }

      let vx = p.vel[i3];
      let vz = p.vel[i3 + 2];
      const dvx = desVx - vx;
      const dvz = desVz - vz;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen > 1e-9) {
        const desSpd = Math.hypot(desVx, desVz);
        const curSpd = Math.hypot(vx, vz);
        const rate = desSpd > curSpd ? cfg.accel0 : cfg.jockeyDecel;
        const step = Math.min(dvLen, rate * dt);
        vx += (dvx / dvLen) * step;
        vz += (dvz / dvLen) * step;
      }

      const spd = Math.hypot(vx, vz);
      p.vel[i3] = vx;
      p.vel[i3 + 1] = 0;
      p.vel[i3 + 2] = vz;
      p.speed[i] = spd;
      if (spd > 1e-4) {
        p.heading[i] = Math.atan2(vx, vz);
      }
      p.locoState[i] = LOCO_STATES.JOCKEY;
    } else {
      // a) Desired speed // spec 4.2
      let desired = 0;
      if (effHasInput) {
        if (m <= cfg.walkBandMax) {
          const walkT = (m - cfg.inputDeadzone) / (cfg.walkBandMax - cfg.inputDeadzone);
          desired = lerp(cfg.walkSpeed, cfg.jogSpeed, walkT) * sMult;
        } else if (cappedSprint === 1 && m > cfg.sprintStickMin && p.stamina[i] > 0) {
          desired = vTop;
        } else {
          desired = cfg.jogSpeed * sMult;
        }
        desired = Math.min(desired, vTop);
      }

      const delta = wrapAngle(thetaD - p.heading[i]);
      const absDelta = Math.abs(delta);
      let spd = p.speed[i];

      if (p.turnTimer[i] > 0) {
        // e) Active TURN state // spec 4.4
        p.turnTimer[i] = Math.max(0, p.turnTimer[i] - dt);
        const holdStart = (1 - cfg.turnSlowFraction) * p.turnDuration[i];
        if (p.turnTimer[i] >= holdStart) {
          const remSlow = p.turnTimer[i] - holdStart + dt;
          const frac = remSlow > 1e-9 ? Math.min(1, dt / remSlow) : 1;
          spd += (p.turnTargetSpeed[i] - spd) * frac;
        } else {
          spd = p.turnTargetSpeed[i];
        }

        const speedT = clamp((spd - cfg.jogSpeed) / (vSprintMax - cfg.jogSpeed), 0, 1);
        const omegaV = Math.min(
          spd >= cfg.jogSpeed
            ? lerp(radCfg.velHeadingRateJog, radCfg.velHeadingRateSprint, speedT)
            : radCfg.velHeadingRateJog,
          Math.PI / Math.max(0.05, p.turnDuration[i])
        );
        p.heading[i] = rotateToward(p.heading[i], thetaD, omegaV * dt);
        p.speed[i] = spd;
        p.locoState[i] = LOCO_STATES.TURN;
      } else if (hasInput && spd > cfg.turnMinSpeed && absDelta >= Math.PI / 2 - 1e-4) {
        // e) Enter TURN state // spec 4.4
        const sEntry = spd;
        const tRatio = clamp((absDelta - Math.PI / 2) / (Math.PI / 2), 0, 1);
        const pen = lerp(cfg.turnPenalty90, cfg.turnPenalty180, tRatio);
        p.turnTargetSpeed[i] = sEntry * (1 - pen);
        const t180 = lerp(
          cfg.turnDurationJog180,
          cfg.turnDurationSprint180,
          clamp((sEntry - cfg.jogSpeed) / (vSprintMax - cfg.jogSpeed), 0, 1)
        );
        const dur = lerp(cfg.turnDuration90, t180, tRatio);
        p.turnDuration[i] = dur;
        p.turnTimer[i] = Math.max(0, dur - dt);

        const slowDur = cfg.turnSlowFraction * dur;
        if (slowDur > 1e-9) {
          spd += (p.turnTargetSpeed[i] - sEntry) * Math.min(1, dt / slowDur);
        } else {
          spd = p.turnTargetSpeed[i];
        }

        const speedT = clamp((spd - cfg.jogSpeed) / (vSprintMax - cfg.jogSpeed), 0, 1);
        const omegaV = Math.min(
          spd >= cfg.jogSpeed
            ? lerp(radCfg.velHeadingRateJog, radCfg.velHeadingRateSprint, speedT)
            : radCfg.velHeadingRateJog,
          Math.PI / Math.max(0.05, dur)
        );
        p.heading[i] = rotateToward(p.heading[i], thetaD, omegaV * dt);
        p.speed[i] = spd;
        p.locoState[i] = LOCO_STATES.TURN;
      } else {
        // d) Large direction change below turnMinSpeed: brake down to 1.0 m/s // spec 4.1
        if (hasInput && absDelta >= Math.PI / 2 - 1e-4) {
          if (spd > 1.0) {
            spd = Math.max(1.0, spd - cfg.brake * dt);
          }
        } else {
          // b) Normal acceleration / deceleration // spec 4.1
          if (spd < desired) {
            const ratio = clamp(spd / vSprintMax, 0, 1);
            spd = Math.min(
              desired,
              spd + cfg.accel0 * accelMult * (1 - Math.pow(ratio, cfg.accelExponent)) * dt
            );
          } else if (desired < spd) {
            const decelRate =
              inAction && p.actionState[i] === ACTION_STATES.FOLLOW && isShotAction
                ? tuning.shooting.followCarryDecel
                : inAction && p.actionType[i] === PASS_TYPES.CROSS && p.actionState[i] === ACTION_STATES.FOLLOW
                  ? tuning.passing.followCarryDecel
                  : inAction
                    ? tuning.passing.actionDecel
                    : cfg.decelRelease;
            spd = Math.max(desired, spd - decelRate * dt);
          }
        }

        // c) Velocity-heading rotation // spec 4.3 (no turning while airborne in jump)
        if (hasInput && p.jumpState[i] === 0) {
          if (spd < 0.5) {
            p.heading[i] = thetaD;
          } else {
            const speedT = clamp((spd - cfg.jogSpeed) / (vSprintMax - cfg.jogSpeed), 0, 1);
            const omegaV =
              spd >= cfg.jogSpeed
                ? lerp(radCfg.velHeadingRateJog, radCfg.velHeadingRateSprint, speedT)
                : radCfg.velHeadingRateJog;
            p.heading[i] = rotateToward(p.heading[i], thetaD, omegaV * dt);
          }
        }

        p.speed[i] = spd;

        // i) Loco state classification with hysteresis
        const prevState = p.locoState[i];
        if (spd < 0.3 && !hasInput) {
          p.locoState[i] = LOCO_STATES.IDLE;
        } else {
          const hyst = cfg.stateHysteresis;
          let walkJog = (cfg.walkSpeed + cfg.jogSpeed) * 0.5;
          let jogSprint = (cfg.jogSpeed + vSprintMax) * 0.5;
          if (prevState === LOCO_STATES.WALK) walkJog += hyst;
          else if (prevState === LOCO_STATES.JOG || prevState === LOCO_STATES.SPRINT) {
            walkJog -= hyst;
          }
          if (prevState === LOCO_STATES.JOG) jogSprint += hyst;
          else if (prevState === LOCO_STATES.SPRINT) jogSprint -= hyst;

          if (spd < walkJog) p.locoState[i] = LOCO_STATES.WALK;
          else if (spd < jogSprint) p.locoState[i] = LOCO_STATES.JOG;
          else p.locoState[i] = LOCO_STATES.SPRINT;
        }
      }

      // f) Body facing // spec 4.3 (locked during jump)
      if (p.jumpState[i] === 0) {
        const dPsi = wrapAngle(p.heading[i] - p.rotY[i]);
        let smoothDelta = dPsi * (1 - Math.exp(-dt / cfg.bodySmoothTau));
        const omegaBody = lerp(
          radCfg.bodyRateStationary,
          radCfg.bodyRateSprint,
          clamp(p.speed[i] / vSprintMax, 0, 1)
        );
        const maxBodyStep = omegaBody * dt;
        if (Math.abs(smoothDelta) > maxBodyStep) {
          smoothDelta = Math.sign(smoothDelta) * maxBodyStep;
        }
        p.rotY[i] = wrapAngle(p.rotY[i] + smoothDelta);
      }

      // Derive velocity from speed & heading
      p.vel[i3] = p.speed[i] * Math.sin(p.heading[i]);
      p.vel[i3 + 1] = 0;
      p.vel[i3 + 2] = p.speed[i] * Math.cos(p.heading[i]);
    }

    p.animState[i] = p.locoState[i];

    // Jump vertical integration
    if (p.jumpState[i] === 1) {
      p.jumpVy[i] -= tuning.ball.gravity * dt;
      p.jumpY[i] += p.jumpVy[i] * dt;
      if (p.jumpY[i] <= 0) {
        p.jumpY[i] = 0;
        p.jumpVy[i] = 0;
        p.jumpVy0[i] = 0;
        p.jumpState[i] = 0;
        if (p.actionState[i] === ACTION_STATES.NONE) {
          p.actionClipKind[i] = ACTION_CLIPS.NONE;
        }
      }
      p.pos[i3 + 1] = p.jumpY[i];
    } else {
      p.pos[i3 + 1] = 0;
    }

    // h) Integrate position
    p.pos[i3] += p.vel[i3] * dt;
    p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
  }

  // 5) Soft capsule separation
  resolvePlayerSeparation(state, tuning);

  // 6) Pitch area bounds clamping
  const margin = cfg.boundsMargin;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const rawX = p.pos[i3];
    const rawZ = p.pos[i3 + 2];
    _clampPos.x = rawX;
    _clampPos.y = 0;
    _clampPos.z = rawZ;
    geometry.clampToArea(_clampPos, margin, _clampPos);
    let clamped = false;
    if (_clampPos.x !== rawX) {
      p.pos[i3] = _clampPos.x;
      if ((rawX > 0 && p.vel[i3] > 0) || (rawX < 0 && p.vel[i3] < 0)) {
        p.vel[i3] = 0;
        clamped = true;
      }
    }
    // Keep GOAL_KICK taker and AI goalkeepers from going inside the goal net
    const isGoalKickTaker =
      state.match?.enabled === 1 &&
      state.phase === PHASES.GOAL_KICK &&
      i === state.match.takerIndex;
    if (isGoalKickTaker) {
      const minX = -geometry.halfLength + cfg.capsuleRadius;
      const maxX = geometry.halfLength - cfg.capsuleRadius;
      if (p.pos[i3] < minX) {
        p.pos[i3] = minX;
        if (p.vel[i3] < 0) { p.vel[i3] = 0; clamped = true; }
      } else if (p.pos[i3] > maxX) {
        p.pos[i3] = maxX;
        if (p.vel[i3] > 0) { p.vel[i3] = 0; clamped = true; }
      }
    } else if (p.role[i] === ROLES.GK && p.controlledBy[i] < 0) {
      const defendDir = attackSign(state, p.team[i]);
      const goalX = goalXOfTeam(state, p.team[i], true, geometry);
      if (defendDir * (p.pos[i3] - goalX) < -cfg.capsuleRadius) {
        p.pos[i3] = goalX - defendDir * cfg.capsuleRadius;
        if (p.vel[i3] * defendDir < 0) {
          p.vel[i3] = 0;
          clamped = true;
        }
      }
    }
    if (_clampPos.z !== rawZ) {
      p.pos[i3 + 2] = _clampPos.z;
      if ((rawZ > 0 && p.vel[i3 + 2] > 0) || (rawZ < 0 && p.vel[i3 + 2] < 0)) {
        p.vel[i3 + 2] = 0;
        clamped = true;
      }
    }
    if (clamped) {
      const spd = Math.hypot(p.vel[i3], p.vel[i3 + 2]);
      p.speed[i] = spd;
      if (spd >= 0.05) {
        p.heading[i] = Math.atan2(p.vel[i3], p.vel[i3 + 2]);
      }
    }
  }

  // j) Stamina // spec 4.7
  for (let i = 0; i < count; i++) {
    if (p.active[i] === 0) {
      p.speed[i] = 0;
      p.vel[i * 3] = 0;
      p.vel[i * 3 + 2] = 0;
      continue;
    }
    if (p.restartRole[i] === 2) {
      // Wall player stands still until kick
      p.speed[i] = 0;
      p.vel[i * 3] = 0;
      p.vel[i * 3 + 2] = 0;
      p.animState[i] = LOCO_STATES.IDLE;
      continue;
    }
    if (p.knockOnTimer[i] > 0) {
      p.knockOnTimer[i] = Math.max(0, p.knockOnTimer[i] - dt);
    }
    if (p.knockOnCooldown[i] > 0) {
      p.knockOnCooldown[i] = Math.max(0, p.knockOnCooldown[i] - dt);
    }

    const slot = p.controlledBy[i];
    const isSprinting =
      p.locoState[i] === LOCO_STATES.SPRINT ||
      (slot >= 0 &&
        inp.sprint[slot] === 1 &&
        Math.hypot(inp.moveX[slot], inp.moveY[slot]) > cfg.sprintStickMin &&
        p.speed[i] > cfg.jogSpeed + 0.5);

    if (isSprinting) {
      p.stamina[i] = Math.max(0, p.stamina[i] - dt / cfg.staminaSprintSeconds);
    } else if (p.speed[i] < 0.5) {
      p.stamina[i] = Math.min(1, p.stamina[i] + dt / cfg.staminaRecoverIdleSeconds);
    } else {
      p.stamina[i] = Math.min(1, p.stamina[i] + dt / cfg.staminaRecoverJogSeconds);
    }
  }

  // k) Smoothed accelLong, headingRate, and stride clock // spec 9.3 (revised)
  const accelAlpha = 1 - Math.exp(-dt / cfg.accelSmoothTau);
  const headRateAlpha = 1 - Math.exp(-dt / cfg.headingRateSmoothTau);
  for (let i = 0; i < count; i++) {
    const curSpd = p.speed[i];
    const rawAccel = (curSpd - prevSpeeds[i]) / dt;
    p.accelLong[i] += (rawAccel - p.accelLong[i]) * accelAlpha;

    // Signed headingRate: + is turning toward +x from +z (dTheta > 0)
    const rawHeadRate = wrapAngle(p.heading[i] - prevHeadings[i]) / dt;
    p.headingRate[i] += (rawHeadRate - p.headingRate[i]) * headRateAlpha;

    p.prevStridePhase[i] = p.stridePhase[i];
    let cps = 0;
    if (curSpd >= cfg.strideIdleSpeed) {
      if (p.locoState[i] === LOCO_STATES.JOCKEY) {
        const rel = wrapAngle(p.heading[i] - p.rotY[i]);
        const c = Math.cos(rel);
        const s = Math.abs(Math.sin(rel));
        const sDir = c >= 0 ? cfg.jockeyStrideForward : cfg.jockeyStrideBackward;
        const sLat = cfg.jockeyStrideLateral;
        const denom = Math.sqrt((c * c) / (sDir * sDir) + (s * s) / (sLat * sLat));
        const sLen = denom > 1e-9 ? 1 / denom : sDir;
        cps = curSpd / sLen;
      } else {
        cps = curSpd / strideLengthAt(curSpd, tuning);
      }
    }

    const oldPhase = p.stridePhase[i];
    let newPhase = oldPhase;
    let contact = 0;
    if (cps > 0) {
      const rawNext = oldPhase + cps * dt;
      newPhase = rawNext - Math.floor(rawNext);
      if (newPhase >= 1) newPhase = 0;
      if (newPhase < oldPhase || rawNext >= 1.0) contact |= 1;
      if (oldPhase < 0.5 && newPhase >= 0.5) contact |= 2;
    }
    p.stridePhase[i] = newPhase;
    p.footContact[i] = contact;

    if (contact !== 0 && curSpd > cfg.footstepMinSpeed) {
      if ((contact & 1) !== 0) emit(state, EVENT_TYPES.FOOTSTEP, 0, curSpd, 0, 0, i);
      if ((contact & 2) !== 0) emit(state, EVENT_TYPES.FOOTSTEP, 1, curSpd, 0, 0, i);
    }
  }
}
