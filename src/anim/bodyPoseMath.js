// @ts-check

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
 * @param {number} edge0
 * @param {number} edge1
 * @param {number} x
 * @returns {number}
 */
function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute procedural body root pose (pitch, roll, yOffset, lateralOffset, weight)
 * from sim state snapshot for SLIDE / GETUP / FALL / GK DIVE / REACT / RECOVER.
 * Pure, zero allocations (writes into `out`).
 *
 * @param {{
 *   tackleState: number,
 *   tackleTimer: number,
 *   slideTime: number,
 *   fallTimer: number,
 *   gkState: number,
 *   gkTimer: number,
 *   gkReact: number,
 *   gkDiveKind: number,
 *   gkDiveTime: number,
 *   gkDiveDirX: number,
 *   gkDiveDirZ: number,
 *   rotY: number,
 *   jumpY: number,
 * }} p
 * @param {{
 *   pitch: number,
 *   roll: number,
 *   yOffset: number,
 *   lateralOffset: number,
 *   weight: number,
 * }} out
 */
export function computeBodyPose(p, out) {
  out.pitch = 0;
  out.roll = 0;
  out.yOffset = 0;
  out.lateralOffset = 0;
  out.weight = 0;

  // 1) SLIDE (tackleState === 4)
  if (p.tackleState === 4) {
    const w = smoothstep(0, 0.08, p.slideTime);
    out.pitch = -1.15 * w;
    out.yOffset = -0.45 * w;
    out.weight = w;
    return;
  }

  // 2) GETUP (tackleState === 5)
  if (p.tackleState === 5) {
    const w = smoothstep(0, 0.30, p.tackleTimer);
    out.pitch = -1.15 * w;
    out.yOffset = -0.45 * w;
    out.weight = w;
    return;
  }

  // 3) FALL (tackleState === 6)
  if (p.tackleState === 6) {
    const easeOut = smoothstep(0, 0.30, p.fallTimer);
    const w = clamp(easeOut, 0, 1);
    out.pitch = -1.45 * w;
    out.yOffset = -0.55 * w;
    out.weight = w;
    return;
  }

  // 4) GK DIVE (gkState === 5)
  if (p.gkState === 5) {
    // Body-right = (cos(rotY), -sin(rotY))
    const rx = Math.cos(p.rotY);
    const rz = -Math.sin(p.rotY);
    const dotR = p.gkDiveDirX * rx + p.gkDiveDirZ * rz;
    const dirSign = Math.abs(dotR) > 1e-4 ? Math.sign(dotR) : 0;
    const w = smoothstep(0, 0.12, p.gkDiveTime);
    const ramp = smoothstep(0, 0.25, p.gkDiveTime);
    out.roll = 1.2 * dirSign * w;
    out.pitch = 0.2 * w;
    out.yOffset = p.gkDiveKind === 2 ? p.jumpY : p.gkDiveKind === 1 ? -0.2 * w : 0;
    out.lateralOffset = dirSign * 0.4 * ramp;
    out.weight = w;
    return;
  }

  // 5) GK REACT (gkState === 4)
  if (p.gkState === 4) {
    const w = 1 - smoothstep(0, 0.15, p.gkReact);
    out.pitch = 0.25 * (0.4 + 0.6 * w);
    out.yOffset = -0.10 * (0.4 + 0.6 * w);
    out.weight = 0.4 + 0.6 * w;
    return;
  }

  // 6) GK RECOVER (gkState === 6)
  if (p.gkState === 6) {
    const w = smoothstep(0, 0.30, p.gkTimer);
    out.pitch = 0.25 * w;
    out.yOffset = -0.10 * w;
    out.weight = w;
  }
}
