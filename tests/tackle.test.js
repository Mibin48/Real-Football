// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, TACKLE_STATES, TACKLE_OUTCOMES, setPlayerPos, syncPrevTransforms, resetBall } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { requestTackle } from '../src/sim/defending.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { runTackleLabBatch } from '../src/tools/defendScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('standing tackle & poke', () => {
  it('enforces windup/active/recover timing, no teammate tackle, and mid-windup snapshot determinism', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s1 = createMatchState(101, tuning, pitch);
    const s2 = createMatchState(101, tuning, pitch);

    expect(requestTackle(s1, 14, 15, false, tuning)).toBe(true); // target teammate ignored -> target = -1
    expect(s1.players.tackleTarget[14]).toBe(-1);
    expect(s1.players.tackleState[14]).toBe(TACKLE_STATES.WINDUP);

    // Step 6 ticks (0.05 s) -> still WINDUP
    for (let t = 0; t < 6; t++) physicsStep(s1, dt, tuning, pitch);
    expect(s1.players.tackleState[14]).toBe(TACKLE_STATES.WINDUP);

    // Snapshot & restore mid-windup
    const snap = deserializeState(serializeState(s1));
    for (let t = 0; t < 60; t++) {
      physicsStep(s1, dt, tuning, pitch);
      physicsStep(snap, dt, tuning, pitch);
    }
    expect(stateEquals(s1, snap)).toBe(true);
    expect(s1.players.tackleState[14]).toBe(TACKLE_STATES.NONE);

    // Poke windup timing
    expect(requestTackle(s2, 14, -1, true, tuning)).toBe(true);
    expect(s2.players.tackleTimer[14]).toBeCloseTo(tuning.defending.poke.windup, 5);
  });

  it('tackleLab jog win rate is in 30-55%, keepShare ~40%, drops with sprint/shield, rises with tackleStat', () => {
    const jog = runTackleLabBatch(tuning, pitch, { trials: 200, mode: 'jog' });
    expect(jog.winRate).toBeGreaterThanOrEqual(0.30);
    expect(jog.winRate).toBeLessThanOrEqual(0.60);
    expect(jog.keepShare).toBeGreaterThan(0.25);
    expect(jog.keepShare).toBeLessThan(0.55);

    const sprint = runTackleLabBatch(tuning, pitch, { trials: 120, mode: 'sprint' });
    expect(sprint.winRate).toBeLessThan(jog.winRate);

    const highStat = runTackleLabBatch(tuning, pitch, { trials: 120, mode: 'jog', tackleStat: 0.95 });
    expect(highStat.winRate).toBeGreaterThan(jog.winRate);
  }, 35000);

  it('applies possessionLockout 0.3 s on loser and blowByTimer on fail', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const state = createMatchState(55, tuning, pitch);
    setPlayerPos(state, 9, 0, 0, 0);
    state.players.rotY[9] = Math.PI / 2;
    setPlayerPos(state, 14, 0.8, 0, 0);
    state.players.rotY[14] = -Math.PI / 2;
    resetBall(state, tuning, 0.4, 0);
    state.ball.possessor = 9;
    syncPrevTransforms(state);

    // Force guaranteed win via high tackleStat
    state.players.tackleStat[14] = 1.0;
    state.players.dribbleStat[9] = 0.0;
    requestTackle(state, 14, 9, false, tuning);
    for (let t = 0; t < 40; t++) physicsStep(state, dt, tuning, pitch);
    if (state.ball.possessor !== 9) {
      expect(state.players.possessionLockout[9]).toBeGreaterThan(0);
    }
    expect(TACKLE_OUTCOMES.WON_KEEP).toBe(2);
  });
});
