// @ts-check
import { emit, EVENT_TYPES } from './events.js';
import { PHASES } from './state.js';
import { teamDefendingSide } from './sides.js';
import {
  sweepBallAgainstGoals,
  resolveGoalPostHit,
  applyNetPocket,
} from './goalColliders.js';

// Preallocated module-level scratch objects (zero per-tick allocations)
/** @type {import('./goalColliders.js').GoalSweepHit} */
const _sweepHit = {
  hit: false,
  t: 0,
  nx: 0,
  ny: 0,
  nz: 0,
  colliderIndex: -1,
  isCrossbar: false,
  postX: 0,
  postZ: 0,
};

const _posVec = { x: 0, y: 0, z: 0 };
const _airAccel = { x: 0, y: 0, z: 0 };

/**
 * Pure rolling deceleration magnitude (m/s^2) matching the integrator's ground rolling law
 * including the 0.6 thin-shell rotational inertia factor.
 * @param {number} speed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @returns {number}
 */
export function rollingDecelAt(speed, tuning) {
  const cfg = tuning.ball;
  return 0.6 * (cfg.rollLinearDecel + cfg.rollExpDecay * speed);
}

/**
 * Compute airborne acceleration (gravity + quadratic drag + clamped spin-ratio Magnus).
 * Allocation-free.
 * @param {Float64Array | { [n: number]: number }} vel
 * @param {Float64Array | { [n: number]: number }} angVel
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {{ x: number, y: number, z: number }} out
 */
export function computeAirAccel(vel, angVel, tuning, out) {
  const cfg = tuning.ball;
  const r = cfg.radius;
  const vx = vel[0];
  const vy = vel[1];
  const vz = vel[2];
  const speed = Math.hypot(vx, vy, vz);

  let ax = -cfg.dragK * speed * vx;
  let ay = -cfg.gravity - cfg.dragK * speed * vy;
  let az = -cfg.dragK * speed * vz;

  const wx = angVel[0];
  const wy = angVel[1];
  const wz = angVel[2];
  const wMag = Math.hypot(wx, wy, wz);
  if (wMag >= 1e-6 && speed >= 1e-6) {
    const wHatX = wx / wMag;
    const wHatY = wy / wMag;
    const wHatZ = wz / wMag;
    const vHatX = vx / speed;
    const vHatY = vy / speed;
    const vHatZ = vz / speed;

    const cx = wHatY * vHatZ - wHatZ * vHatY;
    const cy = wHatZ * vHatX - wHatX * vHatZ;
    const cz = wHatX * vHatY - wHatY * vHatX;

    const lateMult =
      cfg.magnusLateMult > 1.0
        ? 1.0 + (cfg.magnusLateMult - 1.0) * Math.max(0, 1 - speed / 30)
        : 1.0;
    const magAccel =
      cfg.magnusK *
      lateMult *
      ((wMag * r * speed) / (speed + cfg.magnusSpeedOffset));

    let mx = magAccel * cx;
    let my = magAccel * cy;
    let mz = magAccel * cz;
    const mLen = Math.hypot(mx, my, mz);
    if (mLen > cfg.magnusMaxAccel) {
      const clampScale = cfg.magnusMaxAccel / mLen;
      mx *= clampScale;
      my *= clampScale;
      mz *= clampScale;
    }
    ax += mx;
    ay += my;
    az += mz;
  }

  out.x = ax;
  out.y = ay;
  out.z = az;
}

/**
 * Integrate ball quaternion orientation from world-space angular velocity over dt.
 * dq = 0.5 * dt * quatMul([wx, wy, wz, 0], quat); q = normalize(q + dq).
 * @param {Float64Array} quat
 * @param {Float64Array} angVel
 * @param {number} dt
 */
function integrateOrientation(quat, angVel, dt) {
  const wx = angVel[0];
  const wy = angVel[1];
  const wz = angVel[2];
  if (wx === 0 && wy === 0 && wz === 0) return;

  const qx = quat[0];
  const qy = quat[1];
  const qz = quat[2];
  const qw = quat[3];

  // quatMul([wx, wy, wz, 0], [qx, qy, qz, qw]) // spec 2.2
  const dx = 0.5 * dt * (wx * qw + wy * qz - wz * qy);
  const dy = 0.5 * dt * (wy * qw + wz * qx - wx * qz);
  const dz = 0.5 * dt * (wz * qw + wx * qy - wy * qx);
  const dw = 0.5 * dt * (-wx * qx - wy * qy - wz * qz);

  const nx = qx + dx;
  const ny = qy + dy;
  const nz = qz + dz;
  const nw = qw + dw;
  const len = Math.hypot(nx, ny, nz, nw) || 1;

  quat[0] = nx / len;
  quat[1] = ny / len;
  quat[2] = nz / len;
  quat[3] = nw / len;
}

