// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, setPlayerPos, syncPrevTransforms, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { parkPlayers } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { drainEvents, EVENT_TYPES, TOUCH_TYPES } from '../src/sim/events.js';
import { createInputMapper, KNOCKON } from '../src/input/inputMapping.js';
import { computeVSprintMax } from '../src/sim/locomotion.js';
import { runKnockOnScript } from '../src/tools/dribbleScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('knockOn', () => {
  it('double-tap detection (0.3s window, single tap no, held no, triple tap restarts window)', () => {
    const mapper = createInputMapper({
      keyboardWalkScale: 0.4,
      gamepadDeadzone: 0.15,
      holdThresholdSeconds: 0.2,
      knockOnDoubleTapSeconds: 0.3,
    });

    // Single tap -> no KNOCKON
    mapper.update(new Set(['ShiftLeft']), null, 0.05);
    expect(mapper.consume() & KNOCKON).toBe(0);

    // Held -> no KNOCKON
    mapper.update(new Set(['ShiftLeft']), null, 0.1);
    expect(mapper.consume() & KNOCKON).toBe(0);

    // Release and tap within 0.3s -> KNOCKON!
    mapper.update(new Set(), null, 0.1);
    mapper.consume();
    mapper.update(new Set(['ShiftLeft']), null, 0.05);
    expect(mapper.consume() & KNOCKON).toBe(KNOCKON);

    // Third tap shortly after starts a new window (no KNOCKON on 3rd tap)
    mapper.update(new Set(), null, 0.05);
    mapper.consume();
    mapper.update(new Set(['ShiftLeft']), null, 0.05);
    expect(mapper.consume() & KNOCKON).toBe(0);

    // Fourth tap within 0.3s of 3rd tap -> KNOCKON!
    mapper.update(new Set(), null, 0.05);
    mapper.consume();
    mapper.update(new Set(['ShiftLeft']), null, 0.05);
    expect(mapper.consume() & KNOCKON).toBe(KNOCKON);
  });

  it('peak separation 3.5-4.5 m, boost 0.8 s (1.0 mult -> 0.95), and re-claims via trap', () => {
    const res = runKnockOnScript(tuning, pitch, 9001);
    const vMax = computeVSprintMax(tuning.player.defaultSpeedStat, tuning.player);
    expect(res.peakSep).toBeGreaterThanOrEqual(3.5);
    expect(res.peakSep).toBeLessThanOrEqual(4.5);
    expect(res.becameLoose).toBe(true);
    expect(res.reClaimed).toBe(true);
    expect(res.reClaimQ).toBeGreaterThan(0.35);
    expect(res.boostSpeed).toBeGreaterThan(vMax * tuning.ballControl.dribbleSpeedMult + 0.05);
    expect(res.finalSpeed).toBeLessThanOrEqual(vMax * tuning.ballControl.dribbleSpeedMult + 0.02);
  });

  it('enforces 3 s cooldown and no effect when not possessing or below jog speed', () => {
    const s = createMatchState(22, tuning, pitch);
    parkPlayers(s, pitch);
    s.players.controlledBy.fill(-1);
    s.players.controlledBy[9] = 0;
    setPlayerPos(s, 9, -20, 0, 0);
    s.players.rotY[9] = TEAM_A_FACING_Y;
    s.players.speed[9] = 1.8; // below jog
    s.ball.possessor = 9;
    s.ball.pos[0] = -20 + 0.45;
    s.ball.pos[1] = tuning.ball.radius;
    syncPrevTransforms(s);

    s.inputs.moveX[0] = 0.4;
    s.inputs.pressed[0] = KNOCKON;
    physicsStep(s, dt, tuning, pitch);
    let koCount = 0;
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.KNOCKON) koCount++;
    });
    expect(koCount).toBe(0);

    // At sprint speed -> fires once, second immediate press blocked by 3s cooldown
    s.players.speed[9] = 6.5;
    s.players.vel[9 * 3] = 6.5;
    s.inputs.moveX[0] = 1;
    s.inputs.sprint[0] = 1;
    s.inputs.pressed[0] = KNOCKON;
    physicsStep(s, dt, tuning, pitch);
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.KNOCKON) koCount++;
    });
    expect(koCount).toBe(1);
    expect(s.players.knockOnCooldown[9]).toBeGreaterThan(2.9);

    s.inputs.pressed[0] = KNOCKON;
    physicsStep(s, dt, tuning, pitch);
    drainEvents(s, (ev) => {
      if (ev.type === EVENT_TYPES.BALL_TOUCH && ev.b === TOUCH_TYPES.KNOCKON) koCount++;
    });
    expect(koCount).toBe(1);
  });
});
