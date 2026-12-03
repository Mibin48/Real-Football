// @ts-check

/**
 * Pure ballistic serve helper: places the ball `distance` meters in front of `targetPlayer`
 * along their facing direction and launches it toward the player so it arrives at `arrivalHeight`
 * at approximately `speed` m/s.
 *
 * @note Uses a drag-free ballistic approximation (vy0 = (arrivalHeight - y0 + 0.5*g*t^2) / t).
 * Air drag in stepBall slightly slows the ball over distance, keeping arrival height within +/-0.25 m
 * for typical 10-20 m serves.
 *
 * @param {import('../sim/state.js').MatchState} state
 * @param {number} targetPlayer
 * @param {number} distance
 * @param {number} arrivalHeight
 * @param {number} speed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function serve(state, targetPlayer, distance, arrivalHeight, speed, tuning) {
  const p = state.players;
  const b = state.ball;
  const i3 = targetPlayer * 3;
  const px = p.pos[i3];
  const pz = p.pos[i3 + 2];
  const fx = Math.sin(p.rotY[targetPlayer]);
  const fz = Math.cos(p.rotY[targetPlayer]);

  const r = tuning.ball.radius;
  const g = tuning.ball.gravity;
  const dist = Math.max(0.5, distance);
  const spd = Math.max(0.5, speed);
  const t = dist / spd;

  const isGround = arrivalHeight <= 0.25;
  const y0 = isGround ? Math.max(r, arrivalHeight) : r;
  const vy0 = isGround ? 0 : (arrivalHeight - y0 + 0.5 * g * t * t) / t;

  const startX = px + fx * dist;
  const startZ = pz + fz * dist;

  b.pos[0] = startX;
  b.pos[1] = y0;
  b.pos[2] = startZ;
  b.prevPos[0] = startX;
  b.prevPos[1] = y0;
  b.prevPos[2] = startZ;

  b.vel[0] = -fx * spd;
  b.vel[1] = vy0;
  b.vel[2] = -fz * spd;
  b.angVel[0] = 0;
  b.angVel[1] = 0;
  b.angVel[2] = 0;

  b.contact = isGround ? 1 : 0;
  b.sleeping = 0;
  b.bounceCooldown = 0;
  b.goalLatched = 0;
  b.possessor = -1;
  b.possessionTime = 0;
  b.releaseTimer = 0;
}
