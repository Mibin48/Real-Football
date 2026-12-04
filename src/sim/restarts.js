// @ts-check
import {
  PHASES,
  RESTART_KINDS,
  ROLES,
  GK_STATES,
  TACKLE_STATES,
  ACTION_STATES,
  resetBall,
  syncPrevTransforms,
  setPlayerPos,
} from './state.js';
import { getFormationPositions } from './formations.js';
import { emit, EVENT_TYPES } from './events.js';
import { sideOfTeam, attackSign, facingOfTeam, goalXOfTeam } from './sides.js';
import { clamp, computeWallSize } from './matchMath.js';

/**
 * Pick best eligible taker on `team` for `kind`.
 * @param {import('./state.js').MatchState} state
 * @param {number} team
 * @param {number} kind
 * @param {number} spotX
 * @param {number} spotZ
 * @returns {number}
 */
export function selectRestartTaker(state, team, kind, spotX, spotZ) {
  const p = state.players;
  if (kind === RESTART_KINDS.GOAL_KICK) {
    return team === 0 ? 0 : 11;
  }
  if (kind === RESTART_KINDS.PENALTY) {
    let best = -1;
    let bestStat = -Infinity;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] !== team || p.role[i] === ROLES.GK) continue;
      if (p.shootStat[i] > bestStat) {
        bestStat = p.shootStat[i];
        best = i;
      }
    }
    return best >= 0 ? best : team === 0 ? 9 : 20;
  }

  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < p.count; i++) {
    if (p.active[i] === 0 || p.team[i] !== team || p.role[i] === ROLES.GK) continue;
    const d = Math.hypot(p.pos[i * 3] - spotX, p.pos[i * 3 + 2] - spotZ);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best >= 0 ? best : team === 0 ? 9 : 20;
}

/**
 * Assign human slot 0 to `taker` if `restartTeam === humanTeam`.
 * @param {import('./state.js').MatchState} state
 * @param {number} taker
 * @param {number} team
 */
function assignHumanTakerControl(state, taker, team) {
  const p = state.players;
  if (team !== state.match.humanTeam) return;
  let prevCtrl = -1;
  for (let i = 0; i < p.count; i++) {
    if (p.controlledBy[i] === 0) {
      prevCtrl = i;
      p.controlledBy[i] = -1;
    }
  }
  p.controlledBy[taker] = 0;
  if (prevCtrl !== taker) {
    emit(state, EVENT_TYPES.PLAYER_SWITCHED, 0, 0, 0, 0, taker, prevCtrl);
  }
}

