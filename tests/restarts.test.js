// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, RESTART_KINDS, ROLES } from '../src/sim/state.js';
import { setupRestart } from '../src/sim/restarts.js';
import { executeRestartFor } from '../src/sim/restartAI.js';
import { physicsStep } from '../src/sim/step.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('restarts', () => {
  it('enforces opponent exclusion distances, wall placement, penalty layout, and auto-execute', () => {
    const dt = 1 / tuning.loop.physicsHz;

    // Free kick near goal -> wall + 9.15 m opponent exclusion
    const sFk = createMatchState(601, tuning, pitch);
    sFk.match.enabled = 1;
    sFk.match.restartKind = RESTART_KINDS.FREE_KICK;
    sFk.match.restartTeam = 0;
    sFk.match.restartX = pitch.halfLength - 20;
    sFk.match.restartZ = 0;
    setupRestart(sFk, tuning, pitch);
    expect(sFk.phase).toBe(PHASES.FREE_KICK);

    let wallCount = 0;
    for (let i = 11; i < 22; i++) {
      if (sFk.players.role[i] === ROLES.GK) continue;
      if (sFk.players.restartRole[i] === 2) wallCount++;
      const d = Math.hypot(sFk.players.pos[i * 3] - sFk.match.restartX, sFk.players.pos[i * 3 + 2] - sFk.match.restartZ);
      expect(d).toBeGreaterThanOrEqual(9.05);
    }
    expect(wallCount).toBe(5);

    executeRestartFor(sFk, sFk.match.takerIndex, tuning, pitch);
    expect(sFk.phase).toBe(PHASES.OPEN_PLAY);
    expect(sFk.match.live).toBe(1);

    // Penalty layout -> everyone outside box except taker and opp GK
    const sPen = createMatchState(602, tuning, pitch);
    sPen.match.enabled = 1;
    const penSpot = pitch.getPenaltySpot('B');
    sPen.match.restartKind = RESTART_KINDS.PENALTY;
    sPen.match.restartTeam = 0;
    sPen.match.restartX = penSpot.x;
    sPen.match.restartZ = penSpot.z;
    setupRestart(sPen, tuning, pitch);
    expect(sPen.phase).toBe(PHASES.PENALTY);
    for (let i = 0; i < 22; i++) {
      if (i === sPen.match.takerIndex || i === 11) continue;
      expect(sPen.players.pos[i * 3]).toBeLessThanOrEqual(pitch.halfLength - pitch.penaltyAreaLength + 0.01);
    }
    physicsStep(sPen, dt, tuning, pitch);
    expect(sPen.match.deadBall).toBe(1);
  });
});
