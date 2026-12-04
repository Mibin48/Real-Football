// @ts-check
import { describe, it, expect } from 'vitest';
import rawTuning from '../src/config/tuning.json' with { type: 'json' };
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, resetBall } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { applyKick } from '../src/sim/ballActions.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { createRng, nextRange } from '../src/sim/rng.js';

const tuning = loadTuning({
  ...rawTuning,
  ballControl: { ...rawTuning.ballControl, enabled: false },
  defending: { ...rawTuning.defending, enabled: false },
  goalkeeper: { ...rawTuning.goalkeeper, enabled: false },
});
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('goalColliders', () => {
  it('12. CCD: 20-45 m/s shots aimed within post+radius never tunnel past goal line in one step', () => {
    const rng = createRng(555);
    const postX = pitch.halfLength;
    const postZ = pitch.halfGoalWidth;
    const startX = postX - 5;
    const span = tuning.ball.postRadius + tuning.ball.radius;

    for (let trial = 0; trial < 1000; trial++) {
      const s = createMatchState(100 + trial, tuning, pitch);
      const speed = nextRange(rng, 20, 45);
      const zOffset = nextRange(rng, -span * 0.9, span * 0.9);
      const yTarget = nextRange(rng, 0.2, pitch.goalHeight - 0.1);

      resetBall(s, tuning, startX, postZ + zOffset);
      s.ball.pos[1] = yTarget;
      s.ball.prevPos[1] = yTarget;
      applyKick(s, speed, 0, 0, 0, 0, 0, 9, tuning);
      drainEvents(s, () => {});

      let hitPost = false;
      let passedBehindPost = false;
      for (let i = 0; i < 60; i++) {
        const prevX = s.ball.pos[0];
        physicsStep(s, dt, tuning, pitch);
        drainEvents(s, (slot) => {
          if (slot.type === EVENT_TYPES.POST_HIT) hitPost = true;
        });
        // Check if ball jumped from strictly in front of post to strictly behind post without hitting
        if (
          !hitPost &&
          prevX < postX - tuning.ball.postRadius - tuning.ball.radius &&
          s.ball.pos[0] > postX + tuning.ball.postRadius + tuning.ball.radius &&
          Math.abs(s.ball.pos[2] - postZ) < span * 0.85 &&
          s.ball.pos[1] < pitch.goalHeight
        ) {
          passedBehindPost = true;
        }
      }

      expect(passedBehindPost).toBe(false);
    }
  });

  it('13. Net pocket latches 35 m/s and 15 m/s into +x and -x goals, stretches 0.5-0.75 m at 35 m/s, settles inside', () => {
    const verifyGoalShot = (/** @type {number} */ speed, /** @type {1 | -1} */ dir) => {
      const s = createMatchState(321, tuning, pitch);
      const startX = dir * (pitch.halfLength - 12);
      resetBall(s, tuning, startX, 0);
      s.ball.pos[1] = 0.5;
      s.ball.prevPos[1] = 0.5;

      const az = dir === 1 ? 0 : 180;
      const el = 6;
      applyKick(s, speed, el, az, 0, 0, dir === 1 ? 0 : 1, dir === 1 ? 9 : 20, tuning);
      drainEvents(s, () => {});

      let goalEvents = 0;
      let maxStretch = 0;
      const totalSteps = 10 * tuning.loop.physicsHz;
      for (let i = 0; i < totalSteps; i++) {
        physicsStep(s, dt, tuning, pitch);
        if (s.ball.netStretch > maxStretch) maxStretch = s.ball.netStretch;
        drainEvents(s, (slot) => {
          if (slot.type === EVENT_TYPES.GOAL_SCORED) goalEvents++;
        });
        if (s.ball.goalLatched === 1) {
          // Once latched, never leaves pocket
          expect(Math.abs(s.ball.pos[0])).toBeGreaterThanOrEqual(pitch.halfLength);
          expect(Math.abs(s.ball.pos[0])).toBeLessThanOrEqual(
            pitch.halfLength + pitch.goalDepth + tuning.ball.netStretchMax + 0.01
          );
          expect(Math.abs(s.ball.pos[2])).toBeLessThanOrEqual(pitch.halfGoalWidth + tuning.ball.netStretchMax);
        }
      }

      expect(s.ball.goalLatched).toBe(1);
      expect(s.ball.lastGoalSide).toBe(dir);
      expect(goalEvents).toBe(1);
      if (dir === 1) {
        expect(s.score.A).toBe(1);
        expect(s.score.B).toBe(0);
      } else {
        expect(s.score.B).toBe(1);
        expect(s.score.A).toBe(0);
      }
      expect(s.ball.pos[1]).toBeCloseTo(tuning.ball.radius, 3);
      if (speed === 35) {
        expect(maxStretch).toBeGreaterThanOrEqual(0.5);
        expect(maxStretch).toBeLessThanOrEqual(0.75);
      }
    };

    verifyGoalShot(35, 1);
    verifyGoalShot(15, 1);
    verifyGoalShot(35, -1);
    verifyGoalShot(15, -1);
  });

  it('14. Inside-post bias increases goal share by >= 15 percentage points on grazing shots', () => {
    const runBatch = (/** @type {0 | 1} */ biasFlag) => {
      const customTuning = JSON.parse(JSON.stringify(tuning));
      customTuning.ball.insidePostBias = biasFlag;
      const cfg = loadTuning(customTuning);
      const rng = createRng(888);

      let goals = 0;
      const shots = 300;
      const startX = pitch.halfLength - 7;
      const postZ = pitch.halfGoalWidth;

      for (let i = 0; i < shots; i++) {
        const s = createMatchState(1000 + i, cfg, pitch);
        resetBall(s, cfg, startX, 0);
        s.ball.pos[1] = 1.0;
        s.ball.prevPos[1] = 1.0;
        // Grazing inside edge of far (+Z) post: target z in [postZ - 0.14, postZ - 0.04]
        const targetZ = postZ - nextRange(rng, 0.04, 0.14);
        const az = (Math.atan2(targetZ, 7) * 180) / Math.PI;
        const el = nextRange(rng, -1, 3);
        applyKick(s, 22, el, az, 0, 0, 0, 9, cfg);
        drainEvents(s, () => {});

        for (let step = 0; step < 3 * cfg.loop.physicsHz; step++) {
          physicsStep(s, dt, cfg, pitch);
          drainEvents(s, () => {});
          if (s.ball.goalLatched === 1 || s.ball.sleeping === 1) break;
        }
        if (s.ball.goalLatched === 1) goals++;
      }

      return goals / shots;
    };

    const shareOff = runBatch(0);
    const shareOn = runBatch(1);
    expect(shareOn - shareOff).toBeGreaterThanOrEqual(0.15);
  }, 15000);
});
