// @ts-check
import { emit, EVENT_TYPES } from './events.js';
import { recordKickOffside } from './offside.js';

/**
 * Apply an instantaneous kick to the ball with velocity and spin (zero allocation).
 * @param {import('./state.js').MatchState} state
 * @param {number} speed
 * @param {number} elevationDeg
 * @param {number} azimuthDeg
 * @param {number} backspinRadS
 * @param {number} curveRadS
 * @param {number} team
 * @param {number} player
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function applyKick(
  state,
  speed,
  elevationDeg,
  azimuthDeg,
  backspinRadS,
  curveRadS,
  team,
  player,
  tuning
) {
  const elRad = (elevationDeg * Math.PI) / 180;
  const azRad = (azimuthDeg * Math.PI) / 180;

  const cosEl = Math.cos(elRad);
  const sinEl = Math.sin(elRad);
  const cosAz = Math.cos(azRad);
  const sinAz = Math.sin(azRad);

  const b = state.ball;

  // Launch direction: az=0 -> +x, az=+90 deg -> +z
  b.vel[0] = speed * cosAz * cosEl;
  b.vel[1] = speed * sinEl;
  b.vel[2] = speed * sinAz * cosEl;

  // topspinAxis = cross(y_hat, d_h) = (sin(az), 0, -cos(az))
  // angVel = -backspinRadS * topspinAxis + curveRadS * (-y_hat)
  b.angVel[0] = -backspinRadS * sinAz;
  b.angVel[1] = -curveRadS;
  b.angVel[2] = backspinRadS * cosAz;

  b.contact = 0;
  if (b.pos[1] < tuning.ball.radius + 0.001) {
    b.pos[1] = tuning.ball.radius + 0.001;
  }
  b.prevPos.set(b.pos);

  b.sleeping = 0;
  b.bounceCount = 0;
  b.bounceCooldown = 0;
  b.flightTime = 0;
  b.knuckleAmp = 0;
  b.knuckleFreq = 0;
  b.knucklePhase = 0;
  b.goalLatched = 0;
  b.lastGoalSide = 0;
  b.netStretch = 0;
  b.lastTouchTeam = team;
  b.lastTouchPlayer = player;

  emit(state, EVENT_TYPES.BALL_KICKED, speed, elevationDeg, azimuthDeg, 0, player);
  recordKickOffside(state, team, player, tuning);
}
