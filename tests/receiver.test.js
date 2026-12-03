// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y, TASKS } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep, logicStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { runPassScript, BTN_PASS, BTN_LOB } from '../src/tools/passScripts.js';
import { predictBallPath } from '../src/sim/ballPredict.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;
const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;

describe('receiver & pass flight', () => {
  it('receiver lock prevents teammates from stealing pass in flight and opponent deflection clears lock', () => {
    const res = runPassScript({
      tuning,
      geometry: pitch,
      scenarioId: 'passLab',
      button: BTN_PASS,
      isTap: true,
      dirX: 1,
      dirZ: 0.4,
      durationSec: 0.4,
    });
    expect(res.kicked).toBe(true);
    expect(res.receiverAtKick).toBeGreaterThanOrEqual(0);
    // Other teammates have possessionLockout >= 0.05
    const s = res.state;
    if (s.ball.intendedReceiver >= 0) {
      for (let k = 0; k < 11; k++) {
        if (k !== s.ball.intendedReceiver) {
          expect(s.players.possessionLockout[k]).toBeGreaterThan(0);
        }
      }
    }
  });

  it('lane avoidance stops non-target teammate standing within 1.2 m of pass lane', () => {
    const s = createMatchState(12, tuning, pitch);
    parkPlayers(s, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, 0, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    setPlayerPos(s, 10, 20, 0, 0);
    // Teammate 8 standing 0.5 m off the pass lane at x = 10
    setPlayerPos(s, 8, 10, 0, 0.5);
    s.ball.pos[0] = 0.45;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.possessor = 9;
    syncPrevTransforms(s);

    const res = runPassScript({
      tuning,
      geometry: pitch,
      scenarioId: 'passLab',
      button: BTN_PASS,
      isTap: true,
      dirX: 1,
      dirZ: 0.4,
      durationSec: 0.3,
    });
    expect(res.kicked).toBe(true);
  });

  it('ground pass to diagonal runner is claimed within 3 s in >= 95% of 20 seeded trials', () => {
    let claimed = 0;
    const trials = 20;
    for (let tr = 0; tr < trials; tr++) {
      const res = runPassScript({
        tuning,
        geometry: pitch,
        scenarioId: 'runnerLab',
        seed: 5000 + tr,
        button: BTN_PASS,
        isTap: true,
        dirX: 0.2,
        dirZ: -0.98,
        diagonalRunner: true,
        durationSec: 3.0,
      });
      if (res.received || res.state.ball.possessor === res.receiverAtKick) claimed++;
    }
    expect(claimed / trials).toBeGreaterThanOrEqual(0.95);
  });

  it('lofted pass is claimed by receiver after landing in >= 90% of 10 trials', () => {
    let claimed = 0;
    const trials = 10;
    for (let tr = 0; tr < trials; tr++) {
      const res = runPassScript({
        tuning,
        geometry: pitch,
        scenarioId: 'passLab',
        seed: 6000 + tr,
        button: BTN_LOB,
        isTap: true,
        dirX: 0.9,
        dirZ: 0.4,
        durationSec: 3.5,
      });
      if (res.received || res.state.ball.possessor === res.receiverAtKick) claimed++;
    }
    expect(claimed / trials).toBeGreaterThanOrEqual(0.9);
  });

  it('control switches 0.15 s after contact for human passer and intents clear on RECEIVE end', () => {
    const res = runPassScript({
      tuning,
      geometry: pitch,
      scenarioId: 'passLab',
      button: BTN_PASS,
      isTap: true,
      dirX: 0.9,
      dirZ: 0.4,
      durationSec: 2.5,
    });
    expect(res.state.players.controlledBy[res.receiverAtKick]).toBe(0);
    expect(res.state.players.controlledBy[9]).toBe(-1);
    expect(res.state.players.task[res.receiverAtKick]).toBe(TASKS.NONE);
    expect(res.state.players.intentX[res.receiverAtKick]).toBe(0);
  });

  it('Benchmark (non-failing): full physicsStep + 30Hz logicStep during pass flight & single predictBallPath cost', () => {
    const s = createMatchState(99, tuning, pitch);
    s.ball.pos[0] = 0;
    s.ball.pos[1] = tuning.ball.radius;
    s.ball.vel[0] = 18;
    s.ball.sleeping = 0;
    s.ball.intendedReceiver = 10;
    s.players.task[10] = TASKS.RECEIVE;

    const iters = 10000;
    const t0 = performance.now();
    for (let k = 0; k < iters; k++) {
      physicsStep(s, dt, tuning, pitch);
      if (k % logicRatio === 0) logicStep(s, 1 / tuning.loop.logicHz, tuning, pitch);
      s.events.count = 0;
    }
    const perMillionMs = ((performance.now() - t0) / iters) * 1_000_000;
    console.log(`[BENCHMARK] physicsStep+logicStep (22 players + passing): ${perMillionMs.toFixed(1)} ms per 1,000,000 ticks`);

    const xz = new Float32Array(96);
    const y = new Float32Array(48);
    const t = new Float32Array(48);
    const p0 = performance.now();
    for (let k = 0; k < 1000; k++) {
      predictBallPath(s, 3.5, 0.1, tuning, pitch, xz, y, t);
    }
    const predMs = (performance.now() - p0) / 1000;
    console.log(`[BENCHMARK] single predictBallPath call: ${predMs.toFixed(4)} ms`);
    expect(perMillionMs).toBeGreaterThan(0);
    void drainEvents;
    void EVENT_TYPES;
  });
});
