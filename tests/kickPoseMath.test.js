// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { ACTION_CLIPS } from '../src/sim/state.js';
import { computeKickPose } from '../src/anim/kickPoseMath.js';

const tuning = loadTuning();
const cfg = tuning.anim.proceduralKick;

describe('kickPoseMath', () => {
  it('hits exact key values at tau 0/1/2 and mirrors left vs right foot', () => {
    const outR = { kickHipPitch: 0, kickKneeFlex: 0, plantHipPitch: 0, plantKneeFlex: 0, torsoPitch: 0, torsoTwist: 0, armSwing: 0, neckFlex: 0, chestArmOut: 0 };
    const outL = { ...outR };

    computeKickPose(ACTION_CLIPS.SHOT, 0, 1, cfg, outR);
    expect(outR.kickHipPitch).toBeCloseTo(-0.55, 5);
    expect(outR.kickKneeFlex).toBeCloseTo(1.25, 5);

    computeKickPose(ACTION_CLIPS.SHOT, 1, 1, cfg, outR);
    expect(outR.kickHipPitch).toBeCloseTo(1.1, 5);
    expect(outR.kickKneeFlex).toBeCloseTo(0.2, 5);

    computeKickPose(ACTION_CLIPS.SHOT, 2, 1, cfg, outR);
    expect(outR.kickHipPitch).toBeCloseTo(0.6, 5);

    computeKickPose(ACTION_CLIPS.SHOT, 1, 1, cfg, outR);
    computeKickPose(ACTION_CLIPS.SHOT, 1, 0, cfg, outL);
    expect(outL.torsoTwist).toBeCloseTo(-outR.torsoTwist, 5);
    expect(outL.armSwing).toBeCloseTo(-outR.armSwing, 5);
  });

  it('is continuous (< 0.08 rad per 1/120 s), bounded (|angle| <= 2 rad), and non-zero for header & traps', () => {
    const out = { kickHipPitch: 0, kickKneeFlex: 0, plantHipPitch: 0, plantKneeFlex: 0, torsoPitch: 0, torsoTwist: 0, armSwing: 0, neckFlex: 0, chestArmOut: 0 };
    let prevHip = 0;
    for (let k = 0; k <= 240; k++) {
      const tau = (k / 240) * 2;
      computeKickPose(ACTION_CLIPS.SHOT, tau, 1, cfg, out);
      if (k > 0) {
        expect(Math.abs(out.kickHipPitch - prevHip)).toBeLessThan(0.08);
      }
      prevHip = out.kickHipPitch;
      expect(Math.abs(out.kickHipPitch)).toBeLessThanOrEqual(2);
      expect(Math.abs(out.kickKneeFlex)).toBeLessThanOrEqual(2);
    }

    computeKickPose(ACTION_CLIPS.HEADER, 1, 1, cfg, out);
    expect(Math.abs(out.torsoPitch)).toBeGreaterThan(0.1);
    expect(Math.abs(out.neckFlex)).toBeGreaterThan(0.1);

    computeKickPose(ACTION_CLIPS.TRAP_GROUND, 1, 1, cfg, out);
    expect(out.kickHipPitch).toBeGreaterThan(0.1);

    computeKickPose(ACTION_CLIPS.TRAP_CHEST, 1, 1, cfg, out);
    expect(Math.abs(out.torsoPitch)).toBeGreaterThan(0.1);
  });
});
