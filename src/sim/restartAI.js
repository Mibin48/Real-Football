// @ts-check
import {
  PHASES,
  RESTART_KINDS,
  ACTION_CLIPS,
} from './state.js';
import { emit, EVENT_TYPES } from './events.js';
import { applyKick } from './ballActions.js';
import { attackSign, goalXOfTeam, sideOfTeam } from './sides.js';
import { nextFloat } from './rng.js';

/**
 * Execute the active restart for `taker` (used by AI restarts and auto-execute timers).
 * Zero allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} taker
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function executeRestartFor(state, taker, tuning, geometry) {
  const m = state.match;
  const p = state.players;
  const b = state.ball;
  if (taker < 0 || taker >= p.count) return;

  const kind = m.restartKind;
  const team = p.team[taker];
  const sign = attackSign(state, team);
  const bx = b.pos[0];
  const bz = b.pos[2];

  // Find nearest active teammate
  let bestMate = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < p.count; i++) {
    if (i === taker || p.active[i] === 0 || p.team[i] !== team) continue;
    const dx = p.pos[i * 3] - bx;
    const dz = p.pos[i * 3 + 2] - bz;
    const d = Math.hypot(dx, dz);
    const score = dx * sign * 0.5 - d;
    if (score > bestScore) {
      bestScore = score;
      bestMate = i;
    }
  }

  b.possessor = -1;
  b.possessionTime = 0;
  p.possessionLockout[taker] = 0.25;
  p.restartRole.fill(0);

  if (kind === RESTART_KINDS.THROW_IN) {
    const ti = tuning.match.throwIn;
    const tx = bestMate >= 0 ? p.pos[bestMate * 3] : bx + sign * 8;
    const tz = bestMate >= 0 ? p.pos[bestMate * 3 + 2] : 0;
    const azDeg = (Math.atan2(tz - bz, tx - bx) * 180) / Math.PI;
    const spd = ti.speedBase + ti.speedRange * ti.tapCharge;
    m.offside.exempt = 1;
    p.actionClipKind[taker] = ACTION_CLIPS.THROW;
    applyKick(state, spd, ti.elevDeg, azDeg, 0, 0, team, taker, tuning);
  } else if (kind === RESTART_KINDS.GOAL_KICK) {
    m.offside.exempt = 1;
    const gkDist = tuning.goalkeeper.distribution;
    const azDeg = sign > 0 ? 0 : 180;
    applyKick(state, gkDist.puntSpeed, gkDist.puntElevDeg, azDeg, 10, 0, team, taker, tuning);
  } else if (kind === RESTART_KINDS.CORNER) {
    m.offside.exempt = 1;
    const oppSide = sideOfTeam(state, 1 - team);
    const penSpot = geometry.getPenaltySpot(oppSide);
    const azDeg = (Math.atan2(penSpot.z - bz, penSpot.x - bx) * 180) / Math.PI;
    applyKick(state, 18.0, 24.0, azDeg, 15, 0, team, taker, tuning);
  } else if (kind === RESTART_KINDS.PENALTY) {
    const attGoalX = goalXOfTeam(state, team, false, geometry);
    const cornerSign = nextFloat(state.rng) < 0.5 ? -1 : 1;
    const targetZ = cornerSign * (geometry.goalWidth * 0.5 - 0.6);
    const azDeg = (Math.atan2(targetZ - bz, attGoalX - bx) * 180) / Math.PI;
    emit(state, EVENT_TYPES.SHOT_STARTED, 0, 0, 0, 0, taker, -1);
    applyKick(state, 26.0, 9.0, azDeg, 4, 0, team, taker, tuning);
    b.lastShotTeam = team;
    m.deadBall = 0;
    m.live = 1;
    m.clockRunning = 1;
    m.autoTimer = tuning.match.penalty.resolveSeconds;
    emit(state, EVENT_TYPES.RESTART_TAKEN, kind, 0, 0, 0, taker, -1);
    return;
  } else if (kind === RESTART_KINDS.KICKOFF) {
    m.offside.exempt = 1;
    const tx = bestMate >= 0 ? p.pos[bestMate * 3] : bx - sign * 2.0;
    const tz = bestMate >= 0 ? p.pos[bestMate * 3 + 2] : 1.5;
    const azDeg = (Math.atan2(tz - bz, tx - bx) * 180) / Math.PI;
    applyKick(state, 9.0, 0, azDeg, 0, 0, team, taker, tuning);
    state.phase = PHASES.OPEN_PLAY;
    m.deadBall = 0;
    m.live = 1;
    m.clockRunning = 1;
    emit(state, EVENT_TYPES.KICKOFF_TAKEN, 0, 0, 0, 0, taker, -1);
    return;
  } else {
    // FREE_KICK
    const attGoalX = goalXOfTeam(state, team, false, geometry);
    const distGoal = Math.hypot(attGoalX - bx, -bz);
    if (distGoal <= tuning.match.restartAI.shootMaxDist && m.indirect === 0) {
      const azDeg = (Math.atan2(-bz, attGoalX - bx) * 180) / Math.PI;
      applyKick(state, 24.0, 10.0, azDeg, 8, 0, team, taker, tuning);
    } else {
      const tx = bestMate >= 0 ? p.pos[bestMate * 3] : bx + sign * 10;
      const tz = bestMate >= 0 ? p.pos[bestMate * 3 + 2] : 0;
      const azDeg = (Math.atan2(tz - bz, tx - bx) * 180) / Math.PI;
      applyKick(state, 16.0, 0, azDeg, 0, 0, team, taker, tuning);
    }
  }

  state.phase = PHASES.OPEN_PLAY;
  m.deadBall = 0;
  m.live = 1;
  m.clockRunning = 1;
  emit(state, EVENT_TYPES.RESTART_TAKEN, kind, 0, 0, 0, taker, -1);
}
