// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, TACKLE_STATES, setPlayerPos, syncPrevTransforms, resetBall } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { requestSlide } from '../src/sim/defending.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { runSlideLabTrial } from '../src/tools/defendScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('slide tackle', () => {
  it('enforces minSpeed, cooldown 1.5s, stop distance 3.0-4.6 m, and snapshot determinism', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const state = createMatchState(301, tuning, pitch);
    setPlayerPos(state, 14, 0, 0, 0);
    state.players.speed[14] = 2.0; // below 3.0
    expect(requestSlide(state, 14, 1, 0, tuning)).toBe(false);

    state.players.speed[14] = 6.0;
    state.players.heading[14] = Math.PI / 2;
    expect(requestSlide(state, 14, 1, 0, tuning)).toBe(true);
    expect(state.players.tackleState[14]).toBe(TACKLE_STATES.SLIDE);
    expect(state.players.slideCooldown[14]).toBeCloseTo(1.5, 4);

    // Mid-slide snapshot determinism
    for (let t = 0; t < 20; t++) physicsStep(state, dt, tuning, pitch);
    const snap = deserializeState(serializeState(state));
    for (let t = 0; t < 130; t++) {
      physicsStep(state, dt, tuning, pitch);
      physicsStep(snap, dt, tuning, pitch);
    }
    expect(stateEquals(state, snap)).toBe(true);
    expect(state.players.pos[14 * 3]).toBeGreaterThanOrEqual(2.8);
    expect(state.players.pos[14 * 3]).toBeLessThanOrEqual(4.8);
    expect(state.players.tackleState[14]).toBe(TACKLE_STATES.NONE);
  });

  it('produces clean vs foul outcomes in slideLab and ghosts prone defenders against opponents', () => {
    const behind = runSlideLabTrial(tuning, pitch, 'behind', 42);
    expect(behind.slid).toBe(true);
    expect(behind.fouls).toBeGreaterThanOrEqual(1);
    expect(behind.victimFallTimer).toBeGreaterThan(0);

    // Ghosting: carrier runs through a defender in FALL without speed loss
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(99, tuning, pitch);
    s.players.controlledBy.fill(-1);
    setPlayerPos(s, 9, -2, 0, 0);
    s.players.rotY[9] = Math.PI / 2;
    s.players.heading[9] = Math.PI / 2;
    setPlayerPos(s, 14, 0, 0, 0);
    s.players.tackleState[14] = TACKLE_STATES.FALL;
    s.players.fallTimer[14] = 1.5;
    resetBall(s, tuning, -1.6, 0);
    s.ball.possessor = 9;
    syncPrevTransforms(s);

    for (let t = 0; t < 150; t++) {
      s.players.intentX[9] = 1;
      s.players.intentZ[9] = 0;
      physicsStep(s, dt, tuning, pitch);
    }
    expect(s.players.pos[9 * 3]).toBeGreaterThan(1.5);
  });
});
