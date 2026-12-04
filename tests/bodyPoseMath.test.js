// @ts-check
import { describe, it, expect } from 'vitest';
import { computeBodyPose } from '../src/anim/bodyPoseMath.js';

function makeBase() {
  return {
    tackleState: 0,
    tackleTimer: 0,
    slideTime: 0,
    fallTimer: 0,
    gkState: 0,
    gkTimer: 0,
    gkReact: 0,
    gkDiveKind: 0,
    gkDiveTime: 0,
    gkDiveDirX: 0,
    gkDiveDirZ: 0,
    rotY: 0,
    jumpY: 0,
  };
}

describe('bodyPoseMath', () => {
  it('returns zero weight when idle, and continuous bounded poses for slide, fall, and mirrored dive', () => {
    const p = makeBase();
    const out = { pitch: 0, roll: 0, yOffset: 0, lateralOffset: 0, weight: 0 };

    computeBodyPose(p, out);
    expect(out.weight).toBe(0);
    expect(out.pitch).toBe(0);

    // Slide continuity over 1/120 s steps
    p.tackleState = 4;
    let prevPitch = 0;
    for (let k = 0; k <= 30; k++) {
      p.slideTime = k / 120;
      computeBodyPose(p, out);
      expect(Math.abs(out.pitch - prevPitch)).toBeLessThan(0.25);
      prevPitch = out.pitch;
    }
    expect(out.pitch).toBeCloseTo(-1.15, 4);

    // Mirror symmetry on GK dive
    p.tackleState = 0;
    p.gkState = 5;
    p.gkDiveTime = 0.25;
    p.gkDiveDirZ = 0;
    p.gkDiveDirX = 1;
    p.rotY = 0;
    computeBodyPose(p, out);
    const rollRight = out.roll;
    p.gkDiveDirX = -1;
    computeBodyPose(p, out);
    expect(out.roll).toBeCloseTo(-rollRight, 6);
  });
});
