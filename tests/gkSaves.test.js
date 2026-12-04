// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { runGkShotBatch } from '../src/tools/gkScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('gkSaves', () => {
  it('A) overall save rate on 16-24 m mixed shots is 40-85%', () => {
    const r = runGkShotBatch(tuning, pitch, {
      shots: 120,
      minDist: 16,
      maxDist: 24,
      minSpeed: 22,
      maxSpeed: 33,
      zRange: pitch.goalWidth * 0.47,
    });
    expect(r.onTarget).toBeGreaterThan(60);
    expect(r.saveRate).toBeGreaterThanOrEqual(0.40);
    expect(r.saveRate).toBeLessThanOrEqual(0.85);
  });

  it('B) central shots are saved >= 85%', () => {
    const r = runGkShotBatch(tuning, pitch, {
      shots: 60,
      minDist: 18,
      maxDist: 22,
      zRange: 0.7,
      minSpeed: 18,
      maxSpeed: 24,
      minElevDeg: 3,
      maxElevDeg: 8,
    });
    expect(r.saveRate).toBeGreaterThanOrEqual(0.85);
  });

  it('C) hard corner power shots (within 0.8 m of post) have save rate <= 45%', () => {
    const corner = runGkShotBatch(tuning, pitch, {
      shots: 60,
      minDist: 18,
      maxDist: 22,
      minAbsZ: pitch.goalWidth * 0.5 - 0.8,
      zRange: pitch.goalWidth * 0.5 - 0.15,
      minSpeed: 28,
      maxSpeed: 33,
      minElevDeg: 8,
      maxElevDeg: 13,
    });
    expect(corner.saveRate).toBeLessThanOrEqual(0.45);
  });

  it('Step 0: body-block stops 8 m 25 m/s shot during REACT and CLOSE_DOWN saves >= 60% at 5 m', () => {
    const closeBody = runGkShotBatch(tuning, pitch, {
      shots: 30,
      minDist: 7.5,
      maxDist: 8.5,
      zRange: 0.2,
      minSpeed: 24,
      maxSpeed: 26,
      minElevDeg: 3,
      maxElevDeg: 6,
    });
    expect(closeBody.saveRate).toBeGreaterThanOrEqual(0.80);

    const closeFeet = runGkShotBatch(tuning, pitch, {
      shots: 40,
      minDist: 5.0,
      maxDist: 6.0,
      zRange: 0.8,
      minSpeed: 18,
      maxSpeed: 24,
      minElevDeg: 1,
      maxElevDeg: 4,
    });
    expect(closeFeet.saveRate).toBeGreaterThanOrEqual(0.60);
  });
});
