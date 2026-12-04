// @ts-check

/**
 * Compute median of a non-empty Float64Array / number array (small helper).
 * @param {number[]} arr
 * @returns {number}
 */
function median(arr) {
  if (arr.length === 0) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
}

/**
 * Measure kick clip markers (backswingTime, contactTime, endTime, foot, peakFootSpeed, confident)
 * from uniformly sampled local-space foot positions (forward +z, up +y).
 * Pure, zero Babylon/DOM.
 *
 * @param {{
 *   leftFootLocal?: Array<{ x: number, y: number, z: number }>,
 *   rightFootLocal?: Array<{ x: number, y: number, z: number }>,
 *   kickFootLocal?: Array<{ x: number, y: number, z: number }>,
 *   plantFootLocal?: Array<{ x: number, y: number, z: number }>,
 * }} samples
 * @param {number} dt
 * @param {{ minConfidenceRatio?: number }} [cfg]
 * @returns {{
 *   backswingTime: number,
 *   contactTime: number,
 *   endTime: number,
 *   foot: 'L' | 'R',
 *   peakFootSpeed: number,
 *   confident: boolean,
 * }}
 */
export function measureKickClip(samples, dt, cfg = {}) {
  const minRatio = cfg.minConfidenceRatio ?? 2.0;
  const rPts = samples.rightFootLocal ?? samples.kickFootLocal ?? [];
  const lPts = samples.leftFootLocal ?? samples.plantFootLocal ?? [];
  const n = Math.max(rPts.length, lPts.length);

  if (n < 3 || dt <= 0) {
    return {
      backswingTime: 0,
      contactTime: 0,
      endTime: 0,
      foot: 'R',
      peakFootSpeed: 0,
      confident: false,
    };
  }

  /** @param {Array<{ x: number, y: number, z: number }>} pts */
  function analyzeFoot(pts) {
    const speeds = new Array(pts.length).fill(0);
    const fwdVel = new Array(pts.length).fill(0);
    for (let i = 1; i < pts.length - 1; i++) {
      const vx = (pts[i + 1].x - pts[i - 1].x) / (2 * dt);
      const vy = (pts[i + 1].y - pts[i - 1].y) / (2 * dt);
      const vz = (pts[i + 1].z - pts[i - 1].z) / (2 * dt);
      speeds[i] = Math.hypot(vx, vy, vz);
      fwdVel[i] = vz;
    }
    const startIdx = Math.max(1, Math.floor(pts.length * 0.1));
    const endIdx = Math.min(pts.length - 2, Math.ceil(pts.length * 0.9));
    let peakIdx = startIdx;
    let peakFwd = -Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      if (fwdVel[i] > peakFwd) {
        peakFwd = fwdVel[i];
        peakIdx = i;
      }
    }
    const peakSpd = Math.max(speeds[peakIdx] ?? 0, peakFwd);
    return { speeds, fwdVel, peakIdx, peakSpd };
  }

  const rRes = rPts.length >= 3 ? analyzeFoot(rPts) : null;
  const lRes = lPts.length >= 3 ? analyzeFoot(lPts) : null;

  let foot = /** @type {'L' | 'R'} */ ('R');
  let activePts = rPts;
  let active = rRes;
  if (lRes && (!rRes || lRes.peakSpd > rRes.peakSpd)) {
    foot = 'L';
    activePts = lPts;
    active = lRes;
  }

  if (!active) {
    return {
      backswingTime: 0,
      contactTime: 0,
      endTime: 0,
      foot,
      peakFootSpeed: 0,
      confident: false,
    };
  }

  const contactIdx = active.peakIdx;
  const contactTime = contactIdx * dt;

  // Backswing = last local minimum of forward z before contactTime (if none, 0)
  let backswingIdx = 0;
  for (let i = contactIdx - 1; i >= 1; i--) {
    if (activePts[i].z <= activePts[i - 1].z && activePts[i].z <= activePts[i + 1].z) {
      backswingIdx = i;
      break;
    }
  }
  const backswingTime = backswingIdx * dt;

  // End = first time after contactTime when speed < 15% of peak speed (or clip end)
  const threshold = active.peakSpd * 0.15;
  let endIdx = activePts.length - 1;
  for (let i = contactIdx + 1; i < activePts.length - 1; i++) {
    if (active.speeds[i] < threshold) {
      endIdx = i;
      break;
    }
  }
  const endTime = endIdx * dt;
  const medSpd = median(active.speeds);
  const confident = active.peakSpd > minRatio * Math.max(1e-4, medSpd);

  return {
    backswingTime,
    contactTime,
    endTime,
    foot,
    peakFootSpeed: active.peakSpd,
    confident,
  };
}

/**
 * Measure header clip markers (takeoffTime, contactTime, landTime) from local Hips Y samples.
 * Pure, zero Babylon/DOM.
 * @param {{ hipsLocal: Array<{ x: number, y: number, z: number }> }} samples
 * @param {number} dt
 * @returns {{ takeoffTime: number, contactTime: number, landTime: number }}
 */
export function measureHeaderClip(samples, dt) {
  const pts = samples.hipsLocal ?? [];
  if (pts.length < 3 || dt <= 0) {
    return { takeoffTime: 0, contactTime: 0, landTime: 0 };
  }
  const restY = pts[0].y;
  let apexIdx = 0;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].y > maxY) {
      maxY = pts[i].y;
      apexIdx = i;
    }
  }

  let takeoffIdx = 0;
  for (let i = 0; i <= apexIdx; i++) {
    if (pts[i].y > restY + 0.03) {
      takeoffIdx = i;
      break;
    }
  }

  let landIdx = pts.length - 1;
  for (let i = apexIdx + 1; i < pts.length; i++) {
    if (pts[i].y <= restY + 0.03) {
      landIdx = i;
      break;
    }
  }

  return {
    takeoffTime: takeoffIdx * dt,
    contactTime: apexIdx * dt,
    landTime: landIdx * dt,
  };
}

/**
 * Measure trap reaction clip markers (contactTime, endTime) from local foot/limb samples.
 * Pure, zero Babylon/DOM.
 * @param {{ footLocal: Array<{ x: number, y: number, z: number }> }} samples
 * @param {number} dt
 * @returns {{ contactTime: number, endTime: number }}
 */
export function measureTrapClip(samples, dt) {
  const pts = samples.footLocal ?? [];
  if (pts.length < 3 || dt <= 0) {
    return { contactTime: 0, endTime: 0 };
  }
  const speeds = new Array(pts.length).fill(0);
  let peakIdx = 1;
  let peakSpd = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const spd = Math.hypot(
      (pts[i + 1].x - pts[i - 1].x) / (2 * dt),
      (pts[i + 1].y - pts[i - 1].y) / (2 * dt),
      (pts[i + 1].z - pts[i - 1].z) / (2 * dt)
    );
    speeds[i] = spd;
    if (spd > peakSpd) {
      peakSpd = spd;
      peakIdx = i;
    }
  }
  let endIdx = pts.length - 1;
  const thresh = peakSpd * 0.15;
  for (let i = peakIdx + 1; i < pts.length - 1; i++) {
    if (speeds[i] < thresh) {
      endIdx = i;
      break;
    }
  }
  return {
    contactTime: peakIdx * dt,
    endTime: endIdx * dt,
  };
}
