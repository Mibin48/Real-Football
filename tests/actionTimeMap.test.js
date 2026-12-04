// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, ACTION_STATES, ACTION_CLIPS, resetBall } from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES } from '../src/sim/events.js';
import { requestAction, BTN_PASS, BTN_SHOOT } from '../src/sim/passing.js';
import { computeActionPose, speedRatioFor, warnIfRatio } from '../src/anim/actionTimeMap.js';
import { SHOOT } from '../src/input/inputMapping.js';
import { createRng, nextFloat } from '../src/sim/rng.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('actionTimeMap', () => {
  const kickSpec = { backswingTime: 0.3, contactTime: 0.55, endTime: 1.1 };
  const hdrSpec = { takeoffTime: 0.2, contactTime: 0.55, landTime: 0.9 };
  const trapSpec = { contactTime: 0.25, endTime: 0.9 };
  const cfg = { blendInSeconds: 0.05, blendOutSeconds: 0.15, followNaturalSpeed: 1.0, gravity: 9.81 };

  it('windup start = backswingTime, end = contactTime; follow starts at contactTime; speedRatio', () => {
    const out = { clipKind: 0, clipTime: 0, weight: 0, phase: 'none', speedRatio: 1 };
    const snap = {
      actionState: /** @type {number} */ (ACTION_STATES.WINDUP),
      actionTimer: 0.12,
      actionDuration: 0.12,
      actionClipKind: ACTION_CLIPS.SHOT,
      jumpState: 0,
      jumpY: 0,
      jumpVy: 0,
      jumpVy0: 0,
      reactTimer: 0,
      reactDuration: 0,
      reactType: 0,
    };
    computeActionPose(snap, kickSpec, null, cfg, out);
    expect(out.clipTime).toBeCloseTo(0.3, 6);
    expect(out.weight).toBeCloseTo(0, 6);

    snap.actionTimer = 0;
    computeActionPose(snap, kickSpec, null, cfg, out);
    expect(out.clipTime).toBeCloseTo(0.55, 6);
    expect(out.weight).toBeCloseTo(1, 6);

    snap.actionState = ACTION_STATES.FOLLOW;
    snap.actionTimer = 0.3;
    snap.actionDuration = 0.3;
    computeActionPose(snap, kickSpec, null, cfg, out);
    expect(out.clipTime).toBeCloseTo(0.55, 6);
    expect(out.phase).toBe('follow');

    expect(speedRatioFor(kickSpec, 0.1)).toBeCloseTo(2.5, 5);
    expect(speedRatioFor(kickSpec, 0.12)).toBeCloseTo(0.25 / 0.12, 5);
    expect(speedRatioFor(kickSpec, 0.05)).toBeCloseTo(5.0, 5);
    expect(warnIfRatio(2.6, 2.5)).toBe(true);
    expect(warnIfRatio(2.4, 2.5)).toBe(false);
  });

  it('CONTACT TICK ALIGNMENT PROPERTY for passes and shots using previous tick state', () => {
    for (const btn of [BTN_PASS, BTN_SHOOT]) {
      const s = createMatchState(401, tuning, pitch);
      SCENARIOS.find((x) => x.id === (btn === BTN_SHOOT ? 'shootLab' : 'passLab'))?.apply(s, pitch, tuning);
      drainEvents(s, () => {});
      const out = { clipKind: 0, clipTime: 0, weight: 0, phase: 'none', speedRatio: 1 };
      let prevState = 0;
      let prevTimer = 0;
      let prevDur = 0;
      let prevKind = 0;
      let checked = false;

      for (let t = 0; t < 80; t++) {
        if (t === 20) {
          requestAction(s, 9, btn, 0.7, false, tuning, pitch, 1, 0.08, 0);
        }
        prevState = s.players.actionState[9];
        prevTimer = s.players.actionTimer[9];
        prevDur = s.players.actionDuration[9];
        prevKind = s.players.actionClipKind[9];

        physicsStep(s, dt, tuning, pitch);
        let kicked = false;
        drainEvents(s, (ev) => {
          if (ev.type === EVENT_TYPES.PASS_KICKED || ev.type === EVENT_TYPES.SHOT_KICKED) {
            kicked = true;
          }
        });
        if (kicked) {
          computeActionPose(
            {
              actionState: prevState,
              actionTimer: prevTimer,
              actionDuration: prevDur,
              actionClipKind: prevKind,
              jumpState: 0,
              jumpY: 0,
              jumpVy: 0,
              jumpVy0: 0,
              reactTimer: 0,
              reactDuration: 0,
              reactType: 0,
            },
            kickSpec,
            null,
            cfg,
            out
          );
          expect(Math.abs(out.clipTime - kickSpec.contactTime)).toBeLessThanOrEqual(1 / 60);
          checked = true;
          break;
        }
      }
      expect(checked).toBe(true);
    }
  });

  it('header apex alignment, react timing, tail, priority order, and 10k random states finite', () => {
    const s = createMatchState(402, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'headerLab')?.apply(s, pitch, tuning);
    drainEvents(s, () => {});
    const px = s.players.pos[27];
    const pz = s.players.pos[29];
    const flightT = 0.45;
    const vy0 = (2.15 - 1.2 + 0.5 * tuning.ball.gravity * flightT * flightT) / flightT;
    resetBall(s, tuning, px, pz + 5.0);
    s.ball.pos[1] = 1.2;
    s.ball.vel[0] = 0;
    s.ball.vel[1] = vy0;
    s.ball.vel[2] = -5.0 / flightT;
    s.ball.contact = 0;
    s.ball.sleeping = 0;

    const out = { clipKind: 0, clipTime: 0, weight: 0, phase: 'none', speedRatio: 1 };
    let headerAligned = false;
    for (let t = 0; t < 150; t++) {
      if (t === 1) {
        s.inputs.pressed[0] = SHOOT;
        s.inputs.held[0] = SHOOT;
      } else {
        s.inputs.held[0] = 0;
      }
      physicsStep(s, dt, tuning, pitch);
      drainEvents(s, (ev) => {
        if (ev.type === EVENT_TYPES.HEADER) {
          computeActionPose(
            {
              actionState: s.players.actionState[9],
              actionTimer: s.players.actionTimer[9],
              actionDuration: s.players.actionDuration[9],
              actionClipKind: s.players.actionClipKind[9],
              jumpState: s.players.jumpState[9],
              jumpY: s.players.jumpY[9],
              jumpVy: s.players.jumpVy[9],
              jumpVy0: s.players.jumpVy0[9],
              reactTimer: 0,
              reactDuration: 0,
              reactType: 0,
            },
            hdrSpec,
            null,
            cfg,
            out
          );
          expect(Math.abs(out.clipTime - hdrSpec.contactTime)).toBeLessThanOrEqual(0.1);
          headerAligned = true;
        }
      });
    }
    expect(headerAligned).toBe(true);

    // React at u = 0.25 -> contactTime
    computeActionPose(
      {
        actionState: 0,
        actionTimer: 0,
        actionDuration: 0,
        actionClipKind: 0,
        jumpState: 0,
        jumpY: 0,
        jumpVy: 0,
        jumpVy0: 0,
        reactTimer: 0.45 * 0.75,
        reactDuration: 0.45,
        reactType: ACTION_CLIPS.TRAP_GROUND,
      },
      trapSpec,
      null,
      cfg,
      out
    );
    expect(out.clipTime).toBeCloseTo(trapSpec.contactTime, 5);

    // Priority: kick > header > react
    computeActionPose(
      {
        actionState: ACTION_STATES.WINDUP,
        actionTimer: 0.05,
        actionDuration: 0.1,
        actionClipKind: ACTION_CLIPS.PASS_SHORT,
        jumpState: 1,
        jumpY: 0.3,
        jumpVy: 1,
        jumpVy0: 3.4,
        reactTimer: 0.2,
        reactDuration: 0.45,
        reactType: ACTION_CLIPS.TRAP_GROUND,
      },
      kickSpec,
      null,
      cfg,
      out
    );
    expect(out.phase).toBe('windup');

    // 10,000 random states -> no NaN
    const rng = createRng(9911);
    for (let k = 0; k < 10000; k++) {
      computeActionPose(
        {
          actionState: Math.floor(nextFloat(rng) * 4),
          actionTimer: nextFloat(rng) * 0.5,
          actionDuration: 0.05 + nextFloat(rng) * 0.5,
          actionClipKind: Math.floor(nextFloat(rng) * 9),
          jumpState: nextFloat(rng) > 0.5 ? 1 : 0,
          jumpY: nextFloat(rng),
          jumpVy: (nextFloat(rng) - 0.5) * 6,
          jumpVy0: 3.4,
          reactTimer: nextFloat(rng) * 0.5,
          reactDuration: 0.45,
          reactType: 6,
        },
        kickSpec,
        { active: nextFloat(rng) > 0.5, clipKind: 1, clipTime: 0.8, elapsed: nextFloat(rng) * 0.2, endTime: 1.1 },
        cfg,
        out
      );
      expect(Number.isFinite(out.clipTime)).toBe(true);
      expect(Number.isFinite(out.weight)).toBe(true);
    }
  });
});
