// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { RESTART_KINDS } from '../src/sim/state.js';
import {
  computeClockRatio,
  computeStoppageMinutes,
  isInFinalThird,
  classifyOut,
  computeWallSize,
  isInsideDefendingPenaltyBox,
  isOffsidePosition,
} from '../src/sim/matchMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('matchMath', () => {
  it('computes clock ratio and stoppage rounding', () => {
    expect(computeClockRatio(2700, 8)).toBeCloseTo(11.25, 4);
    expect(computeClockRatio(2700, 6)).toBeCloseTo(15.0, 4);
    expect(computeStoppageMinutes(0, 6)).toBe(0);
    expect(computeStoppageMinutes(31, 6)).toBe(1);
    expect(computeStoppageMinutes(61, 6)).toBe(2);
    expect(computeStoppageMinutes(600, 6)).toBe(6);
  });

  it('classifies all 8 out-of-play cases in flip 0 and flip 1', () => {
    const r = tuning.ball.radius;
    const out = { kind: 0, team: 0, x: 0, z: 0 };

    // Touchlines
    expect(classifyOut(10, pitch.halfWidth + r + 0.1, r, 0, -1, pitch, 0, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.THROW_IN);
    expect(out.team).toBe(1);

    expect(classifyOut(10, -pitch.halfWidth - r - 0.1, r, 1, -1, pitch, 0, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.THROW_IN);
    expect(out.team).toBe(0);

    // Goal line +X (side B): flip 0 -> B defends +X
    expect(classifyOut(pitch.halfLength + r + 0.1, 8, r, 0, -1, pitch, 0, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.GOAL_KICK);
    expect(out.team).toBe(1);

    expect(classifyOut(pitch.halfLength + r + 0.1, 8, r, 1, -1, pitch, 0, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.CORNER);
    expect(out.team).toBe(0);

    // Flip 1 -> team 0 defends +X
    expect(classifyOut(pitch.halfLength + r + 0.1, 8, r, 0, -1, pitch, 1, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.CORNER);
    expect(out.team).toBe(1);

    expect(classifyOut(pitch.halfLength + r + 0.1, 8, r, 1, -1, pitch, 1, 4.5, out)).toBe(true);
    expect(out.kind).toBe(RESTART_KINDS.GOAL_KICK);
    expect(out.team).toBe(0);
  });

  it('computes wall size, penalty-box check, final-third check, and offside predicate table', () => {
    const fk = tuning.match.freeKick;
    expect(computeWallSize(40, 0, fk)).toBe(0);
    expect(computeWallSize(36, 0, fk)).toBe(2);
    expect(computeWallSize(28, 0, fk)).toBe(3);
    expect(computeWallSize(20, 15, fk)).toBe(3);
    expect(computeWallSize(20, 5, fk)).toBe(5);

    expect(isInsideDefendingPenaltyBox(pitch.halfLength - 5, 0, 'B', pitch)).toBe(true);
    expect(isInsideDefendingPenaltyBox(pitch.halfLength - 5, 0, 'A', pitch)).toBe(false);
    expect(isInFinalThird(pitch.halfLength * 0.8, pitch.halfLength, 0.3333)).toBe(true);
    expect(isInFinalThird(0, pitch.halfLength, 0.3333)).toBe(false);

    // Offside predicate (strictly greater: level = onside)
    expect(isOffsidePosition(15, 0, 12)).toBe(true);
    expect(isOffsidePosition(12, 0, 12)).toBe(false); // level with 2nd-last
    expect(isOffsidePosition(15, 15, 12)).toBe(false); // level with ball
    expect(isOffsidePosition(15, 20, 12)).toBe(false); // behind ball
    expect(isOffsidePosition(-5, -10, -12)).toBe(false); // own half
  });
});
