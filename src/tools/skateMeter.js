// @ts-check
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

const _curL = new Vector3();
const _curR = new Vector3();
const _prevL = new Vector3();
const _prevR = new Vector3();

/**
 * Measure foot skating speed of planted feet for the controlled player.
 * Keeps a 1 s rolling mean and max without per-frame allocations.
 */
export function createSkateMeter() {
  let hasPrev = false;
  let lastPlayerIdx = -1;
  let skateL = 0;
  let skateR = 0;
  let windowDt = 0;
  let windowSum = 0;
  let windowSamples = 0;
  let rollingMean = 0;
  let rollingMax = 0;
  let windowMax = 0;

  /**
   * @param {number} playerIdx
   * @param {number} playerSpeed
   * @param {number} renderDt
   * @param {(idx: number, outL: Vector3, outR: Vector3) => boolean} getFootWorldPositions
   * @param {number} footRestHeight
   */
  function update(playerIdx, playerSpeed, renderDt, getFootWorldPositions, footRestHeight) {
    if (playerIdx < 0 || !getFootWorldPositions(playerIdx, _curL, _curR)) {
      hasPrev = false;
      return;
    }

    if (!hasPrev || lastPlayerIdx !== playerIdx || renderDt <= 1e-6 || renderDt > 0.1) {
      _prevL.copyFrom(_curL);
      _prevR.copyFrom(_curR);
      lastPlayerIdx = playerIdx;
      hasPrev = true;
      skateL = 0;
      skateR = 0;
      return;
    }

    const plantThresh = footRestHeight + 0.03;
    const invDt = 1 / renderDt;

    skateL =
      _curL.y < plantThresh
        ? Math.hypot(_curL.x - _prevL.x, _curL.z - _prevL.z) * invDt
        : 0;
    skateR =
      _curR.y < plantThresh
        ? Math.hypot(_curR.x - _prevR.x, _curR.z - _prevR.z) * invDt
        : 0;

    _prevL.copyFrom(_curL);
    _prevR.copyFrom(_curR);

    const plantedMax = Math.max(skateL, skateR);
    if (plantedMax > windowMax) windowMax = plantedMax;
    if (skateL > 0 || skateR > 0) {
      windowSum += skateL > 0 && skateR > 0 ? (skateL + skateR) * 0.5 : plantedMax;
      windowSamples++;
    }
    windowDt += renderDt;
    if (windowDt >= 1.0) {
      rollingMean = windowSamples > 0 ? windowSum / windowSamples : 0;
      rollingMax = windowMax;
      windowDt = 0;
      windowSum = 0;
      windowSamples = 0;
      windowMax = 0;
    }

    void playerSpeed;
  }

  return {
    update,
    getStats: (/** @type {number} */ playerSpeed) => ({
      skateL,
      skateR,
      rollingMean,
      rollingMax,
      skatePct: playerSpeed > 0.1 ? (rollingMean / playerSpeed) * 100 : 0,
    }),
  };
}
