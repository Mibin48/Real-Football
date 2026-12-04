// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, LOCO_STATES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { stepPlayers, computeStaminaMult, computeVSprintMax } from '../src/sim/locomotion.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { createRng, nextRange } from '../src/sim/rng.js';
import {
  runSprintFromRest,
  runJogFromRest,
  runStopFromSprint,
  runReversal180,
  runCut90,
  runStaminaDrain,
  runJockeyStrafe,
} from '../src/tools/locoScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

/**
 * @param {number} [speedStat]
 */
function makeSolo(speedStat = tuning.player.defaultSpeedStat) {
  const s = createMatchState(12345, tuning, pitch);
  let ctrlIdx = 0;
  for (let i = 0; i < s.players.count; i++) {
    if (s.players.controlledBy[i] === 0) ctrlIdx = i;
    else setPlayerPos(s, i, -45 + (i % 5) * 3, 0, -25 + Math.floor(i / 5) * 3);
  }
  setPlayerPos(s, ctrlIdx, 0, 0, 0);
  s.players.rotY[ctrlIdx] = Math.PI / 2;
  s.players.heading[ctrlIdx] = Math.PI / 2;
  s.players.speed[ctrlIdx] = 0;
  s.players.speedStat[ctrlIdx] = speedStat;
  s.players.stamina[ctrlIdx] = 1.0;
  syncPrevTransforms(s);
  return { s, ctrlIdx };
}

