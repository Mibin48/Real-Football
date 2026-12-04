// @ts-check

/**
 * Clamp `v` to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Standard cubic smoothstep over [edge0, edge1].
 * @param {number} edge0
 * @param {number} edge1
 * @param {number} x
 * @returns {number}
 */
export function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute clip-to-sim speed ratio during windup.
 * @param {{ backswingTime?: number, contactTime?: number } | null | undefined} clipSpec
 * @param {number} windupDuration
 * @returns {number}
 */
export function speedRatioFor(clipSpec, windupDuration) {
  if (!clipSpec || windupDuration <= 1e-6) return 1;
  const bs = clipSpec.backswingTime ?? 0;
  const ct = clipSpec.contactTime ?? bs;
  return Math.max(0, ct - bs) / windupDuration;
}

/**
 * Return true if `ratio` exceeds the speed-ratio warning limit.
 * @param {number} ratio
 * @param {number} [limit=2.5]
 * @returns {boolean}
 */
export function warnIfRatio(ratio, limit = 2.5) {
  return ratio > limit;
}

/**
 * Pure mapping from per-player sim snapshot + render tail to action clip time, weight, phase, and speedRatio.
 * Zero allocations (writes into `out`).
 *
 * @param {{
 *   actionState: number,
 *   actionTimer: number,
 *   actionDuration: number,
 *   actionClipKind: number,
 *   jumpState: number,
 *   jumpY: number,
 *   jumpVy: number,
 *   jumpVy0: number,
 *   reactTimer: number,
 *   reactDuration: number,
 *   reactType: number,
 * }} p
 * @param {{
 *   backswingTime?: number,
 *   contactTime?: number,
 *   endTime?: number,
 *   takeoffTime?: number,
 *   landTime?: number,
 * } | null | undefined} clipSpec
 * @param {{
 *   active: boolean,
 *   clipKind: number,
 *   clipTime: number,
 *   elapsed: number,
 *   endTime: number,
 * } | null | undefined} tail
 * @param {{
 *   blendInSeconds?: number,
 *   blendOutSeconds?: number,
 *   followNaturalSpeed?: number,
 *   gravity?: number,
 * } | null | undefined} cfg
 * @param {{
 *   clipKind: number,
 *   clipTime: number,
 *   weight: number,
 *   phase: string,
 *   speedRatio: number,
 * }} out
 */
export function computeActionPose(p, clipSpec, tail, cfg, out) {
  const blendIn = cfg?.blendInSeconds ?? 0.05;
  const blendOut = cfg?.blendOutSeconds ?? 0.15;
  const followNat = cfg?.followNaturalSpeed ?? 1.0;
  const g = cfg?.gravity ?? 9.81;

  // 1) Kick WINDUP (actionState === 2)
  if (p.actionState === 2 && p.actionDuration > 1e-6 && p.actionClipKind > 0) {
    const bs = clipSpec?.backswingTime ?? 0;
    const ct = clipSpec?.contactTime ?? 0.5;
    const u = clamp(1 - p.actionTimer / p.actionDuration, 0, 1);
    const tSinceStart = u * p.actionDuration;
    out.clipKind = p.actionClipKind;
    out.clipTime = bs + u * (ct - bs);
    const effBlendIn = Math.min(blendIn, p.actionDuration * 0.85);
    out.weight = effBlendIn > 1e-6 ? smoothstep(0, effBlendIn, tSinceStart) : 1;
    out.phase = 'windup';
    out.speedRatio = (ct - bs) / p.actionDuration;
    return;
  }

  // 2) Kick FOLLOW (actionState === 3)
  if (p.actionState === 3 && p.actionDuration > 1e-6 && p.actionClipKind > 0) {
    const ct = clipSpec?.contactTime ?? 0.5;
    const et = clipSpec?.endTime ?? ct + 0.5;
    const v = clamp(1 - p.actionTimer / p.actionDuration, 0, 1);
    const followClipSpan = Math.min(Math.max(0, et - ct), p.actionDuration * followNat);
    out.clipKind = p.actionClipKind;
    out.clipTime = ct + v * followClipSpan;
    out.weight = 1;
    out.phase = 'follow';
    out.speedRatio = followClipSpan / p.actionDuration;
    return;
  }

  // 3) HEADER jump (jumpState !== 0 && actionClipKind === 5)
  if (p.jumpState !== 0 && p.actionClipKind === 5 && p.jumpVy0 > 1e-4) {
    const takeoff = clipSpec?.takeoffTime ?? 0;
    const ct = clipSpec?.contactTime ?? 0.5;
    const land = clipSpec?.landTime ?? 1.0;
    const apexT = p.jumpVy0 / g;
    const totalJumpT = 2 * apexT;
    const tSince = clamp((p.jumpVy0 - p.jumpVy) / g, 0, totalJumpT);
    const wIn = smoothstep(0, 0.05, tSince);
    const wOut = 1 - smoothstep(Math.max(0, totalJumpT - 0.1), totalJumpT, tSince);
    out.clipKind = 5;
    out.weight = Math.min(wIn, wOut);
    if (tSince <= apexT) {
      const f = clamp(tSince / Math.max(1e-6, apexT), 0, 1);
      out.clipTime = takeoff + f * (ct - takeoff);
      out.phase = 'rise';
      out.speedRatio = (ct - takeoff) / Math.max(1e-6, apexT);
    } else {
      const f = clamp((tSince - apexT) / Math.max(1e-6, apexT), 0, 1);
      out.clipTime = ct + f * (land - ct);
      out.phase = 'fall';
      out.speedRatio = (land - ct) / Math.max(1e-6, apexT);
    }
    return;
  }

  // 4) TRAP reaction (reactTimer > 0)
  if (p.reactTimer > 0 && p.reactDuration > 1e-6 && p.reactType > 0) {
    const ct = clipSpec?.contactTime ?? 0.25;
    const et = clipSpec?.endTime ?? 0.9;
    const u = clamp(1 - p.reactTimer / p.reactDuration, 0, 1);
    const tElapsed = u * p.reactDuration;
    if (u <= 0.25) {
      out.clipTime = (u / 0.25) * ct;
    } else {
      out.clipTime = ct + ((u - 0.25) / 0.75) * Math.max(0, et - ct);
    }
    const wIn = smoothstep(0, 0.05, tElapsed);
    const wOut = 1 - smoothstep(Math.max(0, p.reactDuration - 0.15), p.reactDuration, tElapsed);
    out.clipKind = p.reactType;
    out.weight = Math.min(wIn, wOut);
    out.phase = 'react';
    out.speedRatio = et / p.reactDuration;
    return;
  }

  // 5) TAIL (cosmetic render-side blend-out after follow)
  if (tail && tail.active && tail.clipKind > 0) {
    const w = blendOut > 1e-6 ? clamp(1 - tail.elapsed / blendOut, 0, 1) : 0;
    out.clipKind = tail.clipKind;
    out.clipTime = Math.min(tail.endTime, tail.clipTime);
    out.weight = w;
    out.phase = 'tail';
    out.speedRatio = followNat;
    return;
  }

  out.clipKind = 0;
  out.clipTime = 0;
  out.weight = 0;
  out.phase = 'none';
  out.speedRatio = 1;
}
