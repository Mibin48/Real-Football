// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, RESTART_KINDS, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { SCENARIOS } from '../src/sim/scenarios.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('foulRules & advantage', () => {
  it('awards FREE_KICK outside box, PENALTY inside defending box, and advantage recall on possession loss', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(501, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'boxFoulLab')?.apply(s, pitch, tuning);
    s.match.pendingFoul.has = 1;
    s.match.pendingFoul.fouler = 14;
    s.match.pendingFoul.victim = 9;
    s.match.pendingFoul.severity = 0.7;
    s.match.pendingFoul.x = s.players.pos[9 * 3];
    s.match.pendingFoul.z = s.players.pos[9 * 3 + 2];
    s.match.pendingFoul.card = 1;

    physicsStep(s, dt, tuning, pitch);
    expect(s.phase).toBe(PHASES.OUT_OF_BOUNDS);
    expect(s.match.restartKind).toBe(RESTART_KINDS.PENALTY);
    expect(s.match.restartTeam).toBe(0);

    // Advantage + recall
    const sAdv = createMatchState(502, tuning, pitch);
    SCENARIOS.find((x) => x.id === 'advantageLab')?.apply(sAdv, pitch, tuning);
    sAdv.match.pendingFoul.has = 1;
    sAdv.match.pendingFoul.fouler = 14;
    sAdv.match.pendingFoul.victim = 9;
    sAdv.match.pendingFoul.severity = 0.4;
    sAdv.match.pendingFoul.x = 10;
    sAdv.match.pendingFoul.z = 0;
    sAdv.match.pendingFoul.card = 0;

    physicsStep(sAdv, dt, tuning, pitch);
    expect(sAdv.match.advantage.active).toBe(1);
    expect(sAdv.phase).toBe(PHASES.OPEN_PLAY);

    // Opponent gains possession -> recall
    sAdv.ball.possessor = 14;
    setPlayerPos(sAdv, 14, sAdv.ball.pos[0], 0, sAdv.ball.pos[2]);
    syncPrevTransforms(sAdv);
    physicsStep(sAdv, dt, tuning, pitch);
    expect(sAdv.match.advantage.active).toBe(0);
    expect(sAdv.match.restartKind).toBe(RESTART_KINDS.FREE_KICK);
  });
});