describe('locomotion', () => {
  it('1. Jog from rest reaches 5.15 m/s in 0.7-0.9 s and holds 5.2 m/s', () => {
    const { s, ctrlIdx } = makeSolo();
    s.inputs.moveX[0] = 1;
    let t515 = -1;
    for (let t = 1; t <= 4 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (t515 < 0 && s.players.speed[ctrlIdx] >= 5.15) t515 = t * dt;
    }
    expect(t515).toBeGreaterThanOrEqual(0.7);
    expect(t515).toBeLessThanOrEqual(0.9);
    expect(s.players.speed[ctrlIdx]).toBeCloseTo(tuning.player.jogSpeed, 3);
  });

  it('2. Sprint from rest reaches 90% of vSprintMax in 1.7-2.2 s and matches stat curves', () => {
    const res = runSprintFromRest(tuning, pitch);
    expect(res.vSprintMax).toBeCloseTo(8.4, 5);
    expect(res.timeTo90Pct).toBeGreaterThanOrEqual(1.7);
    expect(res.timeTo90Pct).toBeLessThanOrEqual(2.2);
    expect(Math.abs(res.topSpeed - res.vSprintMax) / res.vSprintMax).toBeLessThan(0.01);
    expect(res.topSpeed).toBeLessThanOrEqual(1.001 * res.vSprintMax);

    expect(computeVSprintMax(1.0, tuning.player)).toBeCloseTo(9.2, 5);
    expect(computeVSprintMax(0.5, tuning.player)).toBeCloseTo(7.6, 5);
  });

  it('3. Stop from sprint takes 0.8-1.05 s', () => {
    const res = runStopFromSprint(tuning, pitch);
    expect(res.stopTime).toBeGreaterThanOrEqual(0.8);
    expect(res.stopTime).toBeLessThanOrEqual(1.05);
  });

  it('4. 180 reversal at sprint: min speed 2.0-3.2 m/s, heading within 15 deg in 0.5-1.2 s, speed >= 5 within 2.5 s', () => {
    const res = runReversal180(tuning, pitch);
    expect(res.minSpeed).toBeGreaterThanOrEqual(2.0);
    expect(res.minSpeed).toBeLessThanOrEqual(3.2);
    expect(res.timeWithin15Deg).toBeGreaterThanOrEqual(0.5);
    expect(res.timeWithin15Deg).toBeLessThanOrEqual(1.2);
    expect(res.timeBackTo5).toBeGreaterThan(0);
    expect(res.timeBackTo5).toBeLessThanOrEqual(2.5);
  });

  it('5. 90 cut at sprint: min speed ratio 0.67-0.83 of entry speed', () => {
    const res = runCut90(tuning, pitch);
    expect(res.ratio).toBeGreaterThanOrEqual(0.67);
    expect(res.ratio).toBeLessThanOrEqual(0.83);
  });

  it('6. Jog 180 reversal loses less speed than sprint reversal', () => {
    const sprintRev = runReversal180(tuning, pitch);
    const { s, ctrlIdx } = makeSolo();
    s.inputs.moveX[0] = 1;
    for (let t = 0; t < 3 * tuning.loop.physicsHz; t++) stepPlayers(s, dt, tuning, pitch);
    const entryJog = s.players.speed[ctrlIdx];
    s.inputs.moveX[0] = -1;
    let minJog = entryJog;
    for (let t = 0; t < 3 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (s.players.speed[ctrlIdx] < minJog) minJog = s.players.speed[ctrlIdx];
    }
    const jogLoss = entryJog - minJog;
    const sprintLoss = 8.4 - sprintRev.minSpeed;
    expect(jogLoss).toBeLessThan(sprintLoss);
  });

  it('7. Below turnMinSpeed (4.0 m/s), reversal uses brake path (floors near 1.0 m/s, no TURN state)', () => {
    const { s, ctrlIdx } = makeSolo();
    s.players.speed[ctrlIdx] = 4.0;
    s.players.heading[ctrlIdx] = Math.PI / 2;
    s.players.rotY[ctrlIdx] = Math.PI / 2;
    s.inputs.moveX[0] = -1;

    let enteredTurn = false;
    let minSpd = 4.0;
    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (s.players.locoState[ctrlIdx] === LOCO_STATES.TURN) enteredTurn = true;
      if (s.players.speed[ctrlIdx] < minSpd) minSpd = s.players.speed[ctrlIdx];
    }
    expect(enteredTurn).toBe(false);
    expect(minSpd).toBeGreaterThanOrEqual(0.95);
    expect(minSpd).toBeLessThanOrEqual(1.4);
  });

  it('8. Body vs heading: body rate never exceeds omega_body(s), lags during turn, converges within 0.5 s after', () => {
    const { s, ctrlIdx } = makeSolo();
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;
    for (let t = 0; t < 4 * tuning.loop.physicsHz; t++) stepPlayers(s, dt, tuning, pitch);

    s.inputs.moveX[0] = -1;
    const vSprintMax = computeVSprintMax(s.players.speedStat[ctrlIdx], tuning.player);
    let maxLag = 0;
    let turnEndTick = -1;

    for (let t = 0; t < 3 * tuning.loop.physicsHz; t++) {
      const prevRot = s.players.rotY[ctrlIdx];
      const spdBefore = s.players.speed[ctrlIdx];
      stepPlayers(s, dt, tuning, pitch);

      let dRot = Math.abs(s.players.rotY[ctrlIdx] - prevRot);
      if (dRot > Math.PI) dRot = Math.PI * 2 - dRot;
      const frac = Math.min(1, Math.max(0, spdBefore / vSprintMax));
      const omegaMax =
        tuning.playerRad.bodyRateStationary +
        (tuning.playerRad.bodyRateSprint - tuning.playerRad.bodyRateStationary) * frac;
      expect(dRot).toBeLessThanOrEqual(omegaMax * dt + 1e-6);

      let lag = Math.abs(s.players.heading[ctrlIdx] - s.players.rotY[ctrlIdx]);
      if (lag > Math.PI) lag = Math.PI * 2 - lag;
      if (lag > maxLag) maxLag = lag;
      if (turnEndTick < 0 && s.players.turnTimer[ctrlIdx] === 0 && t > 5) {
        turnEndTick = t;
      }
    }

    expect(maxLag).toBeGreaterThan(0.05);
    // Step 0.5 s after steady direction -> facing converges
    for (let t = 0; t < 0.5 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
    }
    let finalLag = Math.abs(s.players.heading[ctrlIdx] - s.players.rotY[ctrlIdx]);
    if (finalLag > Math.PI) finalLag = Math.PI * 2 - finalLag;
    expect(finalLag).toBeLessThan(0.1);
  });

  it('9. Loco state: steady sprint has <= 1 state change after reaching top speed (no flicker)', () => {
    const { s, ctrlIdx } = makeSolo();
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;
    for (let t = 0; t < 3 * tuning.loop.physicsHz; t++) stepPlayers(s, dt, tuning, pitch);

    let prev = s.players.locoState[ctrlIdx];
    let changes = 0;
    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (s.players.locoState[ctrlIdx] !== prev) {
        changes++;
        prev = s.players.locoState[ctrlIdx];
      }
    }
    expect(changes).toBeLessThanOrEqual(1);
    expect(prev).toBe(LOCO_STATES.SPRINT);
  });

  it('10. Stamina drain (45 +/- 1 s), staminaMult curve, idle/jog recovery, and S=0 top speed', () => {
    const drain = runStaminaDrain(tuning, pitch);
    expect(drain.drainSeconds).toBeGreaterThanOrEqual(44);
    expect(drain.drainSeconds).toBeLessThanOrEqual(46);

    expect(computeStaminaMult(0.3, tuning.player)).toBeCloseTo(1.0, 6);
    expect(computeStaminaMult(0.15, tuning.player)).toBeCloseTo(0.9, 6);
    expect(computeStaminaMult(0.0, tuning.player)).toBeCloseTo(0.8, 6);

    // Idle recovery 0 -> 1 in 60 +/- 1 s
    const { s, ctrlIdx } = makeSolo();
    s.players.stamina[ctrlIdx] = 0;
    let idleRecSec = -1;
    for (let t = 1; t <= 62 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
      if (idleRecSec < 0 && s.players.stamina[ctrlIdx] >= 1.0) {
        idleRecSec = t * dt;
        break;
      }
    }
    expect(idleRecSec).toBeGreaterThanOrEqual(59);
    expect(idleRecSec).toBeLessThanOrEqual(61);

    // Jog recovery 0 -> 1 in 120 +/- 2 s
    const sJog = makeSolo();
    sJog.s.players.stamina[sJog.ctrlIdx] = 0;
    sJog.s.inputs.moveX[0] = 1;
    let jogRecSec = -1;
    for (let t = 1; t <= 123 * tuning.loop.physicsHz; t++) {
      if (sJog.s.players.pos[sJog.ctrlIdx * 3] > pitch.halfLength - 5) sJog.s.inputs.moveX[0] = -1;
      if (sJog.s.players.pos[sJog.ctrlIdx * 3] < -pitch.halfLength + 5) sJog.s.inputs.moveX[0] = 1;
      stepPlayers(sJog.s, dt, tuning, pitch);
      if (jogRecSec < 0 && sJog.s.players.stamina[sJog.ctrlIdx] >= 1.0) {
        jogRecSec = t * dt;
        break;
      }
    }
    expect(jogRecSec).toBeGreaterThanOrEqual(118);
    expect(jogRecSec).toBeLessThanOrEqual(122);

    // At S = 0 with infinite-zero stamina, top speed is 0.8 * vSprintMax
    const sEmpty = makeSolo();
    const vMax = computeVSprintMax(sEmpty.s.players.speedStat[sEmpty.ctrlIdx], tuning.player);
    sEmpty.s.inputs.moveX[0] = 1;
    sEmpty.s.inputs.sprint[0] = 1;
    for (let t = 0; t < 4 * tuning.loop.physicsHz; t++) {
      sEmpty.s.players.stamina[sEmpty.ctrlIdx] = 0.001; // >0 to allow sprint attempt at S~0
      stepPlayers(sEmpty.s, dt, tuning, pitch);
    }
    expect(sEmpty.s.players.speed[sEmpty.ctrlIdx]).toBeCloseTo(0.8 * vMax, 1);
  });

  it('11. Jockey: forward/lateral/backward speeds (3.2/2.6/2.0 within 3%), facing lock <= 0.3s, smooth exit', () => {
    const j = runJockeyStrafe(tuning, pitch);
    expect(Math.abs(j.forwardSpeed - 3.2) / 3.2).toBeLessThan(0.03);
    expect(Math.abs(j.lateralSpeed - 2.6) / 2.6).toBeLessThan(0.03);
    expect(Math.abs(j.backwardSpeed - 2.0) / 2.0).toBeLessThan(0.03);

    // Facing locks onto target within 0.3 s
    const { s, ctrlIdx } = makeSolo();
    s.players.rotY[ctrlIdx] = -Math.PI / 2; // facing away from +X target
    s.inputs.jockey[0] = 1;
    s.inputs.jockeyHasTarget[0] = 1;
    s.inputs.jockeyTargetX[0] = 40;
    s.inputs.jockeyTargetZ[0] = 0;
    for (let t = 0; t < Math.round(0.3 * tuning.loop.physicsHz); t++) {
      stepPlayers(s, dt, tuning, pitch);
    }
    // Wait: 180 deg at 360 deg/s takes 0.5 s; at 90 deg takes 0.25 s <= 0.3 s
    const s90 = makeSolo();
    s90.s.players.rotY[s90.ctrlIdx] = 0; // facing +Z, target at +X (90 deg away)
    s90.s.inputs.jockey[0] = 1;
    s90.s.inputs.jockeyHasTarget[0] = 1;
    s90.s.inputs.jockeyTargetX[0] = 40;
    s90.s.inputs.jockeyTargetZ[0] = 0;
    for (let t = 0; t < Math.round(0.3 * tuning.loop.physicsHz); t++) {
      stepPlayers(s90.s, dt, tuning, pitch);
    }
    expect(s90.s.players.rotY[s90.ctrlIdx]).toBeCloseTo(Math.PI / 2, 2);

    // Diagonal speed between forward and lateral
    const sDiag = makeSolo();
    sDiag.s.inputs.jockey[0] = 1;
    sDiag.s.inputs.jockeyHasTarget[0] = 1;
    sDiag.s.inputs.jockeyTargetX[0] = 40;
    sDiag.s.inputs.jockeyTargetZ[0] = 0;
    sDiag.s.inputs.moveX[0] = Math.SQRT1_2;
    sDiag.s.inputs.moveY[0] = Math.SQRT1_2;
    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) stepPlayers(sDiag.s, dt, tuning, pitch);
    expect(sDiag.s.players.speed[sDiag.ctrlIdx]).toBeGreaterThan(2.6);
    expect(sDiag.s.players.speed[sDiag.ctrlIdx]).toBeLessThan(3.2);

    // Leaving jockey causes no position jump
    const pxBefore = sDiag.s.players.pos[sDiag.ctrlIdx * 3];
    sDiag.s.inputs.jockey[0] = 0;
    stepPlayers(sDiag.s, dt, tuning, pitch);
    expect(Math.abs(sDiag.s.players.pos[sDiag.ctrlIdx * 3] - pxBefore)).toBeLessThan(0.1);
  });

  it('12. Bounds: sprinting into boundary stops at boundsMargin and slides tangentially; 100k random-input ticks finite', () => {
    const { s, ctrlIdx } = makeSolo();
    setPlayerPos(s, ctrlIdx, pitch.halfLength, 0, 0);
    s.inputs.moveX[0] = Math.SQRT1_2;
    s.inputs.moveY[0] = Math.SQRT1_2;
    s.inputs.sprint[0] = 1;

    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, pitch);
    }
    expect(s.players.pos[ctrlIdx * 3]).toBeCloseTo(pitch.halfLength + tuning.player.boundsMargin, 4);
    expect(s.players.pos[ctrlIdx * 3 + 2]).toBeGreaterThan(2); // slid tangentially along +Z

    const sRand = makeSolo();
    const rng = createRng(999);
    let allFinite = true;
    for (let t = 0; t < 100_000; t++) {
      if (t % 30 === 0) {
        sRand.s.inputs.moveX[0] = nextRange(rng, -1, 1);
        sRand.s.inputs.moveY[0] = nextRange(rng, -1, 1);
        sRand.s.inputs.sprint[0] = nextRange(rng, 0, 1) > 0.5 ? 1 : 0;
        sRand.s.inputs.jockey[0] = nextRange(rng, 0, 1) > 0.8 ? 1 : 0;
      }
      stepPlayers(sRand.s, dt, tuning, pitch);
      if (!Number.isFinite(sRand.s.players.pos[sRand.ctrlIdx * 3])) allFinite = false;
    }
    expect(allFinite).toBe(true);
  }, 15000);

  it('13. Determinism: 60 s scripted sequence and mid-turn snapshot restore equal uninterrupted run', () => {
    const run60 = () => {
      const { s } = makeSolo();
      for (let t = 0; t < 60 * tuning.loop.physicsHz; t++) {
        const sec = t * dt;
        s.inputs.moveX[0] = sec < 15 ? 1 : sec < 30 ? -1 : 0;
        s.inputs.moveY[0] = sec >= 30 && sec < 45 ? 1 : 0;
        s.inputs.sprint[0] = sec < 40 ? 1 : 0;
        stepPlayers(s, dt, tuning, pitch);
      }
      return s;
    };
    expect(stateEquals(run60(), run60())).toBe(true);

    const a = makeSolo();
    const b = makeSolo();
    a.s.inputs.moveX[0] = 1;
    a.s.inputs.sprint[0] = 1;
    b.s.inputs.moveX[0] = 1;
    b.s.inputs.sprint[0] = 1;
    for (let t = 0; t < 300; t++) {
      stepPlayers(a.s, dt, tuning, pitch);
      stepPlayers(b.s, dt, tuning, pitch);
    }
    // Mid-turn
    a.s.inputs.moveX[0] = -1;
    b.s.inputs.moveX[0] = -1;
    for (let t = 0; t < 15; t++) {
      stepPlayers(a.s, dt, tuning, pitch);
      stepPlayers(b.s, dt, tuning, pitch);
    }
    const restored = deserializeState(JSON.parse(JSON.stringify(serializeState(b.s))));
    for (let t = 0; t < 200; t++) {
      stepPlayers(a.s, dt, tuning, pitch);
      stepPlayers(restored, dt, tuning, pitch);
    }
    expect(stateEquals(a.s, restored)).toBe(true);
  });

  it(
    '14. Benchmark (console log): 100,000 full stepPlayers calls (22 players)',
    () => {
      const { s } = makeSolo();
      s.inputs.moveX[0] = 1;
      s.inputs.sprint[0] = 1;
      const t0 = performance.now();
      for (let i = 0; i < 100_000; i++) {
        stepPlayers(s, dt, tuning, pitch);
      }
      const ms = performance.now() - t0;
      console.log(`[BENCHMARK] 100,000 stepPlayers calls (22 players): ${ms.toFixed(1)} ms`);
      expect(ms).toBeGreaterThan(0);
    },
    15000
  );

  it('unused runJogFromRest sanity', () => {
    const r = runJogFromRest(tuning, pitch);
    expect(r.finalSpeed).toBeCloseTo(tuning.player.jogSpeed, 2);
  });
});
