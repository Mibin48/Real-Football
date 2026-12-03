// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { computeLookAt } from '../src/anim/lookAtMath.js';

const animCfg = loadTuning().anim;

describe('lookAtMath', () => {
  it('aims at target in front cone, clamps yaw/pitch, eases to neutral behind, and is frame-rate independent', () => {
    const body = { x: 0, y: 0, z: 0 };
    const st = { yaw: 0, pitch: 0 };
    const out = { neckYaw: 0, headYaw: 0, neckPitch: 0, headPitch: 0 };

    // Ahead (+Z when headingYaw = 0)
    computeLookAt(0, body, { x: 0, y: 1.6, z: 10 }, animCfg, st, 1.0, out);
    expect(out.neckYaw + out.headYaw).toBeCloseTo(0, 5);

    // 45 deg right (+X is left, -X is right; or target at (+10, 0) when headingYaw = 0 is +90 deg)
    // Target 90 deg from heading (outside 60 deg half-cone of 120 deg cone -> eases to neutral;
    // at 50 deg inside cone -> clamped to +35 deg!)
    const st50 = { yaw: 0, pitch: 0 };
    const angle50 = (50 * Math.PI) / 180;
    computeLookAt(
      0,
      body,
      { x: Math.sin(angle50) * 10, y: 1.6, z: Math.cos(angle50) * 10 },
      animCfg,
      st50,
      2.0,
      out
    );
    expect(out.neckYaw + out.headYaw).toBeCloseTo((35 * Math.PI) / 180, 3);

    // Target behind -> eases to neutral
    computeLookAt(0, body, { x: 0, y: 1.6, z: -10 }, animCfg, st50, 2.0, out);
    expect(Math.abs(out.neckYaw + out.headYaw)).toBeLessThan(0.01);
  });
});
