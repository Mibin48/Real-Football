// @ts-check

/**
 * @typedef {{ x: number, v: number }} Spring1D
 * @typedef {{ x: number, y: number, z: number }} Vec3
 * @typedef {{ b: number }} LookAheadBlendState
 */

/**
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact closed-form critically damped spring over dt.
 * Mutates `s` in-place (zero allocation).
 * @param {Spring1D} s
 * @param {number} target
 * @param {number} omega
 * @param {number} dt
 * @param {number} [maxSpeed=0]
 * @returns {Spring1D}
 */
export function stepSpring(s, target, omega, dt, maxSpeed = 0) {
  if (dt <= 0 || omega <= 0) {
    return s;
  }
  const dx = s.x - target;
  const exp = Math.exp(-omega * dt);
  const c1 = dx;
  const c2 = s.v + omega * dx;
  const c1PlusC2Dt = c1 + c2 * dt;

  s.x = target + c1PlusC2Dt * exp;
  s.v = (c2 - omega * c1PlusC2Dt) * exp;

  if (maxSpeed > 0 && Math.abs(s.v) > maxSpeed) {
    s.v = Math.sign(s.v) * maxSpeed;
  }
  return s;
}

/**
 * Step 3D position springs (X with omegaX, Y/Z with omegaYZ) with optional 3D speed cap.
 * @param {Spring1D} sx
 * @param {Spring1D} sy
 * @param {Spring1D} sz
 * @param {number} tx
 * @param {number} ty
 * @param {number} tz
 * @param {number} omegaX
 * @param {number} omegaYZ
 * @param {number} dt
 * @param {number} maxSpeed
 */
export function stepSpringVec3(sx, sy, sz, tx, ty, tz, omegaX, omegaYZ, dt, maxSpeed) {
  if (dt <= 0) {
    return;
  }
  stepSpring(sx, tx, omegaX, dt, 0);
  stepSpring(sy, ty, omegaYZ, dt, 0);
  stepSpring(sz, tz, omegaYZ, dt, 0);

  if (maxSpeed > 0) {
    const speed = Math.hypot(sx.v, sy.v, sz.v);
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      sx.v *= scale;
      sy.v *= scale;
      sz.v *= scale;
    }
  }
}

/**
 * Compute weighted camera focus point (y = 0) from anchor (ball or controlled player),
 * possessor, and local outfield centroid. Zero allocations; writes into `out`.
 * @param {{ x: number, y?: number, z: number }} anchorPos
 * @param {{ count: number, pos: Float64Array }} players
 * @param {number} lastTouchPlayer
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} _geometry
 * @param {{ centroidRadius: number }} cameraCfg
 * @param {Vec3} out
 * @param {'ball' | 'controlled'} [followMode='ball']
 * @returns {Vec3}
 */
export function computeFocus(
  anchorPos,
  players,
  lastTouchPlayer,
  _geometry,
  cameraCfg,
  out,
  followMode = 'ball'
) {
  let possX = anchorPos.x;
  let possZ = anchorPos.z;
  if (lastTouchPlayer >= 0 && lastTouchPlayer < players.count) {
    const pBase = lastTouchPlayer * 3;
    possX = players.pos[pBase];
    possZ = players.pos[pBase + 2];
  } else if (followMode === 'controlled') {
    possX = anchorPos.x;
    possZ = anchorPos.z;
  }

  let sumX = 0;
  let sumZ = 0;
  let qualCount = 0;
  const rLimit = cameraCfg.centroidRadius;
  const rLimitSq = rLimit * rLimit;

  for (let i = 0; i < players.count; i++) {
    // Exclude goalkeepers (indices 0 and 11)
    if (i === 0 || i === 11) continue;
    const base = i * 3;
    const px = players.pos[base];
    const pz = players.pos[base + 2];
    const dx = px - anchorPos.x;
    const dz = pz - anchorPos.z;
    if (dx * dx + dz * dz <= rLimitSq) {
      sumX += px;
      sumZ += pz;
      qualCount++;
    }
  }

  const centX = qualCount > 0 ? sumX / qualCount : anchorPos.x;
  const centZ = qualCount > 0 ? sumZ / qualCount : anchorPos.z;

  out.x = 0.65 * anchorPos.x + 0.20 * possX + 0.15 * centX;
  out.y = 0;
  out.z = 0.65 * anchorPos.z + 0.20 * possZ + 0.15 * centZ;
  return out;
}

/**
 * Apply circular deadzone leash around `tracked` toward `focus`.
 * @param {{ x: number, y?: number, z: number }} tracked
 * @param {{ x: number, y?: number, z: number }} focus
 * @param {number} deadRadius
 * @param {Vec3} out
 * @returns {Vec3}
 */
export function applyLeash(tracked, focus, deadRadius, out) {
  const dx = focus.x - tracked.x;
  const dz = focus.z - tracked.z;
  const d = Math.hypot(dx, dz);
  if (d <= deadRadius || d === 0) {
    out.x = tracked.x;
    out.y = tracked.y ?? 0;
    out.z = tracked.z;
    return out;
  }
  const scale = (d - deadRadius) / d;
  out.x = tracked.x + dx * scale;
  out.y = tracked.y ?? 0;
  out.z = tracked.z + dz * scale;
  return out;
}

