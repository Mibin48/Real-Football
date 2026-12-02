// @ts-check
import formationsData from '../config/formations.json' with { type: 'json' };

/** @readonly */
export const ROLES = Object.freeze({
  GK: 0,
  CB: 1,
  FB: 2,
  CM: 3,
  WM: 4,
  ST: 5,
});

/**
 * Write formation world positions and role ids into preallocated typed arrays (zero allocation).
 * Side 'B' is the exact point-reflection mirror (-x, -z) of Side 'A'.
 * @param {keyof typeof formationsData} formationId
 * @param {'A' | 'B'} side
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 * @param {Float64Array} outPos
 * @param {Uint8Array} outRoles
 * @param {number} [playerOffset=0]
 */
export function getFormationPositions(
  formationId,
  side,
  geometry,
  outPos,
  outRoles,
  playerOffset = 0
) {
  const entries = formationsData[formationId];
  if (!entries) {
    throw new Error(`Unknown formation: ${String(formationId)}`);
  }
  const dir = geometry.getAttackDirection(side);
  for (let k = 0; k < entries.length; k++) {
    const entry = entries[k];
    const pIdx = playerOffset + k;
    const base = pIdx * 3;
    outPos[base] = entry.nx * geometry.halfLength * dir;
    outPos[base + 1] = 0;
    outPos[base + 2] = entry.nz * geometry.halfWidth * dir;
    outRoles[pIdx] = ROLES[/** @type {keyof typeof ROLES} */ (entry.role)];
  }
}
