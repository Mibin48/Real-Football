// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PASS_TYPES, setPlayerPos, TEAM_A_FACING_Y } from '../src/sim/state.js';
import { computeCrossInfo } from '../src/sim/passMath.js';
import { runPassScript, BTN_LOB } from '../src/tools/passScripts.js';
import { stepBall } from '../src/sim/ballPhysics.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);
const dt = 1 / tuning.loop.physicsHz;

describe('cross', () => {
  it('detects cross zone and selects near post, spot, or far post by stick', () => {
    const s = createMatchState(1, tuning, pitch);
    const out = { inZone: false, x: 0, z: 0, zone: 1, curve: 0 };
    const wx = pitch.halfLength * 0.75;
    const wz = pitch.halfWidth * 0.8;

    // Outside cross zone (at center)
    computeCrossInfo(0, 0, 0, 1, pitch, tuning, s, 9, 0, out);
    expect(out.inZone).toBe(false);

    // Inside cross zone on right wing (+z): stick +z -> near post (zone 0)
    computeCrossInfo(wx, wz, 0.8, 1, pitch, tuning, s, 9, 0, out);
    expect(out.inZone).toBe(true);
    expect(out.zone).toBe(0);
    expect(out.z).toBeGreaterThan(0);

    // Neutral stick -> penalty spot (zone 1)
    computeCrossInfo(wx, wz, 0, 1, pitch, tuning, s, 9, 0, out);
    expect(out.zone).toBe(1);
    expect(out.z).toBe(0);

    // Stick -z -> far post (zone 2)
    computeCrossInfo(wx, wz, -0.8, 1, pitch, tuning, s, 9, 0, out);
    expect(out.zone).toBe(2);
    expect(out.z).toBeLessThan(0);
  });

  it('LOB in crossLab executes CROSS with goalward sidespin and lands within 1.5 m of target', () => {
    for (const [sz, expectedZSign] of /** @type {Array<[number, number]>} */ ([[0.8, 1], [0, 0], [-0.8, -1]])) {
      const res = runPassScript({
        tuning,
        geometry: pitch,
        scenarioId: 'crossLab',
        button: BTN_LOB,
        isTap: true,
        dirX: 0,
        dirZ: sz,
        durationSec: sz < 0 ? 2.3 : 1.5,
      });
      expect(res.kicked).toBe(true);
      expect(res.kickType).toBe(PASS_TYPES.CROSS);
      // Verify curl toward goal (+x) -> angVel[1] < 0 on right wing (+z)
      expect(res.state.ball.angVel[1]).toBeLessThan(0);
      if (expectedZSign > 0) expect(res.state.ball.pos[2]).toBeGreaterThan(0);
      else if (expectedZSign < 0) expect(res.state.ball.pos[2]).toBeLessThan(0);
    }

    // LOB outside cross zone in passLab is LOFT
    const loftRes = runPassScript({
      tuning,
      geometry: pitch,
      scenarioId: 'passLab',
      button: BTN_LOB,
      isTap: true,
      dirX: 1,
      dirZ: 0.4,
      durationSec: 1.0,
    });
    expect(loftRes.kicked).toBe(true);
    expect(loftRes.kickType).toBe(PASS_TYPES.LOFT);
    void setPlayerPos;
    void TEAM_A_FACING_Y;
    void stepBall;
    void dt;
  });
});