/**
 * Compute smoothed look-ahead X offset based on possession direction, attack progress, and speed.
 * Mutates `blendState.b` in-place.
 * @param {{ ballPos: { x: number, z: number }, ballVel?: { x: number, z: number }, lastTouchTeam: number, possessorSpeedAlongAttack?: number }} ctx
 * @param {LookAheadBlendState} blendState
 * @param {number} dt
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {{ lookAheadMax: number, lookAheadFlipSeconds: number }} cameraCfg
 * @returns {number}
 */
export function computeLookAhead(ctx, blendState, dt, geometry, cameraCfg) {
  let attackDir = 0;
  let magnitude = 0;

  if (ctx.lastTouchTeam === 0 || ctx.lastTouchTeam === 1) {
    const side = ctx.lastTouchTeam === 0 ? 'A' : 'B';
    attackDir = geometry.getAttackDirection(side);
    const halfLength = geometry.halfLength;
    const attackProgress = clamp(
      (ctx.ballPos.x * attackDir - halfLength / 3) / ((halfLength * 2) / 3),
      0,
      1
    );

    const speedAlongAttack =
      ctx.possessorSpeedAlongAttack !== undefined && ctx.possessorSpeedAlongAttack !== 0
        ? ctx.possessorSpeedAlongAttack
        : ctx.ballVel
          ? ctx.ballVel.x * attackDir
          : 0;

    const rawMag =
      clamp(0.35 * speedAlongAttack + 4 * attackProgress, 0, cameraCfg.lookAheadMax) +
      (attackProgress > 0 ? 3 : 0);
    magnitude = clamp(rawMag, 0, cameraCfg.lookAheadMax);
  }

  if (dt > 0 && cameraCfg.lookAheadFlipSeconds > 0) {
    const step = dt / cameraCfg.lookAheadFlipSeconds;
    const diff = attackDir - blendState.b;
    if (Math.abs(diff) <= step) {
      blendState.b = attackDir;
    } else {
      blendState.b += Math.sign(diff) * step;
    }
  }

  return blendState.b * magnitude;
}

/**
 * Compute target camera distance D based on local player spread and ball speed.
 * @param {{ x: number, z: number }} ballPos
 * @param {number} ballSpeed
 * @param {{ count: number, pos: Float64Array }} players
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} _geometry
 * @param {{ baseDistance: number, minDistance: number, maxDistance: number, centroidRadius: number, fastBallSpeed: number, fastBallExtra: number }} cameraCfg
 * @returns {number}
 */
export function computeTargetDistance(ballPos, ballSpeed, players, _geometry, cameraCfg) {
  let d = cameraCfg.baseDistance;
  const spreadRadius = cameraCfg.centroidRadius + 5;
  const spreadRadiusSq = spreadRadius * spreadRadius;
  const closeRadiusSq = 10 * 10;

  let minX = Infinity;
  let maxX = -Infinity;
  let spreadCount = 0;
  let closeCount = 0;

  for (let i = 0; i < players.count; i++) {
    if (i === 0 || i === 11) continue;
    const base = i * 3;
    const px = players.pos[base];
    const pz = players.pos[base + 2];
    const dx = px - ballPos.x;
    const dz = pz - ballPos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq <= spreadRadiusSq) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      spreadCount++;
    }
    if (distSq <= closeRadiusSq) {
      closeCount++;
    }
  }

  if (spreadCount >= 2) {
    const spreadX = maxX - minX;
    d = clamp(
      cameraCfg.baseDistance + 0.6 * spreadX,
      cameraCfg.baseDistance,
      cameraCfg.maxDistance
    );
  }

  if (ballSpeed > cameraCfg.fastBallSpeed) {
    d = clamp(d + cameraCfg.fastBallExtra, cameraCfg.minDistance, cameraCfg.maxDistance);
  } else if (ballSpeed < 3 && closeCount < 3) {
    d = Math.max(cameraCfg.minDistance, d * 0.85);
  }

  return d;
}

/**
 * Clamp tracked point within pitch bounds + edgeMargin on X and halfWidth on Z.
 * @param {{ x: number, y?: number, z: number }} tracked
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {{ edgeMargin: number }} cameraCfg
 * @param {Vec3} out
 * @returns {Vec3}
 */
export function clampTrackedBounds(tracked, geometry, cameraCfg, out) {
  const maxX = geometry.halfLength + cameraCfg.edgeMargin;
  const maxZ = geometry.halfWidth;
  out.x = clamp(tracked.x, -maxX, maxX);
  out.y = tracked.y ?? 0;
  out.z = clamp(tracked.z, -maxZ, maxZ);
  return out;
}

/**
 * Compute camera world position from tracked point, distance D, and pitch angle (degrees).
 * @param {{ x: number, z: number }} trackedPoint
 * @param {number} d
 * @param {number} pitchDeg
 * @param {Vec3} out
 * @returns {Vec3}
 */
export function cameraPositionFor(trackedPoint, d, pitchDeg, out) {
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const horizOffset = d * Math.cos(pitchRad);
  const height = d * Math.sin(pitchRad);

  out.x = trackedPoint.x;
  out.y = height;
  out.z = trackedPoint.z * 0.3 - horizOffset;
  return out;
}
