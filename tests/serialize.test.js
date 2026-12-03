// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { applyKick } from '../src/sim/ballActions.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('serializeState / deserializeState', () => {
  it('JSON round-trip preserves typed array constructors, values, and new ball fields', () => {
    const state = createMatchState(999, tuning, pitch);
    applyKick(state, 22, 12, 0, -10, 40, 0, 9, tuning);
    const dt = 1 / tuning.loop.physicsHz;
    for (let i = 0; i < 120; i++) {
      physicsStep(state, dt, tuning, pitch);
    }

    const json = JSON.stringify(serializeState(state));
    const restored = deserializeState(JSON.parse(json));

    expect(restored.ball.pos).toBeInstanceOf(Float64Array);
    expect(restored.players.stamina).toBeInstanceOf(Float32Array);
    expect(restored.players.team).toBeInstanceOf(Uint8Array);
    expect(restored.players.controlledBy).toBeInstanceOf(Int8Array);
    expect(restored.ball.bounceCount).toBe(state.ball.bounceCount);
    expect(restored.ball.goalLatched).toBe(state.ball.goalLatched);
    expect(restored.ball.sleeping).toBe(state.ball.sleeping);
    expect(restored.ball.contact).toBe(state.ball.contact);
    expect(restored.ball.bounceCooldown).toBe(state.ball.bounceCooldown);
    expect(restored.ball.lastGoalSide).toBe(state.ball.lastGoalSide);
    expect(restored.ball.netStretch).toBe(state.ball.netStretch);
    expect(restored.players.locoState).toBeInstanceOf(Uint8Array);
    expect(restored.players.turnTimer).toBeInstanceOf(Float32Array);
    expect(restored.players.speedStat).toBeInstanceOf(Float32Array);
    expect(restored.players.heading).toBeInstanceOf(Float64Array);
    expect(restored.players.speed).toBeInstanceOf(Float32Array);
    expect(restored.players.stridePhase).toBeInstanceOf(Float32Array);
    expect(restored.players.prevStridePhase).toBeInstanceOf(Float32Array);
    expect(restored.players.footContact).toBeInstanceOf(Uint8Array);
    expect(restored.players.accelLong).toBeInstanceOf(Float32Array);
    expect(restored.players.headingRate).toBeInstanceOf(Float32Array);
    expect(restored.inputs.moveX).toBeInstanceOf(Float32Array);
    expect(restored.inputs.pressed).toBeInstanceOf(Uint16Array);
    expect(stateEquals(state, restored)).toBe(true);
  });

  it('snapshot at tick N restored and stepped 500 ticks equals uninterrupted run', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const uninterrupted = createMatchState(42, tuning, pitch);
    const snapSource = createMatchState(42, tuning, pitch);

    applyKick(uninterrupted, 28, 10, 5, -20, 35, 0, 9, tuning);
    applyKick(snapSource, 28, 10, 5, -20, 35, 0, 9, tuning);

    const N = 250;
    for (let i = 0; i < N; i++) {
      physicsStep(uninterrupted, dt, tuning, pitch);
      physicsStep(snapSource, dt, tuning, pitch);
    }

    const json = JSON.stringify(serializeState(snapSource));
    const restored = deserializeState(JSON.parse(json));

    for (let i = 0; i < 500; i++) {
      physicsStep(uninterrupted, dt, tuning, pitch);
      physicsStep(restored, dt, tuning, pitch);
    }

    expect(stateEquals(uninterrupted, restored)).toBe(true);
  });
});
