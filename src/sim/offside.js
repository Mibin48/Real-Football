// @ts-check
import { PHASES, RESTART_KINDS, STOP_REASONS, BANNERS } from './state.js';
import { emit, EVENT_TYPES } from './events.js';
import { attackSign } from './sides.js';
import { isOffsidePosition, clampRestartSpot } from './matchMath.js';

const _spotOut = { x: 0, z: 0 };

/**
 * Snapshot offside state at the exact tick the ball leaves `kicker`'s foot (via applyKick).
 * Zero allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} team
 * @param {number} kicker
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} [geometry]
 */
export function recordKickOffside(state, team, kicker, tuning, geometry) {
  const m = state.match;
  if (!m || !m.enabled || !tuning.match.offside.enabled) return;

  const off = m.offside;
  if (off.exempt === 1) {
    off.exempt = 0;
    off.active = 0;
    off.mask.fill(0);
    return;
  }

  const halfLength = geometry ? geometry.halfLength : tuning.pitch.length * 0.5;
  const p = state.players;
  const sign = attackSign(state, team);
  const ballU = state.ball.pos[0] * sign;

  // Find second-largest u among active opponents (including opponent GK)
  let max1 = -Infinity;
  let max2 = -Infinity;
  let oppCount = 0;
  for (let i = 0; i < p.count; i++) {
    if (p.active[i] === 0 || p.team[i] === team) continue;
    oppCount++;
    const u = p.pos[i * 3] * sign;
    if (u > max1) {
      max2 = max1;
      max1 = u;
    } else if (u > max2) {
      max2 = u;
    }
  }
  const secondLastU = oppCount >= 2 ? max2 : halfLength;

  off.active = 1;
  off.team = team;
  off.tick = state.meta.tick;
  off.kicker = kicker;
  off.ballU = ballU;
  off.secondLastU = secondLastU;

  for (let i = 0; i < p.count; i++) {
    if (p.active[i] === 0 || p.team[i] !== team || i === kicker) {
      off.mask[i] = 0;
      off.uAtKick[i] = 0;
      continue;
    }
    const uP = p.pos[i * 3] * sign;
    off.uAtKick[i] = uP;
    off.mask[i] = isOffsidePosition(uP, ballU, secondLastU) ? 1 : 0;
  }
}

/**
 * Trigger an offside offence at `(px, pz)` for player `offender`.
 * @param {import('./state.js').MatchState} state
 * @param {number} offender
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
function triggerOffsideOffence(state, offender, tuning, geometry) {
  const m = state.match;
  const off = m.offside;
  const p = state.players;
  const px = p.pos[offender * 3];
  const pz = p.pos[offender * 3 + 2];

  // Cancel same-tick goal if it already latched before stepMatch ran
  if (state.ball.goalLatched === 1) {
    state.ball.goalLatched = 0;
    if (off.team === 0) state.score.A = Math.max(0, state.score.A - 1);
    else state.score.B = Math.max(0, state.score.B - 1);
  }

  clampRestartSpot(px, pz, tuning.match.freeKick.insetFromLine, geometry, _spotOut);
  const oldPhase = state.phase;
  state.phase = PHASES.OUT_OF_BOUNDS;
  m.stopReason = STOP_REASONS.OFFSIDE;
  m.restartKind = RESTART_KINDS.FREE_KICK;
  m.restartTeam = 1 - off.team;
  m.restartX = _spotOut.x;
  m.restartZ = _spotOut.z;
  m.indirect = 1;
  m.indirectTouches = 0;
  m.deadBall = 1;
  m.live = 0;
  m.clockRunning = 0;
  m.freezeTimer = tuning.match.freezeSeconds;
  m.banner = BANNERS.OFFSIDE;
  m.bannerTimer = 2.0;
  m.timeScale = 1;

  state.ball.possessor = -1;
  state.ball.vel.fill(0);
  state.ball.angVel.fill(0);
  state.ball.sleeping = 1;
  state.ball.pos[0] = _spotOut.x;
  state.ball.pos[1] = tuning.ball.radius;
  state.ball.pos[2] = _spotOut.z;

  emit(state, EVENT_TYPES.OFFSIDE_CALLED, off.uAtKick[offender], off.secondLastU, 0, 0, offender, off.kicker);
  emit(state, EVENT_TYPES.WHISTLE, STOP_REASONS.OFFSIDE, 0, 0, 0, offender, -1);
  emit(state, EVENT_TYPES.PHASE_CHANGED, 0, 0, RESTART_KINDS.FREE_KICK, 0, oldPhase === PHASES.OPEN_PLAY ? 1 : 0, 0);

  off.active = 0;
  off.mask.fill(0);
}

/**
 * Evaluate touch-based and interference-based offside offences during live play.
 * Zero allocations.
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @returns {boolean} true if offside offence was called
 */
export function stepOffside(state, tuning, geometry) {
  const m = state.match;
  if (!m.enabled || !tuning.match.offside.enabled) return false;
  const off = m.offside;
  if (off.active !== 1) return false;

  const b = state.ball;
  const p = state.players;

  // Check new ball touch since kick snapshot (ignore 1-2 tick post-kick kicker body graze)
  if (
    b.lastTouchTick > off.tick &&
    b.lastTouchPlayer >= 0 &&
    b.lastTouchPlayer < p.count &&
    !(b.lastTouchPlayer === off.kicker && b.lastTouchTick <= off.tick + 2)
  ) {
    const t = b.lastTouchPlayer;
    if (p.team[t] === off.team) {
      if (off.mask[t] === 1) {
        triggerOffsideOffence(state, t, tuning, geometry);
        return true;
      }
      // Teammate not offside-masked touched the ball -> clear offside
      off.active = 0;
      off.mask.fill(0);
      return false;
    } else {
      // Opponent touched/deflected -> clear offside
      off.active = 0;
      off.mask.fill(0);
      return false;
    }
  }

  // Interference check while ball is in flight
  if (tuning.match.offside.interfereEnabled && b.possessor === -1) {
    const bx = b.pos[0];
    const bz = b.pos[2];
    const rInf = tuning.match.offside.interfereRadius;
    const rOpp = tuning.match.offside.interfereOppRadius;

    let oppNear = false;
    for (let i = 0; i < p.count; i++) {
      if (p.active[i] === 0 || p.team[i] === off.team) continue;
      if (Math.hypot(p.pos[i * 3] - bx, p.pos[i * 3 + 2] - bz) < rOpp) {
        oppNear = true;
        break;
      }
    }

    if (!oppNear) {
      for (let i = 0; i < p.count; i++) {
        if (off.mask[i] !== 1 || p.active[i] === 0) continue;
        const dx = p.pos[i * 3] - bx;
        const dz = p.pos[i * 3 + 2] - bz;
        const dist = Math.hypot(dx, dz);
        if (dist <= rInf && b.vel[0] * dx + b.vel[2] * dz > 0) {
          triggerOffsideOffence(state, i, tuning, geometry);
          return true;
        }
      }
    }
  }

  return false;
}
