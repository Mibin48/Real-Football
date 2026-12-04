// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { runPenaltySeries } from '../src/tools/gkScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('penalty mode', () => {
  it('picks left/right/centre ~45/45/10 and hard-corner penalties mostly score', () => {
    const mixed = runPenaltySeries(tuning, pitch, 120, { hardCorner: false, seed: 777 });
    const leftFrac = mixed.sides.left / mixed.shots;
    const rightFrac = mixed.sides.right / mixed.shots;
    const centreFrac = mixed.sides.centre / mixed.shots;
    expect(leftFrac).toBeGreaterThan(0.32);
    expect(leftFrac).toBeLessThan(0.58);
    expect(rightFrac).toBeGreaterThan(0.32);
    expect(rightFrac).toBeLessThan(0.58);
    expect(centreFrac).toBeGreaterThan(0.02);
    expect(centreFrac).toBeLessThan(0.20);

    const hard = runPenaltySeries(tuning, pitch, 60, { hardCorner: true, seed: 888 });
    expect(hard.saveRate).toBeLessThanOrEqual(0.35);
  });
});
