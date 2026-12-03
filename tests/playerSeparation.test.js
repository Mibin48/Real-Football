// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { stepPlayers } from '../src/sim/locomotion.js';
import { resolvePlayerSeparation } from '../src/sim/playerSeparation.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('playerSeparation', () => {
  it('sprinting player driven into stationary player for 3 s never exceeds maxOverlap', () => {
    const s = createMatchState(123, tuning, pitch);
    // Move all players away except 9 (controlled) and 10 (stationary)
    for (let i = 0; i < 22; i++) {
      if (i !== 9 && i !== 10) setPlayerPos(s, i, -40 + (i % 4) * 4, 0, -25 + Math.floor(i / 4) * 4);
    }
    setPlayerPos(s, 9, 0, 0, 0);
    setPlayerPos(s, 10, 3, 0, 0);
    syncPrevTransforms(s);

    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;

    const minDist = 2 * tuning.player.capsuleRadius;
    for (let t = 0; t < 3 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      const d = Math.hypot(
        s.players.pos[10 * 3] - s.players.pos[9 * 3],
        s.players.pos[10 * 3 + 2] - s.players.pos[9 * 3 + 2]
      );
      const overlap = minDist - d;
      expect(overlap).toBeLessThanOrEqual(tuning.player.maxOverlap);
    }
  });

  it('removes inbound relative velocity and reduces speeds by 30% when relSpeed > 6 m/s', () => {
    const s = createMatchState(123, tuning, pitch);
    for (let i = 0; i < 22; i++) {
      if (i !== 9 && i !== 10) setPlayerPos(s, i, -40 + (i % 4) * 4, 0, -25 + Math.floor(i / 4) * 4);
    }
    setPlayerPos(s, 9, 0, 0, 0);
    setPlayerPos(s, 10, 0.5, 0, 0);
    s.players.vel[9 * 3] = 8.0;
    s.players.vel[10 * 3] = 0;
    s.players.speed[9] = 8.0;
    s.players.speed[10] = 0;

    resolvePlayerSeparation(s, tuning);
    // After inelastic normal removal, both have ~4.0 m/s along +X, then * (1 - 0.3) = 2.8 m/s
    expect(s.players.vel[9 * 3]).toBeCloseTo(2.8, 3);
    expect(s.players.vel[10 * 3]).toBeCloseTo(2.8, 3);
  });

  it('separates two overlapping players within 0.5 s with no NaN', () => {
    const s = createMatchState(123, tuning, pitch);
    for (let i = 0; i < 22; i++) {
      if (i !== 9 && i !== 10) setPlayerPos(s, i, -40 + (i % 4) * 4, 0, -25 + Math.floor(i / 4) * 4);
    }
    setPlayerPos(s, 9, 0, 0, 0);
    setPlayerPos(s, 10, 0, 0, 0);
    syncPrevTransforms(s);

    for (let t = 0; t < Math.round(0.5 * tuning.loop.physicsHz); t++) {
      stepPlayers(s, dt, tuning, pitch);
    }
    const d = Math.hypot(
      s.players.pos[10 * 3] - s.players.pos[9 * 3],
      s.players.pos[10 * 3 + 2] - s.players.pos[9 * 3 + 2]
    );
    expect(Number.isFinite(d)).toBe(true);
    expect(d).toBeGreaterThanOrEqual(2 * tuning.player.capsuleRadius - 0.01);
  });

  it('resolves 22 players packed in a 6 m circle below maxOverlap within 2 s', () => {
    const s = createMatchState(123, tuning, pitch);
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const r = (i % 3) * 0.5;
      setPlayerPos(s, i, Math.cos(a) * r, 0, Math.sin(a) * r);
    }
    syncPrevTransforms(s);

    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
    }

    const minDist = 2 * tuning.player.capsuleRadius;
    for (let i = 0; i < 21; i++) {
      for (let j = i + 1; j < 22; j++) {
        const d = Math.hypot(
          s.players.pos[j * 3] - s.players.pos[i * 3],
          s.players.pos[j * 3 + 2] - s.players.pos[i * 3 + 2]
        );
        expect(minDist - d).toBeLessThanOrEqual(tuning.player.maxOverlap);
      }
    }
  });
});
