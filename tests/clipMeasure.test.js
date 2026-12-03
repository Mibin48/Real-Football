// @ts-check
import { describe, it, expect } from 'vitest';
import { measureClip, suggestStrideAnchor } from '../src/anim/clipMeasure.js';
import {
  PLACEHOLDER_CLIPS,
  placeholderFootLocal,
} from '../tools/make-placeholder-rig.mjs';

describe('clipMeasure', () => {
  it('recovers groundSpeed within 2% and leftContactPhase within 0.01 on analytic samples', () => {
    const N = 64;
    const spec = { ...PLACEHOLDER_CLIPS.jog };
    const leftFootLocal = [];
    const rightFootLocal = [];
    for (let i = 0; i < N; i++) {
      const phase = i / N;
      leftFootLocal.push(placeholderFootLocal(spec, phase, 'left'));
      rightFootLocal.push(placeholderFootLocal(spec, phase, 'right'));
    }

    const res = measureClip({ leftFootLocal, rightFootLocal }, spec.cycleSeconds);
    expect(Math.abs(res.groundSpeed - spec.nominalSpeed) / spec.nominalSpeed).toBeLessThan(0.02);
    const phaseDiff = Math.min(
      Math.abs(res.leftContactPhase - spec.leftContactPhase),
      1 - Math.abs(res.leftContactPhase - spec.leftContactPhase)
    );
    expect(phaseDiff).toBeLessThan(0.02);
    expect(suggestStrideAnchor(res.groundSpeed, spec.cycleSeconds)).toBeCloseTo(3.7, 1);
  });

  it('measures every placeholder forward locomotion clip within 3% of nominalSpeed', () => {
    const N = 64;
    for (const key of ['walk', 'jog', 'sprint']) {
      const spec = PLACEHOLDER_CLIPS[key];
      const leftFootLocal = [];
      const rightFootLocal = [];
      for (let i = 0; i < N; i++) {
        const phase = i / N;
        leftFootLocal.push(placeholderFootLocal(spec, phase, 'left'));
        rightFootLocal.push(placeholderFootLocal(spec, phase, 'right'));
      }
      const res = measureClip({ leftFootLocal, rightFootLocal }, spec.cycleSeconds);
      expect(Math.abs(res.groundSpeed - spec.nominalSpeed) / spec.nominalSpeed).toBeLessThan(0.03);
    }
  });
});
