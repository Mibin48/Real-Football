// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('serializeState / deserializeState', () => {
  it('JSON round-trip preserves typed array constructors and values', () => {
    const state = createMatchState(999, tuning, pitch);
    const dt = 1 / tuning.loop.physicsHz;
    for (let i = 0; i < 120; i++) {
      physicsStep(state, dt, tuning);
    }

    const json = JSON.stringify(serializeState(state));
    const restored = deserializeState(JSON.parse(json));

    expect(restored.ball.pos).toBeInstanceOf(Float64Array);
    expect(restored.players.stamina).toBeInstanceOf(Float32Array);
    expect(restored.players.team).toBeInstanceOf(Uint8Array);
    expect(restored.players.controlledBy).toBeInstanceOf(Int8Array);
    expect(stateEquals(state, restored)).toBe(true);
  });

  it('snapshot at tick N restored and stepped 500 ticks equals uninterrupted run', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const uninterrupted = createMatchState(42, tuning, pitch);
    const snapSource = createMatchState(42, tuning, pitch);

    const N = 250;
    for (let i = 0; i < N; i++) {
      physicsStep(uninterrupted, dt, tuning);
      physicsStep(snapSource, dt, tuning);
    }

    const json = JSON.stringify(serializeState(snapSource));
    const restored = deserializeState(JSON.parse(json));

    for (let i = 0; i < 500; i++) {
      physicsStep(uninterrupted, dt, tuning);
      physicsStep(restored, dt, tuning);
    }

    expect(stateEquals(uninterrupted, restored)).toBe(true);
  });
});
