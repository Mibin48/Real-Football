// @ts-check
import {
  PHASES,
  RESTART_KINDS,
  STOP_REASONS,
  BANNERS,
  GK_STATES,
  ROLES,
} from './state.js';
import { emit, EVENT_TYPES } from './events.js';
import {
  computeClockRatio,
  computeStoppageMinutes,
  isInFinalThird,
  classifyOut,
} from './matchMath.js';
import { stepOffside } from './offside.js';
import { stepFoulRules } from './foulRules.js';
import { setupKickoff, setupRestart } from './restarts.js';
import { executeRestartFor } from './restartAI.js';
import { teamDefendingSide } from './sides.js';

const _outInfo = { kind: 0, team: 0, x: 0, z: 0 };
const SKIP_BTN_MASK = 1 | 4 | 32; // PASS | SHOOT | SWITCH

/**
 * Step the Match State Machine and Rules (clock, restarts, goals, half/full time, offside, fouls).
 * Returns immediately when `state.match.enabled === 0`.
 * Zero per-tick allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepMatch(state, dt, tuning, geometry) {
  const m = state.match;
  if (m.enabled !== 1) return;

  const mc = tuning.match;
  const b = state.ball;
  const p = state.players;

  m.phaseSeconds += dt;
  if (m.bannerTimer > 0) {
    m.bannerTimer = Math.max(0, m.bannerTimer - dt);
    if (m.bannerTimer === 0) m.banner = BANNERS.NONE;
  }

  // Slow-mo decay during GOAL_SCORED
  if (state.phase === PHASES.GOAL_SCORED) {
    if (m.phaseSeconds >= mc.goalSlowMoSeconds) {
      m.timeScale = 1;
    }
  } else {
    m.timeScale = 1;
  }

  // Advance clock only when clockRunning === 1
  if (m.clockRunning === 1) {
    const ratio = computeClockRatio(mc.halfGameSeconds, mc.realMinutes);
    state.clock.gameSeconds += dt * ratio;
    if (isInFinalThird(b.pos[0], geometry.halfLength, mc.finalThirdFrac)) {
      m.noThreatTimer = 0;
    } else {
      m.noThreatTimer += dt;
    }
  }

  // Track indirect free-kick touches
  if (m.indirect === 1 && b.lastTouchTick === state.meta.tick) {
    m.indirectTouches++;
    if (m.indirectTouches >= 2) {
      m.indirect = 0;
    }
  }

  // 1) PRE_MATCH -> KICKOFF
  if (state.phase === PHASES.PRE_MATCH) {
    setupKickoff(state, m.kickoffTeam, tuning, geometry);
    m.phaseSeconds = 0;
    return;
  }

  // 2) OUT_OF_BOUNDS freeze -> setup restart
  if (state.phase === PHASES.OUT_OF_BOUNDS) {
    m.freezeTimer = Math.max(0, m.freezeTimer - dt);
    if (m.freezeTimer <= 0) {
      setupRestart(state, tuning, geometry);
      m.phaseSeconds = 0;
    }
    return;
  }

  // 3) KICKOFF
  if (state.phase === PHASES.KICKOFF) {
    const distFromSpot = Math.hypot(b.pos[0], b.pos[2]);
    if (distFromSpot >= mc.kickoff.moveMin && b.possessor === -1) {
      state.phase = PHASES.OPEN_PLAY;
      m.deadBall = 0;
      m.live = 1;
      m.clockRunning = 1;
      m.phaseSeconds = 0;
      p.restartRole.fill(0);
      emit(state, EVENT_TYPES.KICKOFF_TAKEN, 0, 0, 0, 0, m.takerIndex, -1);
      return;
    }
    m.autoTimer -= dt;
    if (m.restartTeam !== m.humanTeam) {
      m.restartAITimer -= dt;
      if (m.restartAITimer <= 0) {
        executeRestartFor(state, m.takerIndex, tuning, geometry);
        m.phaseSeconds = 0;
        return;
      }
    }
    if (m.autoTimer <= 0) {
      executeRestartFor(state, m.takerIndex, tuning, geometry);
      m.phaseSeconds = 0;
    }
    return;
  }

  // 4) Restart phases: THROW_IN, GOAL_KICK, CORNER, FREE_KICK, PENALTY
  if (
    state.phase === PHASES.THROW_IN ||
    state.phase === PHASES.GOAL_KICK ||
    state.phase === PHASES.CORNER ||
    state.phase === PHASES.FREE_KICK ||
    state.phase === PHASES.PENALTY
  ) {
    const kicked =
      b.possessor === -1 &&
      b.lastTouchPlayer === m.takerIndex &&
      Math.hypot(b.vel[0], b.vel[2]) > 0.8;
    if (kicked) {
      if (state.phase === PHASES.THROW_IN || state.phase === PHASES.GOAL_KICK || state.phase === PHASES.CORNER) {
        m.offside.exempt = 1;
      }
      if (state.phase !== PHASES.PENALTY) {
        state.phase = PHASES.OPEN_PLAY;
      }
      m.deadBall = 0;
      m.live = 1;
      m.clockRunning = 1;
      m.phaseSeconds = 0;
      p.restartRole.fill(0);
      emit(state, EVENT_TYPES.RESTART_TAKEN, m.restartKind, 0, 0, 0, m.takerIndex, -1);
      return;
    }

    if (m.live === 0) {
      m.autoTimer -= dt;
      if (m.restartTeam !== m.humanTeam) {
        m.restartAITimer -= dt;
        if (m.restartAITimer <= 0) {
          executeRestartFor(state, m.takerIndex, tuning, geometry);
          m.phaseSeconds = 0;
          return;
        }
      }
      if (m.autoTimer <= 0) {
        executeRestartFor(state, m.takerIndex, tuning, geometry);
        m.phaseSeconds = 0;
      }
      return;
    }
    // Live penalty rebound falls through to OPEN_PLAY checks below
  }

  // 5) GOAL_SCORED celebration
  if (state.phase === PHASES.GOAL_SCORED) {
    if (m.celebrateTimer <= 0) {
      // First tick after goal latch fired in stepBall
      const concededSide = b.lastGoalSide > 0 ? 'B' : 'A';
      const scoringTeam = 1 - teamDefendingSide(state, concededSide);
      if (m.indirect === 1 && m.indirectTouches <= 1) {
        // Indirect free kick goal without second touch disallowed -> GOAL_KICK
        b.goalLatched = 0;
        if (scoringTeam === 0) state.score.A = Math.max(0, state.score.A - 1);
        else state.score.B = Math.max(0, state.score.B - 1);
        m.indirect = 0;
        m.restartKind = RESTART_KINDS.GOAL_KICK;
        m.restartTeam = 1 - scoringTeam;
        m.restartX = (b.lastGoalSide > 0 ? 1 : -1) * (geometry.halfLength - mc.goalKick.ballXFromLine);
        m.restartZ = 0;
        state.phase = PHASES.OUT_OF_BOUNDS;
        m.stopReason = STOP_REASONS.OUT_GOAL_LINE;
        m.freezeTimer = mc.freezeSeconds;
        m.deadBall = 1;
        m.live = 0;
        m.clockRunning = 0;
        m.banner = BANNERS.GOAL_KICK;
        m.bannerTimer = 2.0;
        emit(state, EVENT_TYPES.WHISTLE, STOP_REASONS.OUT_GOAL_LINE, 0, 0, 0, -1, -1);
        return;
      }

      m.clockRunning = 0;
      m.deadBall = 1;
      m.live = 0;
      m.takerIndex = -1;
      m.celebrateTimer = mc.celebrateSeconds;
      m.timeScale = mc.goalSlowMoScale;
      m.stoppageAccum += mc.stoppage.perGoal;
      m.banner = BANNERS.GOAL;
      m.bannerTimer = 2.5;
      m.phaseSeconds = 0;

      // Credit scoring team player (never conceding GK on deflection/own-goal)
      let scorer =
        b.lastTouchPlayer >= 0 && b.lastTouchPlayer < p.count && p.team[b.lastTouchPlayer] === scoringTeam
          ? b.lastTouchPlayer
          : -1;
      if (scorer < 0) {
        let bestD = Infinity;
        for (let i = 0; i < p.count; i++) {
          if (p.active[i] === 0 || p.team[i] !== scoringTeam || p.role[i] === ROLES.GK) continue;
          const d = Math.hypot(p.pos[i * 3] - b.pos[0], p.pos[i * 3 + 2] - b.pos[2]);
          if (d < bestD) {
            bestD = d;
            scorer = i;
          }
        }
      }
      p.restartRole.fill(0);
      if (scorer >= 0) {
        p.restartRole[scorer] = 5;
      }
      for (let gkIdx = 0; gkIdx < 2; gkIdx++) {
        const gk = gkIdx === 0 ? 0 : 11;
        p.gkState[gk] = GK_STATES.SET;
        p.gkPlannedSave[gk] = 0;
        p.jumpState[gk] = 0;
        p.jumpY[gk] = 0;
        p.jumpVy[gk] = 0;
        p.vel[gk * 3] = 0;
        p.vel[gk * 3 + 2] = 0;
        p.speed[gk] = 0;
      }

      if (m.goalCount + 3 <= m.goalLog.length) {
        m.goalLog[m.goalCount++] = scorer;
        m.goalLog[m.goalCount++] = scoringTeam;
        m.goalLog[m.goalCount++] = Math.floor(state.clock.gameSeconds / 60);
      }
      return;
    }

    m.celebrateTimer = Math.max(0, m.celebrateTimer - dt);
    const skipPressed =
      m.phaseSeconds >= mc.celebrateSkipAfter && (state.inputs.pressed[0] & SKIP_BTN_MASK) !== 0;
    if (m.celebrateTimer <= 0 || skipPressed) {
      m.celebrateTimer = 0;
      m.timeScale = 1;
      const concededSide = b.lastGoalSide > 0 ? 'B' : 'A';
      const concedingTeam = teamDefendingSide(state, concededSide);
      setupKickoff(state, concedingTeam, tuning, geometry);
      m.phaseSeconds = 0;
    }
    return;
  }

  // 6) HALF_TIME
  if (state.phase === PHASES.HALF_TIME) {
    m.celebrateTimer = Math.max(0, m.celebrateTimer - dt);
    const skipPressed =
      m.phaseSeconds >= mc.celebrateSkipAfter && (state.inputs.pressed[0] & SKIP_BTN_MASK) !== 0;
    if (m.celebrateTimer <= 0 || skipPressed) {
      m.celebrateTimer = 0;
      m.flip = 1 - m.flip;
      m.half = 2;
      m.halfEnded = 0;
      m.stoppageAccum = 0;
      m.stoppageAdded = 0;
      m.noThreatTimer = 0;
      setupKickoff(state, 1 - m.kickoffTeam, tuning, geometry);
      m.phaseSeconds = 0;
    }
    return;
  }

  // 7) FULL_TIME
  if (state.phase === PHASES.FULL_TIME) {
    m.deadBall = 1;
    m.clockRunning = 0;
    m.takerIndex = -1;
    return;
  }

  // 8) OPEN_PLAY (and live PENALTY rebound): offside -> fouls -> out of play -> half/full time
  if (stepOffside(state, tuning, geometry)) {
    m.phaseSeconds = 0;
    return;
  }

  if (stepFoulRules(state, dt, tuning, geometry)) {
    m.phaseSeconds = 0;
    return;
  }

  // Out-of-play check (only if not goal-latched)
  if (
    b.goalLatched === 0 &&
    classifyOut(
      b.pos[0],
      b.pos[2],
      tuning.ball.radius,
      b.lastTouchTeam,
      b.possessor >= 0 ? p.team[b.possessor] : -1,
      geometry,
      m.flip,
      mc.goalKick.ballXFromLine,
      _outInfo
    )
  ) {
    const oldPhase = state.phase;
    state.phase = PHASES.OUT_OF_BOUNDS;
    m.takerIndex = -1;
    m.restartKind = _outInfo.kind;
    m.restartTeam = _outInfo.team;
    m.restartX = _outInfo.x;
    m.restartZ = _outInfo.z;
    m.lastOut.x = _outInfo.x;
    m.lastOut.z = _outInfo.z;
    m.lastOut.kind = _outInfo.kind;
    m.stopReason =
      _outInfo.kind === RESTART_KINDS.THROW_IN ? STOP_REASONS.OUT_TOUCH : STOP_REASONS.OUT_GOAL_LINE;
    m.indirect = 0;
    m.indirectTouches = 0;
    m.deadBall = 1;
    m.live = 0;
    m.clockRunning = 0;
    m.freezeTimer = mc.freezeSeconds;
    m.banner =
      _outInfo.kind === RESTART_KINDS.THROW_IN
        ? BANNERS.THROW_IN
        : _outInfo.kind === RESTART_KINDS.GOAL_KICK
          ? BANNERS.GOAL_KICK
          : BANNERS.CORNER;
    m.bannerTimer = 2.0;
    m.phaseSeconds = 0;

    b.possessor = -1;
    b.vel.fill(0);
    b.angVel.fill(0);
    b.sleeping = 1;
    b.pos[0] = _outInfo.x;
    b.pos[1] = tuning.ball.radius;
    b.pos[2] = _outInfo.z;

    emit(state, EVENT_TYPES.OUT_OF_PLAY, _outInfo.x, _outInfo.z, _outInfo.kind, 0, b.lastTouchTeam, -1);
    emit(state, EVENT_TYPES.WHISTLE, m.stopReason, 0, 0, 0, -1, -1);
    emit(state, EVENT_TYPES.PHASE_CHANGED, 0, 0, _outInfo.kind, 0, oldPhase === PHASES.OPEN_PLAY ? 1 : 0, 0);
    return;
  }

  // Half-time / Full-time check
  const baseThreshold = m.half * mc.halfGameSeconds;
  if (state.clock.gameSeconds >= baseThreshold && m.stoppageAdded === 0 && m.stoppageAccum > 0) {
    m.stoppageAdded = computeStoppageMinutes(m.stoppageAccum, mc.stoppage.maxMinutes);
  }
  const endThreshold = baseThreshold + m.stoppageAdded * 60;
  if (
    state.clock.gameSeconds >= endThreshold &&
    (m.deadBall === 1 || m.noThreatTimer >= mc.htFtNoThreatSeconds)
  ) {
    m.clockRunning = 0;
    m.deadBall = 1;
    m.live = 0;
    m.takerIndex = -1;
    m.phaseSeconds = 0;
    b.possessor = -1;
    p.actionState.fill(0);
    p.tackleState.fill(0);
    p.intentX.fill(0);
    p.intentZ.fill(0);
    p.speedCap.fill(0);
    p.restartRole.fill(0);
    if (m.half === 1) {
      state.phase = PHASES.HALF_TIME;
      m.stopReason = STOP_REASONS.HALF_TIME;
      m.celebrateTimer = 3.0;
      m.banner = BANNERS.HALF_TIME;
      m.bannerTimer = 3.0;
      emit(state, EVENT_TYPES.HALF_ENDED, 0, 0, 0, 0, -1, -1);
    } else {
      state.phase = PHASES.FULL_TIME;
      m.stopReason = STOP_REASONS.FULL_TIME;
      m.banner = BANNERS.FULL_TIME;
      m.bannerTimer = 5.0;
      emit(state, EVENT_TYPES.MATCH_ENDED, 0, 0, 0, 0, -1, -1);
    }
    emit(state, EVENT_TYPES.WHISTLE, m.stopReason, 0, 0, 0, -1, -1);
  }
}
