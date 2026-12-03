// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, LOCO_STATES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import {
  stepPlayers,
  strideLengthAt,
  cyclesPerSecondAt,
  rebuildStrideTable,
} from '../src/sim/locomotion.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { SCENARIOS } from '../src/sim/scenarios.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

function makeSolo() {
  const s = createMatchState(12345, tuning, pitch);
  let ctrlIdx = 0;
  for (let i = 0; i < s.players.count; i++) {
    if (s.players.controlledBy[i] === 0) ctrlIdx = i;
    else setPlayerPos(s, i, -45 + (i % 5) * 3, 0, -25 + Math.floor(i / 5) * 3);
  }
  setPlayerPos(s, ctrlIdx, -40, 0, 0);
  s.players.rotY[ctrlIdx] = Math.PI / 2;
  s.players.heading[ctrlIdx] = Math.PI / 2;
  s.players.speed[ctrlIdx] = 0;
  syncPrevTransforms(s);
  return { s, ctrlIdx };
}

describe('stride clock & locomotion telemetry', () => {
  it('strideLengthAt is continuous (<1% jump per 0.01 m/s), validates monotonic anchors, and matches cyclesPerSecondAt', () => {
    let prevL = strideLengthAt(0, tuning);
    for (let v = 0.01; v <= 10; v += 0.01) {
      const l = strideLengthAt(v, tuning);
      expect(Math.abs(l - prevL) / prevL).toBeLessThan(0.01);
      prevL = l;
    }

    for (const [spd, len] of tuning.player.strideAnchors) {
      expect(strideLengthAt(spd, tuning)).toBeCloseTo(len, 6);
      expect(cyclesPerSecondAt(spd, tuning)).toBeCloseTo(spd / len, 6);
    }

    const bad = JSON.parse(JSON.stringify(tuning));
    bad.player.strideAnchors = [[5.0, 3.0], [3.0, 2.0]];
    expect(() => loadTuning(bad)).toThrow(/strictly increasing/);
    rebuildStrideTable(tuning);
  });

  it('phase holds below strideIdleSpeed, wraps in [0, 1), and alternates L/R footContact over 10 s', () => {
    const { s, ctrlIdx } = makeSolo();
    s.players.stridePhase[ctrlIdx] = 0.25;
    s.players.speed[ctrlIdx] = 0.1;
    stepPlayers(s, dt, tuning, pitch);
    expect(s.players.stridePhase[ctrlIdx]).toBeCloseTo(0.25, 6);
    expect(s.players.footContact[ctrlIdx]).toBe(0);

    // Steady jog at 5.2 m/s for 10 s
    const sJog = makeSolo();
    sJog.s.players.speed[sJog.ctrlIdx] = 5.2;
    sJog.s.inputs.moveX[0] = 1;
    let steps = 0;
    let lastFoot = -1;
    let lastTick = 0;
    const expectedHalfCycleTicks = Math.round((0.5 / cyclesPerSecondAt(5.2, tuning)) * tuning.loop.physicsHz);

    for (let t = 1; t <= 10 * tuning.loop.physicsHz; t++) {
      // Keep inside bounds by curving gently
      const a = Math.PI / 2 + t * 0.002;
      sJog.s.inputs.moveX[0] = Math.sin(a);
      sJog.s.inputs.moveY[0] = Math.cos(a);
      stepPlayers(sJog.s, dt, tuning, pitch);
      drainEvents(sJog.s, () => {});
      const fc = sJog.s.players.footContact[sJog.ctrlIdx];
      expect(sJog.s.players.stridePhase[sJog.ctrlIdx]).toBeGreaterThanOrEqual(0);
      expect(sJog.s.players.stridePhase[sJog.ctrlIdx]).toBeLessThan(1);
      if (fc !== 0) {
        const foot = (fc & 1) !== 0 ? 0 : 1;
        if (lastFoot !== -1) {
          expect(foot).not.toBe(lastFoot);
          expect(Math.abs((t - lastTick) - expectedHalfCycleTicks)).toBeLessThanOrEqual(2);
        }
        lastFoot = foot;
        lastTick = t;
        steps++;
      }
    }

    const expectedSteps = Math.round(2 * 10 * (5.2 / 3.7));
    expect(Math.abs(steps - expectedSteps)).toBeLessThanOrEqual(1);
  });

  it('emits FOOTSTEP events only above footstepMinSpeed and never overflows with 22 players sprinting for 5 s', () => {
    const s = createMatchState(111, tuning, pitch);
    for (let i = 0; i < 22; i++) {
      s.players.controlledBy[i] = 0;
      setPlayerPos(s, i, -40 + (i % 6) * 4, 0, -20 + Math.floor(i / 6) * 6);
      s.players.speed[i] = 8.4;
      s.players.rotY[i] = Math.PI / 2;
      s.players.heading[i] = Math.PI / 2;
    }
    syncPrevTransforms(s);
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;

    let footstepCount = 0;
    for (let t = 1; t <= 5 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (t % 8 === 0) {
        drainEvents(s, (slot) => {
          if (slot.type === EVENT_TYPES.FOOTSTEP) footstepCount++;
        });
      }
    }
    expect(footstepCount).toBeGreaterThan(100);
    expect(s.events.dropped).toBe(0);
  });

  it('computes jockey stride length at 0/90/180 deg, accelLong, headingRate signs, determinism, and scenario zeroing', () => {
    // accelLong positive while accelerating, ~0 at steady speed
    const { s, ctrlIdx } = makeSolo();
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;
    for (let t = 0; t < 30; t++) stepPlayers(s, dt, tuning, pitch);
    expect(s.players.accelLong[ctrlIdx]).toBeGreaterThan(1.0);

    for (let t = 0; t < 4 * tuning.loop.physicsHz; t++) stepPlayers(s, dt, tuning, pitch);
    expect(Math.abs(s.players.accelLong[ctrlIdx])).toBeLessThan(0.1);

    // headingRate sign: +z (0) -> +x (+PI/2) is positive; +z (0) -> -x (-PI/2) is negative
    const sLeft = makeSolo();
    sLeft.s.players.heading[sLeft.ctrlIdx] = 0;
    sLeft.s.players.rotY[sLeft.ctrlIdx] = 0;
    sLeft.s.players.speed[sLeft.ctrlIdx] = 5.0;
    sLeft.s.inputs.moveX[0] = 1;
    sLeft.s.inputs.moveY[0] = 1;
    stepPlayers(sLeft.s, dt, tuning, pitch);
    expect(sLeft.s.players.headingRate[sLeft.ctrlIdx]).toBeGreaterThan(0);

    const sRight = makeSolo();
    sRight.s.players.heading[sRight.ctrlIdx] = 0;
    sRight.s.players.rotY[sRight.ctrlIdx] = 0;
    sRight.s.players.speed[sRight.ctrlIdx] = 5.0;
    sRight.s.inputs.moveX[0] = -1;
    sRight.s.inputs.moveY[0] = 1;
    stepPlayers(sRight.s, dt, tuning, pitch);
    expect(sRight.s.players.headingRate[sRight.ctrlIdx]).toBeLessThan(0);

    // Jockey stride length at 0/90/180 deg
    const measureJockeyCps = (/** @type {number} */ mx, /** @type {number} */ mz) => {
      const sj = makeSolo();
      sj.s.inputs.jockey[0] = 1;
      sj.s.inputs.jockeyHasTarget[0] = 1;
      sj.s.inputs.jockeyTargetX[0] = 40;
      sj.s.inputs.jockeyTargetZ[0] = 0;
      sj.s.inputs.moveX[0] = mx;
      sj.s.inputs.moveY[0] = mz;
      for (let t = 0; t < 240; t++) stepPlayers(sj.s, dt, tuning, pitch);
      const p0 = sj.s.players.prevStridePhase[sj.ctrlIdx];
      const p1 = sj.s.players.stridePhase[sj.ctrlIdx];
      const dPhase = p1 >= p0 ? p1 - p0 : 1 - p0 + p1;
      const cps = dPhase / dt;
      return sj.s.players.speed[sj.ctrlIdx] / cps;
    };
    expect(measureJockeyCps(1, 0)).toBeCloseTo(tuning.player.jockeyStrideForward, 1);
    expect(measureJockeyCps(0, 1)).toBeCloseTo(tuning.player.jockeyStrideLateral, 1);
    expect(measureJockeyCps(-1, 0)).toBeCloseTo(tuning.player.jockeyStrideBackward, 1);

    // Snapshot & scenario zeroing
    const snap = deserializeState(JSON.parse(JSON.stringify(serializeState(s))));
    expect(stateEquals(s, snap)).toBe(true);

    SCENARIOS[0].apply(s, pitch, tuning);
    expect(s.players.stridePhase[ctrlIdx]).toBe(0);
    expect(s.players.footContact[ctrlIdx]).toBe(0);
    expect(s.players.accelLong[ctrlIdx]).toBe(0);
    expect(s.players.headingRate[ctrlIdx]).toBe(0);
  });
});
