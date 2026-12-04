// @ts-check
import { RESTART_KINDS } from './state.js';

/**
 * Clamp `v` to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Compute match clock speedup ratio R = (2 * halfGameSeconds) / (realMinutes * 60).
 * @param {number} halfGameSeconds
 * @param {number} realMinutes
 * @returns {number}
 */
export function computeClockRatio(halfGameSeconds, realMinutes) {
  return (2 * halfGameSeconds) / Math.max(1e-6, realMinutes * 60);
}

/**
 * Compute announced stoppage minutes capped at `maxMinutes`.
 * @param {number} stoppageAccumSeconds
 * @param {number} maxMinutes
 * @returns {number}
 */
export function computeStoppageMinutes(stoppageAccumSeconds, maxMinutes) {
  if (stoppageAccumSeconds <= 0) return 0;
  return Math.min(maxMinutes, Math.ceil(stoppageAccumSeconds / 60));
}

/**
 * True if ball X is in either final third.
 * @param {number} ballX
 * @param {number} halfLength
 * @param {number} finalThirdFrac
 * @returns {boolean}
 */
export function isInFinalThird(ballX, halfLength, finalThirdFrac) {
  return Math.abs(ballX) >= halfLength * (1 - finalThirdFrac);
}

/**
 * Clamp a restart spot inside the pitch by `inset`.
 * @param {number} x
 * @param {number} z
 * @param {number} inset
 * @param {{ halfLength: number, halfWidth: number }} geometry
 * @param {{ x: number, z: number }} out
 */
export function clampRestartSpot(x, z, inset, geometry, out) {
  out.x = clamp(x, -geometry.halfLength + inset, geometry.halfLength - inset);
  out.z = clamp(z, -geometry.halfWidth + inset, geometry.halfWidth - inset);
}

/**
 * Classify ball out-of-play (whole ball past touchline or goal line).
 * Zero allocations (writes into `out`).
 * @param {number} bx
 * @param {number} bz
 * @param {number} ballRadius
 * @param {number} lastTouchTeam
 * @param {number} lastPossTeam
 * @param {{ halfLength: number, halfWidth: number }} geometry
 * @param {number} flip
 * @param {number} goalKickOffset
 * @param {{ kind: number, team: number, x: number, z: number }} out
 * @returns {boolean} true if out of play
 */
export function classifyOut(
  bx,
  bz,
  ballRadius,
  lastTouchTeam,
  lastPossTeam,
  geometry,
  flip,
  goalKickOffset,
  out
) {
  const outTouch = Math.abs(bz) - ballRadius > geometry.halfWidth;
  const outGoal = Math.abs(bx) - ballRadius > geometry.halfLength;
  if (!outTouch && !outGoal) {
    out.kind = RESTART_KINDS.NONE;
    return false;
  }

  let toucher = lastTouchTeam;
  if (toucher !== 0 && toucher !== 1) {
    toucher = lastPossTeam === 0 || lastPossTeam === 1 ? lastPossTeam : -1;
  }

  if (outGoal) {
    const endSide = bx > 0 ? 'B' : 'A';
    const defendingTeam = flip === 1 ? (endSide === 'A' ? 1 : 0) : endSide === 'A' ? 0 : 1;
    const signX = bx > 0 ? 1 : -1;
    if (toucher === defendingTeam) {
      out.kind = RESTART_KINDS.CORNER;
      out.team = 1 - defendingTeam;
      out.x = signX * geometry.halfLength;
      out.z = (bz >= 0 ? 1 : -1) * geometry.halfWidth;
    } else {
      out.kind = RESTART_KINDS.GOAL_KICK;
      out.team = defendingTeam;
      out.x = signX * (geometry.halfLength - goalKickOffset);
      out.z = 0;
    }
    return true;
  }

  // Touchline
  const signZ = bz > 0 ? 1 : -1;
  let restartTeam = 0;
  if (toucher === 0 || toucher === 1) {
    restartTeam = 1 - toucher;
  } else {
    const endSide = bx > 0 ? 'B' : 'A';
    restartTeam = flip === 1 ? (endSide === 'A' ? 1 : 0) : endSide === 'A' ? 0 : 1;
  }
  out.kind = RESTART_KINDS.THROW_IN;
  out.team = restartTeam;
  out.x = clamp(bx, -geometry.halfLength + 1.0, geometry.halfLength - 1.0);
  out.z = signZ * geometry.halfWidth;
  return true;
}

/**
 * Determine free-kick wall player count by distance and lateral offset.
 * @param {number} distToGoal
 * @param {number} absZ
 * @param {{ farDist: number, nearDist: number, centralZ: number, wallFar: number, wallMid: number, wallNear: number }} fkCfg
 * @returns {number}
 */
export function computeWallSize(distToGoal, absZ, fkCfg) {
  if (distToGoal >= 38) return 0;
  if (distToGoal > fkCfg.farDist) return fkCfg.wallFar;
  if (distToGoal < fkCfg.nearDist && absZ < fkCfg.centralZ) return fkCfg.wallNear;
  return fkCfg.wallMid;
}

/**
 * True if `(x, z)` is inside the penalty area of geometry `defendSide` ('A' or 'B').
 * @param {number} x
 * @param {number} z
 * @param {'A' | 'B'} defendSide
 * @param {{ halfLength: number, penaltyAreaLength: number, penaltyAreaWidth: number }} geometry
 * @returns {boolean}
 */
export function isInsideDefendingPenaltyBox(x, z, defendSide, geometry) {
  if (Math.abs(z) > geometry.penaltyAreaWidth * 0.5) return false;
  if (defendSide === 'A') {
    return x >= -geometry.halfLength && x <= -geometry.halfLength + geometry.penaltyAreaLength;
  }
  return x <= geometry.halfLength && x >= geometry.halfLength - geometry.penaltyAreaLength;
}

/**
 * Real-rule offside position predicate (strictly greater: level = onside).
 * @param {number} uPlayer - player coordinate along team's attack direction
 * @param {number} ballU - ball coordinate along team's attack direction
 * @param {number} secondLastU - second-largest opponent coordinate along team's attack direction
 * @returns {boolean}
 */
export function isOffsidePosition(uPlayer, ballU, secondLastU) {
  return uPlayer > 0 && uPlayer > ballU && uPlayer > secondLastU;
}
