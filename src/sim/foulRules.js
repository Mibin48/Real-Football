// @ts-check
import {
  PHASES,
  RESTART_KINDS,
  STOP_REASONS,
  BANNERS,
  ROLES,
  TACKLE_STATES,
} from './state.js';
import { emit, EVENT_TYPES } from './events.js';
import { sideOfTeam } from './sides.js';
import { clampRestartSpot, isInsideDefendingPenaltyBox } from './matchMath.js';

const _spotOut = { x: 0, z: 0 };

/**
 * Award a free kick or penalty at `(x, z)` for `victimTeam` against `foulerTeam`.
 * @param {import('./state.js').MatchState} state
 * @param {number} victimTeam
 * @param {number} foulerTeam
 * @param {number} x
 * @param {number} z
 * @param {number} stopReason
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function awardFoulRestart(
  state,
  victimTeam,
  foulerTeam,
  x,
  z,
  stopReason,
  tuning,
  geometry
) {
  const m = state.match;
  const foulerDefendSide = sideOfTeam(state, foulerTeam);
  const isPen = isInsideDefendingPenaltyBox(x, z, foulerDefendSide, geometry);

  if (isPen) {
    const penSpot = geometry.getPenaltySpot(foulerDefendSide);
    m.restartKind = RESTART_KINDS.PENALTY;
    m.restartX = penSpot.x;
    m.restartZ = penSpot.z;
    m.banner = BANNERS.PENALTY;
  } else {
    clampRestartSpot(x, z, tuning.match.freeKick.insetFromLine, geometry, _spotOut);
    m.restartKind = RESTART_KINDS.FREE_KICK;
    m.restartX = _spotOut.x;
    m.restartZ = _spotOut.z;
    m.banner = BANNERS.FREE_KICK;
  }

  const oldPhase = state.phase;
  state.phase = PHASES.OUT_OF_BOUNDS;
  m.stopReason = stopReason;
  m.restartTeam = victimTeam;
  m.indirect = 0;
  m.indirectTouches = 0;
  m.deadBall = 1;
  m.live = 0;
  m.clockRunning = 0;
  m.freezeTimer = tuning.match.freezeSeconds;
  m.bannerTimer = 2.0;
  m.timeScale = 1;

  state.ball.possessor = -1;
  state.ball.vel.fill(0);
  state.ball.angVel.fill(0);
  state.ball.sleeping = 1;
  state.ball.pos[0] = m.restartX;
  state.ball.pos[1] = tuning.ball.radius;
  state.ball.pos[2] = m.restartZ;

  emit(state, EVENT_TYPES.WHISTLE, stopReason, 0, 0, 0, -1, -1);
  emit(state, EVENT_TYPES.PHASE_CHANGED, 0, 0, m.restartKind, 0, oldPhase === PHASES.OPEN_PLAY ? 1 : 0, 0);
}

/**
 * Send off an outfield player (park outside touchline, active = 0, reassign human slot if needed).
 * @param {import('./state.js').MatchState} state
 * @param {number} playerIdx
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
function sendOffPlayer(state, playerIdx, tuning, geometry) {
  const p = state.players;
  if (p.role[playerIdx] === ROLES.GK && tuning.match.fouls.keeperRedRecordedOnly) {
    return;
  }
  if (!tuning.match.fouls.redRemovesOutfield) return;

  p.active[playerIdx] = 0;
  p.tackleState[playerIdx] = TACKLE_STATES.NONE;
  p.vel[playerIdx * 3] = 0;
  p.vel[playerIdx * 3 + 1] = 0;
  p.vel[playerIdx * 3 + 2] = 0;
  p.speed[playerIdx] = 0;
  p.pos[playerIdx * 3] = (playerIdx % 11) * 2.0 - 10;
  p.pos[playerIdx * 3 + 1] = 0;
  p.pos[playerIdx * 3 + 2] = geometry.halfWidth + 8.0 + (p.team[playerIdx] === 1 ? 2.0 : 0);

  // Reassign human control if this player was controlled
  const slot = p.controlledBy[playerIdx];
  if (slot >= 0) {
    p.controlledBy[playerIdx] = -1;
    const team = p.team[playerIdx];
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] !== team) continue;
      const d = Math.hypot(p.pos[i * 3] - state.ball.pos[0], p.pos[i * 3 + 2] - state.ball.pos[2]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best >= 0) {
      p.controlledBy[best] = slot;
      emit(state, EVENT_TYPES.PLAYER_SWITCHED, 0, 0, 0, 0, best, playerIdx);
    }
  }

  state.match.stoppageAccum += tuning.match.stoppage.perRed;
  emit(state, EVENT_TYPES.PLAYER_SENT_OFF, 0, 0, 0, 0, playerIdx, -1);
}

/**
 * Process pending foul & advantage window at the end of a physics tick.
 * Zero allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @returns {boolean} true if play was stopped for a foul
 */
