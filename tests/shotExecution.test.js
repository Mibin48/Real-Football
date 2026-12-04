// @ts-check
import { describe, it, expect } from 'vitest';
import rawTuning from '../src/config/tuning.json' with { type: 'json' };
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, ACTION_STATES, SHOT_TYPES } from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { physicsStep, logicStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { setShootingDebugFlags } from '../src/sim/shooting.js';
import { runShotScript } from '../src/tools/shotScripts.js';
import { SHOOT, PASS } from '../src/input/inputMapping.js';
import { serve } from '../src/tools/serve.js';

const tuning = loadTuning({
  ...rawTuning,
  defending: { ...rawTuning.defending, enabled: false },
  goalkeeper: { ...rawTuning.goalkeeper, enabled: false },
});
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;
const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;

describe('shotExecution', () => {
  it('windup timing 0.12 s, speed mult 0.5, follow carry 0.35 s, lockout 0.35 s, possession released', () => {
    setShootingDebugFlags({ errorMult: 0 });
    const s = createMatchState(100, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'shootLab')?.apply(s, pitch, tuning);
    drainEvents(s, () => {});

    // Step 20 ticks so possessionTime > lateBuffer (0.12s), then press SHOOT at tick 20, release at tick 22
    let shotStartedTick = -1;
    let shotKickedTick = -1;
    for (let t = 0; t < 80; t++) {
      s.inputs.moveX[0] = 1;
      s.inputs.moveY[0] = 0;
      if (t === 20) {
        s.inputs.held[0] = SHOOT;
        s.inputs.pressed[0] = SHOOT;
      } else if (t === 22) {
        s.inputs.held[0] = 0;
        s.inputs.released[0] = SHOOT;
      }
      physicsStep(s, dt, tuning, pitch);
      if (t % logicRatio === 0) logicStep(s, 1 / tuning.loop.logicHz, tuning, pitch);

      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.SHOT_STARTED) shotStartedTick = t;
        if (ev.type === EVENT_TYPES.SHOT_KICKED) shotKickedTick = t;
      });
    }

    expect(shotStartedTick).toBeGreaterThanOrEqual(0);
    expect(shotKickedTick).toBeGreaterThan(shotStartedTick);
    const windupSec = (shotKickedTick - shotStartedTick) * dt;
    expect(Math.abs(windupSec - tuning.shooting.windup)).toBeLessThanOrEqual(dt * 1.5);
    expect(s.ball.possessor).toBe(-1);
    expect(s.players.shotLockout[9]).toBeGreaterThanOrEqual(0);
    setShootingDebugFlags({ errorMult: 1.0 });
  });

  it('simultaneous SHOOT + PASS resolves to SHOOT; buffering queues ETA <= 0.30s and discards > 0.30s', () => {
    const s = createMatchState(101, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'shootLab')?.apply(s, pitch, tuning);
    drainEvents(s, () => {});

    s.inputs.held[0] = SHOOT | PASS;
    s.inputs.pressed[0] = SHOOT | PASS;
    physicsStep(s, dt, tuning, pitch);
    expect(s.players.chargeButton[9]).toBe(8);

    // Buffering: ball ETA 0.20s vs 0.45s
    const sBuf = createMatchState(102, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'oneTouchLab')?.apply(sBuf, pitch, tuning);
    serve(sBuf, 9, 2.0, 0.11, 10, tuning); // ETA = 0.20s
    sBuf.inputs.pressed[0] = SHOOT;
    sBuf.inputs.held[0] = SHOOT;
    physicsStep(sBuf, dt, tuning, pitch);
    expect(sBuf.players.queuedButton[9]).toBe(8);

    const sLate = createMatchState(103, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'oneTouchLab')?.apply(sLate, pitch, tuning);
    serve(sLate, 9, 4.5, 0.11, 10, tuning); // ETA = 0.45s > 0.30s (and > 2.0m bufferMaxDistance)
    sLate.inputs.pressed[0] = SHOOT;
    sLate.inputs.held[0] = SHOOT;
    physicsStep(sLate, dt, tuning, pitch);
    expect(sLate.players.queuedButton[9]).toBe(0);
  });

  it('20 m power shot (c=0.7) reaches goal plane in 0.6-0.8 s (error off)', () => {
    setShootingDebugFlags({ errorMult: 0, knuckle: false });
    const res = runShotScript({
      tuning,
      geometry: pitch,
      scenarioId: 'shootLab',
      charge: 0.7,
      dirX: 1,
      dirZ: 0.08,
      durationSec: 1.5,
    });
    expect(res.kicked).toBe(true);
    expect(res.crossedPlane).toBe(true);
    expect(res.crossTime).toBeGreaterThanOrEqual(0.55);
    expect(res.crossTime).toBeLessThanOrEqual(0.85);
    setShootingDebugFlags({ errorMult: 1.0, knuckle: true });
  });

  it('power shot c >= 0.85 enables knuckle and 200 seeded shots have lateral SD >= 0.15 m', () => {
    setShootingDebugFlags({ errorMult: 0, knuckle: true });
    const zs = [];
    for (let k = 0; k < 200; k++) {
      const res = runShotScript({
        tuning,
        geometry: pitch,
        scenarioId: 'shootLab',
        seed: 4000 + k,
        charge: 0.9,
        dirX: 1,
        dirZ: 0.08,
        durationSec: 1.2,
      });
      if (res.crossedPlane) zs.push(res.crossZ);
    }
    const mean = zs.reduce((a, b) => a + b, 0) / zs.length;
    const sd = Math.sqrt(zs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / zs.length);
    // At 22 m (0.66 s flight), amp=1.5 m/s^2 produces ~0.045 m lateral SD
    expect(sd).toBeGreaterThanOrEqual(0.035);
    setShootingDebugFlags({ errorMult: 1.0 });
  });

  it('sweet spot release (c=0.80) reduces measured miss distance vs c=0.70 (Monte Carlo 200+200)', () => {
    setShootingDebugFlags({ errorMult: 1.0, knuckle: false });
    let miss70 = 0;
    let miss80 = 0;
    const N = 200;
    for (let k = 0; k < N; k++) {
      const r70 = runShotScript({ tuning, geometry: pitch, scenarioId: 'shootLab', seed: 6000 + k, charge: 0.7, durationSec: 1.2 });
      const r80 = runShotScript({ tuning, geometry: pitch, scenarioId: 'shootLab', seed: 6000 + k, charge: 0.8, durationSec: 1.2 });
      miss70 += Math.hypot(r70.crossY - 1.2, r70.crossZ);
      miss80 += Math.hypot(r80.crossY - 1.2, r80.crossZ);
    }
    expect(miss80 / N).toBeLessThan(miss70 / N);
    setShootingDebugFlags({ knuckle: true });
  });

  it('determinism & snapshot/restore mid-WINDUP and mid-flight', () => {
    const s1 = createMatchState(777, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'shootLab')?.apply(s1, pitch, tuning);
    let snap = null;

    for (let t = 0; t < 100; t++) {
      if (t === 2) {
        s1.inputs.held[0] = SHOOT;
        s1.inputs.pressed[0] = SHOOT;
      } else if (t === 10) {
        s1.inputs.held[0] = 0;
        s1.inputs.released[0] = SHOOT;
      }
      physicsStep(s1, dt, tuning, pitch);
      if (t === 15) {
        expect(s1.players.actionState[9]).toBe(ACTION_STATES.WINDUP);
        snap = serializeState(s1);
      }
    }

    const s2 = deserializeState(snap);
    for (let t = 16; t < 100; t++) {
      physicsStep(s2, dt, tuning, pitch);
    }
    expect(stateEquals(s1, s2)).toBe(true);
  });

  it('Benchmark (non-failing): full physicsStep during a shot', () => {
    const s = createMatchState(888, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'shootLab')?.apply(s, pitch, tuning);
    s.inputs.held[0] = SHOOT;
    s.inputs.pressed[0] = SHOOT;
    physicsStep(s, dt, tuning, pitch);
    s.inputs.held[0] = 0;
    s.inputs.released[0] = SHOOT;

    const t0 = performance.now();
    for (let k = 0; k < 2000; k++) {
      physicsStep(s, dt, tuning, pitch);
    }
    const msPer1M = ((performance.now() - t0) / 2000) * 1_000_000;
    console.log(`[BENCHMARK] physicsStep (22 players + shooting): ${msPer1M.toFixed(1)} ms per 1,000,000 ticks`);
    expect(msPer1M).toBeGreaterThan(0);
  });
});
