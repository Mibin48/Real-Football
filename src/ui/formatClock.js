// @ts-check

/**
 * Format match clock string: "mm:ss", or "45:00 +N" / "90:00 +N" once base half time passes.
 * Pure, zero DOM.
 * @param {number} gameSeconds
 * @param {number} half - 1 or 2
 * @param {number} stoppageAdded - announced stoppage minutes
 * @returns {string}
 */
export function formatClock(gameSeconds, half, stoppageAdded) {
  const baseMin = half === 1 ? 45 : 90;
  const totalSec = Math.max(0, Math.floor(gameSeconds));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min >= baseMin && stoppageAdded > 0) {
    return `${baseMin}:00 +${stoppageAdded}`;
  }
  const mm = min < 10 ? `0${min}` : `${min}`;
  const ss = sec < 10 ? `0${sec}` : `${sec}`;
  return `${mm}:${ss}`;
}

/**
 * Format half label ("1ST" / "2ND").
 * @param {number} half
 * @returns {string}
 */
export function formatHalf(half) {
  return half === 1 ? '1ST' : '2ND';
}
