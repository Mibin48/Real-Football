// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, SHOT_TYPES, resetBall } from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { resolveShotType, chargeToSpeed, computeShotSpin } from '../src/sim/shotMath.js';
import { SHOOT } from '../src/input/inputMapping.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('volley', () => {
  it('classifies airborne ball in [0.3, 1.2] m as VOLLEY with 0.9x speed and topspin 20 rad/s', () => {
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: false,
        ballY: 0.75,
        isAirborneForVolley: true,
        px: 30,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.VOLLEY);

    // Ground (y < 0.3) or too high (y > 1.2) -> NOT volley
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: false,
        ballY: 0.2,
        isAirborneForVolley: true,
        px: 30,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.POWER);
    expect(
      resolveShotType({
        modifierBit: 0,
        isTap: false,
        ballY: 1.35,
        isAirborneForVolley: true,
        px: 30,
        pz: 0,
        heading: Math.PI / 2,
        attackDir: 1,
        geometry: pitch,
        tuning,
      })
    ).toBe(SHOT_TYPES.POWER);

    const spdPower = chargeToSpeed(SHOT_TYPES.POWER, 0.7, tuning);
    const spdVolley = chargeToSpeed(SHOT_TYPES.VOLLEY, 0.7, tuning);
    expect(spdVolley).toBeCloseTo(spdPower * tuning.shooting.volley.speedMult, 4);

    const spinOut = { backspin: 0, curve: 0 };
    computeShotSpin(SHOT_TYPES.VOLLEY, 0.7, 0, spdVolley, tuning, spinOut);
    expect(spinOut.backspin).toBe(-tuning.shooting.volleyTopspin);
  });

  it('volleyLab early SHOOT press executes VOLLEY from a waist-high served ball', () => {
    const s = createMatchState(911, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'volleyLab')?.apply(s, pitch, tuning);
    drainEvents(s, () => {});

    const px = s.players.pos[27];
    const pz = s.players.pos[29];
    // Serve ball 1.2 m in front at y = 0.85 m moving toward player
    resetBall(s, tuning, px - 1.2, pz);
    s.ball.pos[1] = 0.85;
    s.ball.vel[0] = 10;
    s.ball.vel[1] = 0.2;
    s.ball.contact = 0;
    s.ball.sleeping = 0;

    let shotType = 0;
    for (let t = 0; t < 40; t++) {
      if (t === 1) {
        s.inputs.pressed[0] = SHOOT;
        s.inputs.held[0] = SHOOT;
      } else if (t === 5) {
        s.inputs.held[0] = 0;
        s.inputs.released[0] = SHOOT;
      }
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.SHOT_KICKED) shotType = ev.b;
      });
    }
    expect(shotType).toBe(SHOT_TYPES.VOLLEY);
  });
});
