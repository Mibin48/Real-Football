// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, getPlayerX, getPlayerZ } from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { EVENT_TYPES, drainEvents } from '../src/sim/events.js';
import { stateEquals } from '../src/sim/serialize.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('scenarios', () => {
  it('defines 30 scenarios with valid, separated, deterministic placements and emits SCENARIO_LOADED', () => {
    expect(SCENARIOS.length).toBe(30);
    const parkedIds = new Set([
      'dribbleLab',
      'dribbleShield',
      'trapLab',
      'ballLabEmpty',
      'passLab',
      'runnerLab',
      'crossLab',
      'oneTouchLab',
      'shootLab',
      'shotTypesLab',
      'headerLab',
      'volleyLab',
      'tackleLab',
      'slideLab',
      'gkLab',
      'foulLab',
      'boxFoulLab',
      'advantageLab',
      'outLab',
    ]);

    const clampOut = { x: 0, y: 0, z: 0 };

    for (const scenario of SCENARIOS) {
      const s1 = createMatchState(12345, tuning, pitch);
      const s2 = createMatchState(12345, tuning, pitch);

      scenario.apply(s1, pitch, tuning);
      scenario.apply(s2, pitch, tuning);

      expect(s1.scenario.id).toBe(scenario.id);
      expect(stateEquals(s1, s2)).toBe(true);

      // Verify SCENARIO_LOADED emitted
      /** @type {number[]} */
      const types = [];
      drainEvents(s1, (slot) => types.push(slot.type));
      expect(types).toContain(EVENT_TYPES.SCENARIO_LOADED);

      // Ball finite and inside pitch
      const bx = s1.ball.pos[0];
      const by = s1.ball.pos[1];
      const bz = s1.ball.pos[2];
      expect(Number.isFinite(bx) && Number.isFinite(by) && Number.isFinite(bz)).toBe(true);
      pitch.clampToPitch({ x: bx, y: by, z: bz }, 0, clampOut);
      expect(clampOut.x).toBe(bx);
      expect(clampOut.z).toBe(bz);

      // All 22 players finite, inside pitch, and pairwise distance >= 0.5 m
      for (let i = 0; i < 22; i++) {
        const xi = getPlayerX(s1, i);
        const zi = getPlayerZ(s1, i);
        expect(Number.isFinite(xi) && Number.isFinite(zi)).toBe(true);
        if (!parkedIds.has(scenario.id)) {
          pitch.clampToPitch({ x: xi, y: 0, z: zi }, 0, clampOut);
          expect(clampOut.x, `${scenario.id} player ${i} x out of pitch`).toBe(xi);
          expect(clampOut.z, `${scenario.id} player ${i} z out of pitch`).toBe(zi);
        }

        for (let j = i + 1; j < 22; j++) {
          const dx = xi - getPlayerX(s1, j);
          const dz = zi - getPlayerZ(s1, j);
          const dist = Math.hypot(dx, dz);
          expect(
            dist,
            `${scenario.id} players ${i} & ${j} too close (${dist.toFixed(3)} m)`
          ).toBeGreaterThanOrEqual(0.5);
        }
      }
    }
  });
});