/**
 * Place taker cleanly at `(x, z)` facing `rotY`, zero velocity, hold ball.
 * @param {import('./state.js').MatchState} state
 * @param {number} taker
 * @param {number} spotX
 * @param {number} spotZ
 * @param {number} rotY
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
function placeTakerAndBall(state, taker, spotX, spotZ, rotY, tuning) {
  const p = state.players;
  const fx = Math.sin(rotY);
  const fz = Math.cos(rotY);
  const hold = tuning.ballControl.holdDistance;
  setPlayerPos(state, taker, spotX - fx * hold, 0, spotZ - fz * hold);
  p.rotY[taker] = rotY;
  p.heading[taker] = rotY;
  p.speed[taker] = 0;
  p.vel[taker * 3] = 0;
  p.vel[taker * 3 + 1] = 0;
  p.vel[taker * 3 + 2] = 0;
  p.tackleState[taker] = TACKLE_STATES.NONE;
  p.actionState[taker] = ACTION_STATES.NONE;
  p.restartRole[taker] = 1;

  resetBall(state, tuning, spotX, spotZ);
  state.ball.possessor = taker;
  syncPrevTransforms(state);
}

/**
 * Setup kickoff formation respecting `state.match.flip` and `players.active`.
 * @param {import('./state.js').MatchState} state
 * @param {number} kickoffTeam
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function setupKickoff(state, kickoffTeam, tuning, geometry) {
  const p = state.players;
  const m = state.match;
  p.restartRole.fill(0);
  p.tackleState.fill(0);
  p.actionState.fill(0);
  p.vel.fill(0);
  p.speed.fill(0);
  p.intentX.fill(0);
  p.intentZ.fill(0);
  p.intentSprint.fill(0);
  p.speedCap.fill(0);
  p.gkPlannedSave.fill(0);
  p.gkTimer.fill(0);
  p.jumpState.fill(0);
  p.jumpY.fill(0);
  p.jumpVy.fill(0);
  p.gkState[0] = GK_STATES.SET;
  p.gkState[11] = GK_STATES.SET;

  const side0 = sideOfTeam(state, 0);
  const side1 = sideOfTeam(state, 1);
  getFormationPositions('4-4-2', side0, geometry, p.pos, p.role, 0);
  getFormationPositions('4-4-2', side1, geometry, p.pos, p.role, 11);

  const fac0 = facingOfTeam(state, 0);
  const fac1 = facingOfTeam(state, 1);
  for (let i = 0; i < 11; i++) {
    p.rotY[i] = fac0;
    p.heading[i] = fac0;
  }
  for (let i = 11; i < 22; i++) {
    p.rotY[i] = fac1;
    p.heading[i] = fac1;
  }

  // Park sent-off players and push opponents outside centre circle
  const circleSafe = geometry.centerCircleRadius + 0.5;
  for (let i = 0; i < p.count; i++) {
    if (p.active[i] === 0) {
      setPlayerPos(state, i, (i % 11) * 2 - 10, 0, geometry.halfWidth + 8.0 + (p.team[i] === 1 ? 2.0 : 0));
      continue;
    }
    if (p.team[i] !== kickoffTeam) {
      const d = Math.hypot(p.pos[i * 3], p.pos[i * 3 + 2]);
      if (d < circleSafe) {
        const sign = attackSign(state, p.team[i]);
        p.pos[i * 3] = -sign * circleSafe;
      }
    }
  }

  const taker = selectRestartTaker(state, kickoffTeam, RESTART_KINDS.PENALTY, 0, 0);
  const support = kickoffTeam === 0 ? (taker === 9 ? 10 : 9) : taker === 20 ? 19 : 20;
  const kSign = attackSign(state, kickoffTeam);
  const fac = facingOfTeam(state, kickoffTeam);

  if (p.active[support] === 1) {
    setPlayerPos(state, support, -kSign * tuning.match.kickoff.supportDistance, 0, 1.5);
    p.rotY[support] = fac;
    p.heading[support] = fac;
    p.restartRole[support] = 3;
  }

  placeTakerAndBall(state, taker, 0, 0, fac, tuning);
  assignHumanTakerControl(state, taker, kickoffTeam);

  state.phase = PHASES.KICKOFF;
  m.kickoffTeam = kickoffTeam;
  m.restartKind = RESTART_KINDS.KICKOFF;
  m.restartTeam = kickoffTeam;
  m.restartX = 0;
  m.restartZ = 0;
  m.takerIndex = taker;
  m.deadBall = 1;
  m.live = 0;
  m.clockRunning = 0;
  m.indirect = 0;
  m.indirectTouches = 0;
  m.autoTimer = tuning.match.goalKick.autoSeconds;
  m.restartAITimer = tuning.match.restartAI.delayMin;
}

/**
 * Setup THROW_IN, GOAL_KICK, CORNER, FREE_KICK, or PENALTY after the freeze ends.
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function setupRestart(state, tuning, geometry) {
  const m = state.match;
  const p = state.players;
  const kind = m.restartKind;
  const team = m.restartTeam;
  const oppTeam = 1 - team;
  const sx = m.restartX;
  const sz = m.restartZ;

  p.restartRole.fill(0);
  p.tackleState.fill(0);
  p.actionState.fill(0);
  p.vel.fill(0);
  p.speed.fill(0);
  p.intentX.fill(0);
  p.intentZ.fill(0);
  p.intentSprint.fill(0);
  p.speedCap.fill(0);
  p.gkPlannedSave.fill(0);
  p.gkTimer.fill(0);
  p.jumpState.fill(0);
  p.jumpY.fill(0);
  p.jumpVy.fill(0);
  p.gkState[0] = GK_STATES.SET;
  p.gkState[11] = GK_STATES.SET;

  const taker = selectRestartTaker(state, team, kind, sx, sz);
  m.takerIndex = taker;
  const attGoalX = goalXOfTeam(state, team, false, geometry);
  let rotY = Math.atan2(0 - sz, attGoalX - sx);

  if (kind === RESTART_KINDS.THROW_IN) {
    state.phase = PHASES.THROW_IN;
    const inwardZ = sz >= 0 ? -1 : 1;
    rotY = Math.atan2(inwardZ, attackSign(state, team) * 0.25);
    const minD = tuning.match.throwIn.oppDistance;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] === team) continue;
      const dx = p.pos[i * 3] - sx;
      const dz = p.pos[i * 3 + 2] - sz;
      const d = Math.hypot(dx, dz);
      if (d < minD) {
        const nx = d > 1e-4 ? dx / d : 0;
        const nz = d > 1e-4 ? dz / d : inwardZ;
        setPlayerPos(state, i, sx + nx * minD, 0, sz + nz * minD);
      }
    }
    m.autoTimer = tuning.match.throwIn.autoSeconds;
  } else if (kind === RESTART_KINDS.GOAL_KICK) {
    state.phase = PHASES.GOAL_KICK;
    rotY = facingOfTeam(state, team);
    const defSide = sideOfTeam(state, team);
    const boxEdgeX =
      defSide === 'A'
        ? -geometry.halfLength + geometry.penaltyAreaLength + 0.5
        : geometry.halfLength - geometry.penaltyAreaLength - 0.5;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] === team) continue;
      const inX =
        defSide === 'A'
          ? p.pos[i * 3] <= -geometry.halfLength + geometry.penaltyAreaLength
          : p.pos[i * 3] >= geometry.halfLength - geometry.penaltyAreaLength;
      if (inX && Math.abs(p.pos[i * 3 + 2]) <= geometry.penaltyAreaWidth * 0.5) {
        p.pos[i * 3] = boxEdgeX;
      }
    }
    m.autoTimer = tuning.match.goalKick.autoSeconds;
  } else if (kind === RESTART_KINDS.CORNER) {
    state.phase = PHASES.CORNER;
    const penSpot = geometry.getPenaltySpot(sideOfTeam(state, oppTeam));
    rotY = Math.atan2(penSpot.z - sz, penSpot.x - sx);
    const oppSign = attackSign(state, team);
    const boxX = attGoalX - oppSign * 6.5;
    // Place up to 6 attackers and 7 defenders around the penalty area
    let attPlaced = 0;
    let defPlaced = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || i === taker || p.role[i] === ROLES.GK) continue;
      if (p.team[i] === team && attPlaced < tuning.match.corner.attackers) {
        const zOff = (attPlaced - 2.5) * 1.8;
        setPlayerPos(state, i, boxX + (attPlaced % 2) * 1.8 * oppSign, 0, zOff);
        p.restartRole[i] = 3;
        attPlaced++;
      } else if (p.team[i] === oppTeam && defPlaced < tuning.match.corner.defenders) {
        const zOff = (defPlaced - 3) * 1.6;
        setPlayerPos(state, i, boxX + oppSign * 1.2, 0, zOff);
        p.restartRole[i] = 4;
        defPlaced++;
      }
    }
    m.autoTimer = tuning.match.corner.autoSeconds;
  } else if (kind === RESTART_KINDS.FREE_KICK) {
    state.phase = PHASES.FREE_KICK;
    const fk = tuning.match.freeKick;
    const distGoal = Math.hypot(attGoalX - sx, -sz);
    const wallCount = computeWallSize(distGoal, Math.abs(sz), fk);
    const dirX = distGoal > 1e-4 ? (attGoalX - sx) / distGoal : attackSign(state, team);
    const dirZ = distGoal > 1e-4 ? -sz / distGoal : 0;
    const perpX = -dirZ;
    const perpZ = dirX;

    let wallPlaced = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] !== oppTeam || p.role[i] === ROLES.GK) continue;
      if (wallPlaced < wallCount) {
        const offset = (wallPlaced - (wallCount - 1) * 0.5) * fk.wallSpacing;
        setPlayerPos(
          state,
          i,
          sx + dirX * fk.wallDist + perpX * offset,
          0,
          sz + dirZ * fk.wallDist + perpZ * offset
        );
        p.rotY[i] = Math.atan2(-dirZ, -dirX);
        p.heading[i] = p.rotY[i];
        p.restartRole[i] = 2;
        wallPlaced++;
      } else {
        const dx = p.pos[i * 3] - sx;
        const dz = p.pos[i * 3 + 2] - sz;
        const d = Math.hypot(dx, dz);
        if (d < fk.oppDistance) {
          const nx = d > 1e-4 ? dx / d : dirX;
          const nz = d > 1e-4 ? dz / d : dirZ;
          setPlayerPos(state, i, sx + nx * fk.oppDistance, 0, sz + nz * fk.oppDistance);
        }
      }
    }
    m.autoTimer = fk.autoSeconds;
  } else if (kind === RESTART_KINDS.PENALTY) {
    state.phase = PHASES.PENALTY;
    const oppGk = oppTeam === 0 ? 0 : 11;
    const penDefGoalX = goalXOfTeam(state, oppTeam, true, geometry);
    const penDefDir = attackSign(state, oppTeam);
    setPlayerPos(state, oppGk, penDefGoalX + penDefDir * 0.5, 0, 0);
    p.rotY[oppGk] = facingOfTeam(state, oppTeam);
    p.gkState[oppGk] = GK_STATES.PENALTY_SET;
    p.gkPenaltySide[oppGk] = 2;

    const oppSide = sideOfTeam(state, oppTeam);
    const outX =
      oppSide === 'A'
        ? -geometry.halfLength + geometry.penaltyAreaLength + tuning.match.penalty.outsideMargin
        : geometry.halfLength - geometry.penaltyAreaLength - tuning.match.penalty.outsideMargin;
    let slotIdx = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || i === taker || i === oppGk) continue;
      setPlayerPos(state, i, outX, 0, (slotIdx - 9) * 1.4);
      slotIdx++;
    }
    m.autoTimer = tuning.match.penalty.autoSeconds;
  }

  placeTakerAndBall(state, taker, sx, sz, rotY, tuning);
  assignHumanTakerControl(state, taker, team);
  m.deadBall = 1;
  m.live = 0;
  m.clockRunning = 0;
  m.restartAITimer = tuning.match.restartAI.delayMin;
}
