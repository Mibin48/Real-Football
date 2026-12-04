// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import {
  createMatchState,
  ACTION_STATES,
  ACTION_CLIPS,
  PASS_TYPES,
  SHOT_TYPES,
  actionClipKindForPass,
  actionClipKindForShot,
  chooseKickFoot,
} from '../src/sim/state.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { physicsStep } from '../src/sim/step.js';
import { requestAction, BTN_PASS, BTN_SHOOT } from '../src/sim/passing.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { serve } from '../src/tools/serve.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('actionState & sim additions', () => {
  it('chooseKickFoot picks right (1) on right side or tie, left (0) on left side', () => {
    // Facing +z (rotY = 0): right side is -x, left side is +x
    expect(chooseKickFoot(0, 0, 0, -0.5, 0.5)).toBe(1);
    expect(chooseKickFoot(0, 0, 0, 0.5, 0.5)).toBe(0);
    expect(chooseKickFoot(0, 0, 0, 0, 0.5)).toBe(1);
    // Facing +x (rotY = PI/2): right side is +z, left side is -z
    expect(chooseKickFoot(Math.PI / 2, 0, 0, 0.5, 0.5)).toBe(1);
    expect(chooseKickFoot(Math.PI / 2, 0, 0, 0.5, -0.5)).toBe(0);
  });

  it('actionClipKind mapping covers all PASS_TYPES and SHOT_TYPES', () => {
    expect(actionClipKindForPass(PASS_TYPES.GROUND)).toBe(ACTION_CLIPS.PASS_SHORT);
    expect(actionClipKindForPass(PASS_TYPES.DRIVEN)).toBe(ACTION_CLIPS.PASS_SHORT);
    expect(actionClipKindForPass(PASS_TYPES.THROUGH)).toBe(ACTION_CLIPS.PASS_SHORT);
    expect(actionClipKindForPass(PASS_TYPES.LOFT)).toBe(ACTION_CLIPS.PASS_LOFT);
    expect(actionClipKindForPass(PASS_TYPES.CROSS)).toBe(ACTION_CLIPS.PASS_LOFT);
    expect(actionClipKindForPass(PASS_TYPES.THROUGH_LOFT)).toBe(ACTION_CLIPS.PASS_LOFT);

    expect(actionClipKindForShot(SHOT_TYPES.NORMAL)).toBe(ACTION_CLIPS.SHOT);
    expect(actionClipKindForShot(SHOT_TYPES.POWER)).toBe(ACTION_CLIPS.SHOT);
    expect(actionClipKindForShot(SHOT_TYPES.FINESSE)).toBe(ACTION_CLIPS.SHOT);
    expect(actionClipKindForShot(SHOT_TYPES.VOLLEY)).toBe(ACTION_CLIPS.VOLLEY);
    expect(actionClipKindForShot(SHOT_TYPES.HEADER_SHOT)).toBe(ACTION_CLIPS.HEADER);
    expect(actionClipKindForShot(SHOT_TYPES.HEADER_PASS)).toBe(ACTION_CLIPS.HEADER);
    expect(actionClipKindForShot(SHOT_TYPES.HEADER_CLEAR)).toBe(ACTION_CLIPS.HEADER);
  });

  it('sets actionDuration on WINDUP & FOLLOW, sets reactTimer on TRAP, and preserves snapshot restore', () => {
    const s = createMatchState(501, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'shootLab')?.apply(s, pitch, tuning);
    requestAction(s, 9, BTN_SHOOT, 0.7, false, tuning, pitch, 1, 0, 0);
    expect(s.players.actionState[9]).toBe(ACTION_STATES.WINDUP);
    expect(s.players.actionDuration[9]).toBeCloseTo(tuning.shooting.windup, 4);
    expect(s.players.actionClipKind[9]).toBe(ACTION_CLIPS.SHOT);

    // Mid-WINDUP snapshot restore
    for (let k = 0; k < 4; k++) physicsStep(s, dt, tuning, pitch);
    const snap = serializeState(s);
    const s2 = deserializeState(snap);
    for (let k = 0; k < 40; k++) {
      physicsStep(s, dt, tuning, pitch);
      physicsStep(s2, dt, tuning, pitch);
    }
    expect(stateEquals(s, s2)).toBe(true);

    // TRAP sets reactTimer & reactType; new kick clears it
    const sTrap = createMatchState(502, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'trapLab')?.apply(sTrap, pitch, tuning);
    serve(sTrap, 9, 2.0, 0.15, 12, tuning);
    for (let k = 0; k < 40; k++) {
      physicsStep(sTrap, dt, tuning, pitch);
      if (sTrap.players.reactTimer[9] > 0) break;
    }
    expect(sTrap.players.reactTimer[9]).toBeGreaterThan(0);
    expect(sTrap.players.reactType[9]).toBe(ACTION_CLIPS.TRAP_GROUND);

    if (sTrap.ball.possessor === 9) {
      requestAction(sTrap, 9, BTN_PASS, 0.3, true, tuning, pitch, 1, 0, 0);
      expect(sTrap.players.reactTimer[9]).toBe(0);
    }
  });
});