/**
 * Advance ball physics by `dt` seconds with optional CCD substepping.
 * Zero heap allocations.
 * @param {import('./state.js').MatchState} state
 * @param {number} dt
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function stepBall(state, dt, tuning, geometry) {
  const b = state.ball;
  const cfg = tuning.ball;

  if (b.sleeping === 1) {
    if (b.bounceCooldown > 0) {
      b.bounceCooldown = Math.max(0, b.bounceCooldown - dt);
    }
    return;
  }

  const r = cfg.radius;
  const g = cfg.gravity;
  const pos = b.pos;
  const vel = b.vel;
  const angVel = b.angVel;

  const entrySpeed = Math.hypot(vel[0], vel[1], vel[2]);
  const substeps =
    entrySpeed > cfg.ccdSubstepSpeed && Math.abs(pos[0]) > geometry.halfLength - 3 ? 2 : 1;
  const subDt = dt / substeps;

  for (let sIdx = 0; sIdx < substeps; sIdx++) {
    // a) Airborne vs b) Ground
    if (b.contact === 0) {
      b.flightTime += subDt;
      computeAirAccel(vel, angVel, tuning, _airAccel);
      if (b.knuckleAmp > 0) {
        const hSpd = Math.hypot(vel[0], vel[2]);
        if (hSpd > 1e-4) {
          const aLat =
            b.knuckleAmp *
            Math.sin(2 * Math.PI * b.knuckleFreq * b.flightTime + b.knucklePhase);
          _airAccel.x += (-vel[2] / hSpd) * aLat;
          _airAccel.z += (vel[0] / hSpd) * aLat;
        }
      }

      // Semi-implicit Euler // spec 2.1
      vel[0] += _airAccel.x * subDt;
      vel[1] += _airAccel.y * subDt;
      vel[2] += _airAccel.z * subDt;

      // Spin decay in air // spec 2.1
      const spinDecay = Math.exp(-cfg.spinDecayAir * subDt);
      angVel[0] *= spinDecay;
      angVel[1] *= spinDecay;
      angVel[2] *= spinDecay;
    } else {
      // On ground: locked on turf, y = r, vy = 0 (no air drag) // spec 2.2
      pos[1] = r;
      b.knuckleAmp = 0;
      vel[1] = 0;

      // Continuous Coulomb slip friction against turf // spec 9.1.2
      const vcx = vel[0] + angVel[2] * r;
      const vcz = vel[2] - angVel[0] * r;
      const slip = Math.hypot(vcx, vcz);
      if (slip > 1e-9) {
        const jt = Math.min(cfg.muGrass * g * subDt, 0.4 * slip);
        const dirX = -vcx / slip;
        const dirZ = -vcz / slip;
        vel[0] += jt * dirX;
        vel[2] += jt * dirZ;
        angVel[0] += (1.5 / r) * -dirZ * jt;
        angVel[2] += (1.5 / r) * dirX * jt;
      }

      // Rolling resistance on horizontal speed // spec 2.2
      const horizSpeed = Math.hypot(vel[0], vel[2]);
      if (horizSpeed > 1e-9) {
        const sNew = Math.max(
          0,
          horizSpeed - (cfg.rollLinearDecel + cfg.rollExpDecay * horizSpeed) * subDt
        );
        const scale = sNew / horizSpeed;
        vel[0] *= scale;
        vel[2] *= scale;
      } else {
        vel[0] = 0;
        vel[2] = 0;
      }

      // Vertical spin decay // spec 2.2
      angVel[1] *= Math.exp(-cfg.spinYDecayGround * subDt);

      // Sleep check // spec 2.2
      if (
        Math.hypot(vel[0], vel[2]) < cfg.restSpeed &&
        Math.hypot(angVel[0], angVel[1], angVel[2]) < cfg.restSpin
      ) {
        vel[0] = 0;
        vel[1] = 0;
        vel[2] = 0;
        angVel[0] = 0;
        angVel[1] = 0;
        angVel[2] = 0;
        b.sleeping = 1;
        break;
      }
    }

    // c) Collisions and contacts (swept)
    // 1. Goal posts / crossbar swept CCD
    if (sweepBallAgainstGoals(pos, vel, subDt, r, geometry, cfg, _sweepHit)) {
      const tHit = _sweepHit.t;
      pos[0] += vel[0] * tHit;
      pos[1] += vel[1] * tHit;
      pos[2] += vel[2] * tHit;

      resolveGoalPostHit(state, _sweepHit, cfg);

      const remDt = subDt - tHit;
      if (remDt > 1e-9) {
        if (sweepBallAgainstGoals(pos, vel, remDt, r, geometry, cfg, _sweepHit)) {
          const t2 = _sweepHit.t;
          pos[0] += vel[0] * t2;
          pos[1] += vel[1] * t2;
          pos[2] += vel[2] * t2;
          // Clamp at second contact and zero inward normal velocity
          const vn2 = vel[0] * _sweepHit.nx + vel[1] * _sweepHit.ny + vel[2] * _sweepHit.nz;
          if (vn2 < 0) {
            vel[0] -= vn2 * _sweepHit.nx;
            vel[1] -= vn2 * _sweepHit.ny;
            vel[2] -= vn2 * _sweepHit.nz;
          }
          const rem2 = remDt - t2;
          pos[0] += vel[0] * rem2;
          pos[1] += vel[1] * rem2;
          pos[2] += vel[2] * rem2;
        } else {
          pos[0] += vel[0] * remDt;
          pos[1] += vel[1] * remDt;
          pos[2] += vel[2] * remDt;
        }
      }
    } else {
      pos[0] += vel[0] * subDt;
      pos[1] += vel[1] * subDt;
      pos[2] += vel[2] * subDt;
    }

    // 2. Ground collision
    if (pos[1] < r) {
      pos[1] = r;
      b.knuckleAmp = 0;
      if (vel[1] < 0) {
        const impactVy = -vel[1];
        if (b.bounceCooldown > 0) {
          // Resting contact // spec 9.1.1
          vel[1] = 0;
          b.contact = 1;
        } else {
          // Speed-dependent restitution // spec 2.2
          const e =
            impactVy > cfg.restitutionLowSpeed
              ? cfg.restitutionGround
              : cfg.restitutionLow +
                (cfg.restitutionGround - cfg.restitutionLow) *
                  (impactVy / cfg.restitutionLowSpeed);
          const vyPrime = impactVy * e;
          const jn = (1 + e) * impactVy;

          // Tangential slip friction at impact // spec 9.1.2
          const vcx = vel[0] + angVel[2] * r;
          const vcz = vel[2] - angVel[0] * r;
          const slip = Math.hypot(vcx, vcz);
          if (slip > 1e-9) {
            const jt = Math.min(cfg.muGrass * jn, 0.4 * slip);
            const dirX = -vcx / slip;
            const dirZ = -vcz / slip;
            vel[0] += jt * dirX;
            vel[2] += jt * dirZ;
            angVel[0] += (1.5 / r) * -dirZ * jt;
            angVel[2] += (1.5 / r) * dirX * jt;
          }

          if (vyPrime < cfg.lockVy) {
            vel[1] = 0;
            b.contact = 1;
            b.bounceCooldown = cfg.bounceCooldown;
          } else {
            vel[1] = vyPrime;
            b.contact = 0;
            b.bounceCount++;
            emit(
              state,
              EVENT_TYPES.BALL_BOUNCED,
              impactVy,
              Math.hypot(vel[0], vel[2]),
              pos[0],
              pos[2]
            );
          }
        }
      } else {
        vel[1] = 0;
        b.contact = 1;
      }
    }

    // 3. Net pocket
    applyNetPocket(state, subDt, r, geometry, cfg);

    // 4. World limit
    if (Math.abs(pos[0]) > cfg.outOfWorldX || Math.abs(pos[2]) > cfg.outOfWorldZ) {
      vel[0] = 0;
      vel[1] = 0;
      vel[2] = 0;
      angVel[0] = 0;
      angVel[1] = 0;
      angVel[2] = 0;
      b.sleeping = 1;
      break;
    }

    // d) Bounce cooldown decay
    if (b.bounceCooldown > 0) {
      b.bounceCooldown = Math.max(0, b.bounceCooldown - subDt);
    }

    // e) Orientation integration // spec 2.2
    integrateOrientation(b.quat, angVel, subDt);

    // f) Goal latch // spec 9.1.5
    _posVec.x = pos[0];
    _posVec.y = pos[1];
    _posVec.z = pos[2];
    if (b.goalLatched === 0 && geometry.isGoal(_posVec, r)) {
      b.goalLatched = 1;
      b.lastGoalSide = Math.sign(pos[0]);
      state.phase = PHASES.GOAL_SCORED;
      const concededSide = pos[0] > 0 ? 'B' : 'A';
      const scoringTeam = 1 - teamDefendingSide(state, concededSide);
      if (scoringTeam === 0) {
        state.score.A++;
      } else {
        state.score.B++;
      }
      emit(
        state,
        EVENT_TYPES.GOAL_SCORED,
        Math.hypot(vel[0], vel[1], vel[2]),
        0,
        0,
        0,
        b.lastTouchPlayer,
        scoringTeam
      );
    }
  }
}
