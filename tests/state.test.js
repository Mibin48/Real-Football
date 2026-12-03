// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import {
  createMatchState,
  ROLES,
  getPlayerX,
  getPlayerY,
  getPlayerZ,
} from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { stateEquals } from '../src/sim/serialize.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('matchState', () => {
  it('initializes typed arrays with exact types/lengths, GK at 0 and 11, and in-bounds positions', () => {
    const state = createMatchState(12345, tuning, pitch);

    expect(state.players.count).toBe(22);
    expect(state.players.team).toBeInstanceOf(Uint8Array);
    expect(state.players.role).toBeInstanceOf(Uint8Array);
    expect(state.players.pos).toBeInstanceOf(Float64Array);
    expect(state.players.prevPos).toBeInstanceOf(Float64Array);
    expect(state.players.vel).toBeInstanceOf(Float64Array);
    expect(state.players.rotY).toBeInstanceOf(Float64Array);
    expect(state.players.prevRotY).toBeInstanceOf(Float64Array);
    expect(state.players.animState).toBeInstanceOf(Uint8Array);
    expect(state.players.animTime).toBeInstanceOf(Float32Array);
    expect(state.players.stamina).toBeInstanceOf(Float32Array);
    expect(state.players.controlledBy).toBeInstanceOf(Int8Array);
    expect(state.players.task).toBeInstanceOf(Uint8Array);

    expect(state.players.pos.length).toBe(66);
    expect(state.players.role[0]).toBe(ROLES.GK);
    expect(state.players.role[11]).toBe(ROLES.GK);

    for (let i = 0; i < 22; i++) {
      const x = getPlayerX(state, i);
      const y = getPlayerY(state, i);
      const z = getPlayerZ(state, i);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      expect(Math.abs(x)).toBeLessThanOrEqual(pitch.halfLength);
      expect(Math.abs(z)).toBeLessThanOrEqual(pitch.halfWidth);
      expect(state.players.stamina[i]).toBe(1.0);
      const expectedSlot =
        state.players.team[i] === 0 && state.players.role[i] === ROLES.ST && i === 9 ? 0 : -1;
      expect(state.players.controlledBy[i]).toBe(expectedSlot);
    }
  });

  it('is deterministic over 10,000 physics steps with same seed', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s1 = createMatchState(12345, tuning, pitch);
    const s2 = createMatchState(12345, tuning, pitch);

    for (let i = 0; i < 10_000; i++) {
      physicsStep(s1, dt, tuning, pitch);
      physicsStep(s2, dt, tuning, pitch);
    }

    expect(stateEquals(s1, s2)).toBe(true);
  });
});
