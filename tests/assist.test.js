// @ts-check
import { describe, it, expect } from 'vitest';
import rawTuning from '../src/config/tuning.json' with { type: 'json' };
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, TEAM_A_FACING_Y, ROLES } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { computeAssist } from '../src/sim/passMath.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('assist', () => {
  it('enforces cone rejection by assist level, GK exclusion, and neutral stick uses facing', () => {
    const s = createMatchState(1, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y; // +x

    // Teammate at 35 deg off +x -> accepted by high (40 deg), rejected by low (12 deg)
    const ang35 = (35 * Math.PI) / 180;
    setPlayerPos(s, 10, Math.cos(ang35) * 14, 0, Math.sin(ang35) * 14);

    const out = { target: -1, score: 0, openness: 1, aimX: 0, aimZ: 0 };
    computeAssist(s, 9, 1, 0, 0, -1, tuning, out);
    expect(out.target).toBe(10);

    const lowTuning = loadTuning({
      ...rawTuning,
      passing: { ...rawTuning.passing, assistLevel: 'low' },
    });
    computeAssist(s, 9, 1, 0, 0, -1, lowTuning, out);
    expect(out.target).toBe(-1);

    // Neutral stick uses facing with neutralCone (15 deg): 35 deg rejected, 10 deg accepted
    computeAssist(s, 9, 0, 0, 0, -1, tuning, out);
    expect(out.target).toBe(-1);
    const ang10 = (10 * Math.PI) / 180;
    setPlayerPos(s, 8, Math.cos(ang10) * 14, 0, Math.sin(ang10) * 14);
    computeAssist(s, 9, 0, 0, 0, -1, tuning, out);
    expect(out.target).toBe(8);

    // GK exclusion when outfielder is in cone; GK fallback only when aimed at GK and no outfielder
    s.players.role[0] = ROLES.GK;
    setPlayerPos(s, 0, -15, 0, 0);
    computeAssist(s, 9, -1, 0, 0, -1, tuning, out);
    expect(out.target).toBe(0);
  });

  it('pressure-inverted w_prog: under pressure open backward beats covered forward; no pressure forward wins', () => {
    const s = createMatchState(2, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;

    // Forward teammate 14 m ahead, backward teammate 14 m behind (both in cone if stick aims slightly?)
    // Forward teammate at (14, 2) and open teammate at (8, 9) — both inside 40 deg cone of stick (0.92, 0.39)
    setPlayerPos(s, 10, 14, 0, 2); // forward (+x)
    setPlayerPos(s, 8, 8, 0, 9); // less forward, open

    // Defender blocking lane to 10
    setPlayerPos(s, 12, 7, 0, 1);

    const out = { target: -1, score: 0, openness: 1, aimX: 0, aimZ: 0 };
    // Put defender near passer -> P_local >= 1 -> open teammate 8 wins
    setPlayerPos(s, 13, 0, 0, -2.0);
    computeAssist(s, 9, 0.92, 0.39, 0, -1, tuning, out);
    expect(out.target).toBe(8);

    // Remove lane blocker & local pressure -> forward teammate 10 wins
    setPlayerPos(s, 12, 0, 0, 40);
    setPlayerPos(s, 13, 0, 0, 42);
    computeAssist(s, 9, 0.92, 0.39, 0, -1, tuning, out);
    expect(out.target).toBe(10);
  });

  it('hysteresis keeps previous target and manualBreakout halves alpha', () => {
    const s = createMatchState(3, tuning, pitch);
    parkPlayers(s, pitch);
    setPlayerPos(s, 9, 0, 0, 0);
    setPlayerPos(s, 10, 14, 0, 2);
    setPlayerPos(s, 8, 14, 0, -1.5);

    const out = { target: -1, score: 0, openness: 1, aimX: 0, aimZ: 0 };
    computeAssist(s, 9, 1, 0, 0, 10, tuning, out);
    expect(out.target).toBe(10); // hysteresis keeps 10 over slightly closer-to-axis 8

    // Full stick (> 0.6) halves alpha compared to 0.5 stick
    computeAssist(s, 9, 0.5, 0, 0, 10, tuning, out);
    const zHalf = Math.abs(out.aimZ);
    computeAssist(s, 9, 1.0, 0, 0, 10, tuning, out);
    const zFull = Math.abs(out.aimZ);
    expect(zFull).toBeLessThan(zHalf);
  });
});
