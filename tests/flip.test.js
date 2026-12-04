// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { applyKick } from '../src/sim/ballActions.js';
import { sideOfTeam, attackSign } from '../src/sim/sides.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('sides & half-time flip mirror property', () => {
  it('mirrors pass, shot/goal, and attack directions cleanly between flip=0 and flip=1', () => {
    expect(sideOfTeam({ match: { flip: 0 } }, 0)).toBe('A');
    expect(sideOfTeam({ match: { flip: 0 } }, 1)).toBe('B');
    expect(sideOfTeam({ match: { flip: 1 } }, 0)).toBe('B');
    expect(sideOfTeam({ match: { flip: 1 } }, 1)).toBe('A');
    expect(attackSign({ match: { flip: 0 } }, 0)).toBe(1);
    expect(attackSign({ match: { flip: 1 } }, 0)).toBe(-1);

    const dt = 1 / tuning.loop.physicsHz;
    // W0: flip = 0, Team 0 (player 9) scores into +X goal
    const w0 = createMatchState(901, tuning, pitch);
    // W1: flip = 1, Team 1 (player 20) scores into +X goal (mirrored)
    const w1 = createMatchState(901, tuning, pitch);
    w1.match.flip = 1;

    for (const [w, idx, team] of /** @type {const} */ ([[w0, 9, 0], [w1, 20, 1]])) {
      w.phase = PHASES.OPEN_PLAY;
      for (let i = 0; i < 22; i++) setPlayerPos(w, i, -40, 0, -25);
      setPlayerPos(w, idx, pitch.halfLength - 15, 0, 0);
      w.ball.pos[0] = pitch.halfLength - 14.5;
      w.ball.pos[1] = tuning.ball.radius;
      w.ball.pos[2] = 0;
      syncPrevTransforms(w);
      applyKick(w, 28, 8, 0, 5, 0, team, idx, tuning);
      w.players.possessionLockout[idx] = 0.3;
    }

    for (let t = 0; t < 180; t++) {
      physicsStep(w0, dt, tuning, pitch);
      physicsStep(w1, dt, tuning, pitch);
    }
    expect(w0.score.A).toBe(1);
    expect(w1.score.B).toBe(1);
    expect(Math.abs(w0.ball.pos[0] - w1.ball.pos[0])).toBeLessThan(1e-6);
  });
});
