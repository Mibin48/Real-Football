// @ts-check

/**
 * Measure ground speed, left contact phase, planted fraction, and min foot height
 * from uniform local-space foot samples over one full animation cycle.
 * @param {{ leftFootLocal: Array<{ x: number, y: number, z: number }>, rightFootLocal: Array<{ x: number, y: number, z: number }> }} samples
 * @param {number} cycleSeconds
 * @param {{ plantHeightTolerance?: number }} [thresholds]
 * @returns {{ groundSpeed: number, leftContactPhase: number, plantedFraction: number, minFootHeight: number }}
 */
export function measureClip(samples, cycleSeconds, thresholds = {}) {
  const left = samples.leftFootLocal;
  const right = samples.rightFootLocal;
  const n = left.length;
  const tol = thresholds.plantHeightTolerance ?? 0.04;

  let minY = Infinity;
  for (let i = 0; i < n; i++) {
    if (left[i].y < minY) minY = left[i].y;
    if (right[i].y < minY) minY = right[i].y;
  }

  const plantThresh = minY + tol;
  const dt2 = (2 * cycleSeconds) / n;

  let plantedCount = 0;
  let sumNegVz = 0;

  for (let i = 0; i < n; i++) {
    const iPrev = (i - 1 + n) % n;
    const iNext = (i + 1) % n;

    if (left[i].y < plantThresh && left[iPrev].y < plantThresh && left[iNext].y < plantThresh) {
      plantedCount++;
      sumNegVz += -(left[iNext].z - left[iPrev].z) / dt2;
    }
    if (right[i].y < plantThresh && right[iPrev].y < plantThresh && right[iNext].y < plantThresh) {
      plantedCount++;
      sumNegVz += -(right[iNext].z - right[iPrev].z) / dt2;
    }
  }

  let totalPlanted = 0;
  for (let i = 0; i < n; i++) {
    if (left[i].y < plantThresh) totalPlanted++;
    if (right[i].y < plantThresh) totalPlanted++;
  }
  const plantedFraction = n > 0 ? totalPlanted / (2 * n) : 0;
  const groundSpeed = plantedCount > 0 ? sumNegVz / plantedCount : 0;

  // Find first phase (after a non-planted frame) where LEFT foot becomes planted
  let leftContactPhase = 0;
  for (let i = 0; i < n; i++) {
    const iPrev = (i - 1 + n) % n;
    const prevPlanted = left[iPrev].y < plantThresh;
    const curPlanted = left[i].y < plantThresh;
    if (!prevPlanted && curPlanted) {
      const y0 = left[iPrev].y;
      const y1 = left[i].y;
      const denom = y0 - y1;
      const fracBetween = denom > 1e-9 ? Math.min(1, Math.max(0, (y0 - plantThresh) / denom)) : 0;
      if (i === 0) {
        // Crossed between N-1 and 0
        const p = (n - 1 + fracBetween) / n;
        leftContactPhase = p >= 1 ? p - 1 : p;
      } else {
        leftContactPhase = (iPrev + fracBetween) / n;
      }
      break;
    }
  }

  return {
    groundSpeed,
    leftContactPhase,
    plantedFraction,
    minFootHeight: minY,
  };
}

/**
 * Suggest stride length (meters per full cycle) from measured groundSpeed and cycleSeconds.
 * @param {number} groundSpeed
 * @param {number} cycleSeconds
 * @returns {number}
 */
export function suggestStrideAnchor(groundSpeed, cycleSeconds) {
  return groundSpeed * cycleSeconds;
}