export function stepFoulRules(state, dt, tuning, geometry) {
  const m = state.match;
  if (!m.enabled || !tuning.match.fouls.enforce) return false;
  if (m.deadBall === 1) {
    m.pendingFoul.has = 0;
    return false;
  }

  const p = state.players;
  const b = state.ball;
  const adv = m.advantage;

  // 1) Step active advantage window
  if (adv.active === 1) {
    adv.timer = Math.max(0, adv.timer - dt);

    // Check if shot was fired by victim team during window
    const evItems = state.events.items;
    const evCount = state.events.count;
    for (let e = 0; e < evCount; e++) {
      const ev = evItems[e];
      if (ev.type === EVENT_TYPES.SHOT_KICKED && ev.i >= 0 && p.team[ev.i] === adv.team) {
        adv.shotOffTarget = 1;
      } else if (ev.type === EVENT_TYPES.GK_SAVE || ev.type === EVENT_TYPES.POST_HIT) {
        adv.shotOffTarget = 0;
      }
    }

    // Opponent gained possession -> recall
    if (b.possessor >= 0 && p.team[b.possessor] !== adv.team) {
      adv.active = 0;
      emit(state, EVENT_TYPES.ADVANTAGE_CANCELLED, 0, 0, 0, 0, -1, -1);
      awardFoulRestart(
        state,
        adv.team,
        1 - adv.team,
        adv.x,
        adv.z,
        STOP_REASONS.ADVANTAGE_RECALL,
        tuning,
        geometry
      );
      return true;
    }

    // Shot off target left play over goal line -> recall
    if (
      adv.shotOffTarget === 1 &&
      b.goalLatched === 0 &&
      Math.abs(b.pos[0]) - tuning.ball.radius > geometry.halfLength
    ) {
      adv.active = 0;
      adv.shotOffTarget = 0;
      emit(state, EVENT_TYPES.ADVANTAGE_CANCELLED, 1, 0, 0, 0, -1, -1);
      awardFoulRestart(
        state,
        adv.team,
        1 - adv.team,
        adv.x,
        adv.z,
        STOP_REASONS.ADVANTAGE_RECALL,
        tuning,
        geometry
      );
      return true;
    }

    if (b.goalLatched === 1 || adv.timer <= 0) {
      adv.active = 0;
      adv.shotOffTarget = 0;
      emit(state, EVENT_TYPES.ADVANTAGE_PLAYED, 0, 0, 0, 0, -1, -1);
    }
  }

  // 2) Process new pending foul
  const pf = m.pendingFoul;
  if (pf.has !== 1) return false;
  pf.has = 0;

  const fouler = pf.fouler;
  const victim = pf.victim;
  if (fouler < 0 || victim < 0) return false;

  const victimTeam = p.team[victim];
  const foulerTeam = p.team[fouler];

  // Apply stoppage & send-off for cards
  if (pf.card === 1) {
    m.stoppageAccum += tuning.match.stoppage.perCard;
    m.banner = BANNERS.YELLOW;
    m.bannerTimer = 2.0;
  } else if (pf.card >= 2) {
    m.banner = BANNERS.RED;
    m.bannerTimer = 2.0;
    sendOffPlayer(state, fouler, tuning, geometry);
  }

  // Check advantage eligibility
  const advCfg = tuning.match.advantage;
  const foulerDefendSide = sideOfTeam(state, foulerTeam);
  const inDefBox = isInsideDefendingPenaltyBox(pf.x, pf.z, foulerDefendSide, geometry);
  let victimHasBall = b.possessor >= 0 && p.team[b.possessor] === victimTeam;
  if (!victimHasBall && b.possessor === -1) {
    const dv = Math.hypot(p.pos[victim * 3] - b.pos[0], p.pos[victim * 3 + 2] - b.pos[2]);
    let minOpp = Infinity;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] === victimTeam) continue;
      const d = Math.hypot(p.pos[i * 3] - b.pos[0], p.pos[i * 3 + 2] - b.pos[2]);
      if (d < minOpp) minOpp = d;
    }
    if (dv < minOpp) victimHasBall = true;
  }

  if (
    advCfg.enabled &&
    victimHasBall &&
    pf.severity < advCfg.maxSeverity &&
    (!inDefBox || advCfg.inBoxEnabled)
  ) {
    adv.active = 1;
    adv.team = victimTeam;
    adv.timer = advCfg.seconds;
    adv.fouler = fouler;
    adv.victim = victim;
    adv.severity = pf.severity;
    adv.x = pf.x;
    adv.z = pf.z;
    adv.card = pf.card;
    adv.shotOffTarget = 0;
    if (pf.card === 0) {
      m.banner = BANNERS.ADVANTAGE;
      m.bannerTimer = 1.5;
    }
    return false;
  }

  awardFoulRestart(state, victimTeam, foulerTeam, pf.x, pf.z, STOP_REASONS.FOUL, tuning, geometry);
  return true;
}
