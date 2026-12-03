// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('PitchGeometry', () => {
  it('places goal centers at x = +/-52.5', () => {
    expect(pitch.getGoalCenter('A')).toEqual({ x: -52.5, y: 0, z: 0 });
    expect(pitch.getGoalCenter('B')).toEqual({ x: 52.5, y: 0, z: 0 });
  });

  it('checks penalty box on both sides including edge points', () => {
    // Side A defends x = -52.5; box spans [-52.5, -36.0] x [-20.16, 20.16]
    expect(pitch.isInsidePenaltyBox({ x: -52.5, z: 0 }, 'A')).toBe(true);
    expect(pitch.isInsidePenaltyBox({ x: -36.0, z: 20.16 }, 'A')).toBe(true);
    expect(pitch.isInsidePenaltyBox({ x: -36.0, z: -20.16 }, 'A')).toBe(true);
    expect(pitch.isInsidePenaltyBox({ x: -35.99, z: 0 }, 'A')).toBe(false);
    expect(pitch.isInsidePenaltyBox({ x: -45.0, z: 20.17 }, 'A')).toBe(false);
    expect(pitch.isInsidePenaltyBox({ x: -52.51, z: 0 }, 'A')).toBe(false);

    // Side B defends x = +52.5; box spans [36.0, 52.5] x [-20.16, 20.16]
    expect(pitch.isInsidePenaltyBox({ x: 52.5, z: 0 }, 'B')).toBe(true);
    expect(pitch.isInsidePenaltyBox({ x: 36.0, z: -20.16 }, 'B')).toBe(true);
    expect(pitch.isInsidePenaltyBox({ x: 35.99, z: 0 }, 'B')).toBe(false);
    expect(pitch.isInsidePenaltyBox({ x: 45.0, z: 20.17 }, 'B')).toBe(false);
  });

  it('isOutOfBounds is false when ball center is on line, true only when whole ball is over', () => {
    const r = 0.11;
    expect(pitch.isOutOfBounds({ x: 52.5, y: 0, z: 0 }, r)).toBe(false);
    expect(pitch.isOutOfBounds({ x: 52.5 + r, y: 0, z: 0 }, r)).toBe(false);
    expect(pitch.isOutOfBounds({ x: 52.5 + r + 0.001, y: 0, z: 0 }, r)).toBe(true);

    expect(pitch.isOutOfBounds({ x: 0, y: 0, z: -34.0 }, r)).toBe(false);
    expect(pitch.isOutOfBounds({ x: 0, y: 0, z: -34.0 - r }, r)).toBe(false);
    expect(pitch.isOutOfBounds({ x: 0, y: 0, z: -34.0 - r - 0.001 }, r)).toBe(true);
  });

  it('isGoal checks exact goal mouth, depth, and height', () => {
    const r = 0.11;
    // Exactly on goal line (|x| - r === halfLength) -> false
    expect(pitch.isGoal({ x: 52.5 + r, y: 1.0, z: 0 }, r)).toBe(false);
    // Just beyond goal line inside width/height/depth -> true
    expect(pitch.isGoal({ x: 52.5 + r + 0.01, y: 1.0, z: 0 }, r)).toBe(true);
    expect(pitch.isGoal({ x: -(52.5 + r + 0.01), y: 2.43, z: 3.65 }, r)).toBe(true);
    // Behind net (|x| - r > halfLength + goalDepth) -> false
    expect(pitch.isGoal({ x: 52.5 + r + 2.01, y: 1.0, z: 0 }, r)).toBe(false);
    // Above crossbar (y >= goalHeight) -> false
    expect(pitch.isGoal({ x: 52.5 + r + 0.5, y: 2.44, z: 0 }, r)).toBe(false);
    // Outside goal width (|z| >= halfGoalWidth) -> false
    expect(pitch.isGoal({ x: 52.5 + r + 0.5, y: 1.0, z: 3.66 }, r)).toBe(false);
    // Explicit 3b check: x = 60 (behind net) -> false; x = 53 (inside goal) -> true
    expect(pitch.isGoal({ x: 60, y: 1, z: 0 }, r)).toBe(false);
    expect(pitch.isGoal({ x: 53, y: 1, z: 0 }, r)).toBe(true);
  });

  it('clampToPitch clamps coordinates and reuses optional out object', () => {
    const out = { x: 0, y: 0, z: 0 };
    const res = pitch.clampToPitch({ x: 100, y: 1.5, z: -100 }, 2, out);
    expect(res).toBe(out);
    expect(res).toEqual({ x: 50.5, y: 1.5, z: -32 });

    const created = pitch.clampToPitch({ x: -60, z: 40 }, 0);
    expect(created).toEqual({ x: -52.5, y: 0, z: 34 });
  });

  it('clampToArea expands bounds outward by outwardMargin symmetrically', () => {
    const out = { x: 0, y: 0, z: 0 };
    const a = pitch.clampToArea({ x: 100, y: 0, z: 100 }, 3.0, out);
    const b = pitch.clampToArea({ x: -100, y: 0, z: -100 }, 3.0);
    expect(a).toEqual({ x: 55.5, y: 0, z: 37 });
    expect(b).toEqual({ x: -55.5, y: 0, z: -37 });
  });

  it('returns correct corner arc positions', () => {
    expect(pitch.getCornerArc('A', 'top')).toEqual({ x: -52.5, y: 0, z: 34 });
    expect(pitch.getCornerArc('A', 'bottom')).toEqual({ x: -52.5, y: 0, z: -34 });
    expect(pitch.getCornerArc('B', 'top')).toEqual({ x: 52.5, y: 0, z: 34 });
    expect(pitch.getCornerArc('B', 'bottom')).toEqual({ x: 52.5, y: 0, z: -34 });
  });

  it('mirrors side B from side A for every helper', () => {
    const pA = { x: -42, y: 0.5, z: 5 };
    const pB = { x: -pA.x, y: pA.y, z: pA.z };

    expect(pitch.getGoalCenter('B').x).toBe(-pitch.getGoalCenter('A').x);
    expect(pitch.getAttackDirection('B')).toBe(-pitch.getAttackDirection('A'));
    expect(pitch.isInsidePenaltyBox(pB, 'B')).toBe(pitch.isInsidePenaltyBox(pA, 'A'));
    expect(pitch.isInsideSixYardBox({ x: 49, z: 2 }, 'B')).toBe(
      pitch.isInsideSixYardBox({ x: -49, z: 2 }, 'A')
    );
    expect(pitch.distanceToGoalLine(pB, 'B')).toBe(pitch.distanceToGoalLine(pA, 'A'));
    expect(pitch.getCornerArc('B', 'top').x).toBe(-pitch.getCornerArc('A', 'top').x);
    expect(pitch.getCornerArc('B', 'bottom').x).toBe(-pitch.getCornerArc('A', 'bottom').x);
    expect(pitch.getPenaltySpot('B').x).toBe(-pitch.getPenaltySpot('A').x);
  });
});
