// @ts-check

import { TACKLE_STATES } from './state.js';

/**
 * Recompute scalar speed and velocity heading from (vx, vz) for player `idx`.
 * Preserves old heading if speed < 0.05 m/s.
 * @param {import('./state.js').MatchState['players']} p
 * @param {number} idx
 */
function syncSpeedHeading(p, idx) {
  const vx = p.vel[idx * 3];
  const vz = p.vel[idx * 3 + 2];
  const spd = Math.hypot(vx, vz);
  p.speed[idx] = spd;
  if (spd >= 0.05) {
    p.heading[idx] = Math.atan2(vx, vz);
  }
}

/**
 * Soft capsule separation between players in fixed index order (zero allocation).
 * Runs 2 solver iterations per tick so dense packs stay below maxOverlap.
 * @param {import('./state.js').MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function resolvePlayerSeparation(state, tuning) {
  const p = state.players;
  const count = p.count;
  const pos = p.pos;
  const vel = p.vel;
  const cfg = tuning.player;

  const minDist = 2 * cfg.capsuleRadius;
  const sepFrac = cfg.separationFraction;
  const lossMin = cfg.collisionSpeedLossMinSpeed;
  const lossKeep = 1 - cfg.collisionSpeedLoss;

  for (let iter = 0; iter < 2; iter++) {
    for (let i = 0; i < count - 1; i++) {
      if (p.active[i] === 0) continue;
      const i3 = i * 3;
      const iProne =
        p.tackleState[i] === TACKLE_STATES.SLIDE ||
        p.tackleState[i] === TACKLE_STATES.GETUP ||
        p.tackleState[i] === TACKLE_STATES.FALL;
      for (let j = i + 1; j < count; j++) {
        if (p.active[j] === 0) continue;
        if (p.team[i] !== p.team[j]) {
          const jProne =
            p.tackleState[j] === TACKLE_STATES.SLIDE ||
            p.tackleState[j] === TACKLE_STATES.GETUP ||
            p.tackleState[j] === TACKLE_STATES.FALL;
          if (iProne || jProne) continue;
        }
        const j3 = j * 3;
        const dx = pos[j3] - pos[i3];
        if (Math.abs(dx) > minDist) continue;

        const dz = pos[j3 + 2] - pos[i3 + 2];
        const d = Math.hypot(dx, dz);
        const overlap = minDist - d;
        if (overlap <= 0) continue;

        let nx = 1;
        let nz = 0;
        if (d > 1e-6) {
          nx = dx / d;
          nz = dz / d;
        }

        // TODO: spec 4.6 strength weighting 40/60 -> 25/75
        const push = sepFrac * overlap * 0.5;
        pos[i3] -= nx * push;
        pos[i3 + 2] -= nz * push;
        pos[j3] += nx * push;
        pos[j3 + 2] += nz * push;

        const rvx = vel[j3] - vel[i3];
        const rvz = vel[j3 + 2] - vel[i3 + 2];
        const vn = rvx * nx + rvz * nz;

        if (vn < 0) {
          const relSpeed = -vn;
          const imp = 0.5 * vn;
          vel[i3] += imp * nx;
          vel[i3 + 2] += imp * nz;
          vel[j3] -= imp * nx;
          vel[j3 + 2] -= imp * nz;

          // spec 4.6; TODO: stumble on high-speed collisions
          if (relSpeed > lossMin) {
            vel[i3] *= lossKeep;
            vel[i3 + 2] *= lossKeep;
            vel[j3] *= lossKeep;
            vel[j3 + 2] *= lossKeep;
          }

          syncSpeedHeading(p, i);
          syncSpeedHeading(p, j);
        }
      }
    }
  }
}
