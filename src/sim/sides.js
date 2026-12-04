// @ts-check

/**
 * Pure team <-> pitch-geometry side helpers accounting for half-time `state.match.flip`.
 * Geometry side 'A' defends x = -halfLength and attacks +X; side 'B' defends x = +halfLength and attacks -X.
 *
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team - 0 (Team A) or 1 (Team B)
 * @returns {'A' | 'B'}
 */
export function sideOfTeam(state, team) {
  const flipped = state.match?.flip === 1;
  const isSideA = flipped ? team === 1 : team === 0;
  return isSideA ? 'A' : 'B';
}

/**
 * Attacking X direction (+1 or -1) for `team`.
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team
 * @returns {number}
 */
export function attackSign(state, team) {
  return sideOfTeam(state, team) === 'A' ? 1 : -1;
}

/**
 * Geometry side defended by `team` ('A' or 'B').
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team
 * @returns {'A' | 'B'}
 */
export function defendSideOf(state, team) {
  return sideOfTeam(state, team);
}

/**
 * Geometry side attacked by `team` ('B' or 'A').
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team
 * @returns {'A' | 'B'}
 */
export function attackSideOf(state, team) {
  return sideOfTeam(state, team) === 'A' ? 'B' : 'A';
}

/**
 * Goal-line X coordinate for `team` (defending or attacking goal).
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team
 * @param {boolean} defending
 * @param {{ halfLength: number }} geometry
 * @returns {number}
 */
export function goalXOfTeam(state, team, defending, geometry) {
  const sign = attackSign(state, team);
  return defending ? -sign * geometry.halfLength : sign * geometry.halfLength;
}

/**
 * Default attacking Y-rotation for `team` (rotY = +PI/2 faces +X, -PI/2 faces -X).
 * @param {{ match?: { flip?: number } }} state
 * @param {number} team
 * @returns {number}
 */
export function facingOfTeam(state, team) {
  return attackSign(state, team) > 0 ? Math.PI / 2 : -Math.PI / 2;
}

/**
 * Team index (0 or 1) that currently defends geometry `side` ('A' or 'B').
 * @param {{ match?: { flip?: number } }} state
 * @param {'A' | 'B'} side
 * @returns {0 | 1}
 */
export function teamDefendingSide(state, side) {
  const flipped = state.match?.flip === 1;
  if (side === 'A') return flipped ? 1 : 0;
  return flipped ? 0 : 1;
}
