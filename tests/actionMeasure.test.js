// @ts-check
import { describe, it, expect } from 'vitest';
import { measureKickClip, measureHeaderClip, measureTrapClip } from '../src/anim/actionMeasure.js';

describe('actionMeasure', () => {
  it('detects backswingTime, contactTime, endTime, and L/R foot on analytic kick curve', () => {
    const dt = 1 / 60;
    const N = 72; // 1.2 s
    const rightFootLocal = [];
    const leftFootLocal = [];
    // Right foot swings back to minimum z at t = 0.30 s, peaks forward speed at t = 0.55 s, settles after t = 0.85 s
    for (let i = 0; i < N; i++) {
      const t = i * dt;
      // Analytic curve: -0.4*exp(-(t-0.3)^2/0.02) + 0.8*atan((t-0.55)/0.07)
      const z = -0.35 * Math.exp(-((t - 0.3) ** 2) / 0.015) + 0.55 * (1 / (1 + Math.exp(-(t - 0.55) / 0.05)));
      rightFootLocal.push({ x: 0.1, y: 0.15, z });
      leftFootLocal.push({ x: -0.1, y: 0.08, z: 0.02 * Math.sin(t) });
    }

    const resR = measureKickClip({ leftFootLocal, rightFootLocal }, dt);
    expect(resR.foot).toBe('R');
    expect(Math.abs(resR.contactTime - 0.55)).toBeLessThanOrEqual(dt * 1.5);
    expect(resR.backswingTime).toBeLessThan(resR.contactTime);
    expect(resR.endTime).toBeGreaterThan(resR.contactTime);
    expect(resR.confident).toBe(true);

    // Swap to left foot
    const resL = measureKickClip({ leftFootLocal: rightFootLocal, rightFootLocal: leftFootLocal }, dt);
    expect(resL.foot).toBe('L');
  });

  it('detects header takeoff/contact/land and low-confidence on flat data', () => {
    const dt = 1 / 60;
    const hipsLocal = [];
    for (let i = 0; i < 90; i++) {
      const t = i * dt;
      const lift = t >= 0.3 && t <= 1.1 ? 0.5 * Math.sin(((t - 0.3) / 0.8) * Math.PI) : 0;
      hipsLocal.push({ x: 0, y: 0.95 + lift, z: 0 });
    }
    const hdr = measureHeaderClip({ hipsLocal }, dt);
    expect(hdr.takeoffTime).toBeGreaterThan(0.25);
    expect(Math.abs(hdr.contactTime - 0.7)).toBeLessThanOrEqual(dt * 1.5);
    expect(hdr.landTime).toBeGreaterThan(hdr.contactTime);

    const flat = Array.from({ length: 30 }, () => ({ x: 0, y: 0.1, z: 0 }));
    const flatRes = measureKickClip({ rightFootLocal: flat, leftFootLocal: flat }, dt);
    expect(flatRes.confident).toBe(false);

    const trapRes = measureTrapClip({ footLocal: hipsLocal }, dt);
    expect(trapRes.endTime).toBeGreaterThan(trapRes.contactTime);
  });
});
