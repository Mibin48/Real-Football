// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState, PHASES, GK_STATES, setPlayerPos, syncPrevTransforms } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { EVENT_TYPES, drainEvents } from '../src/sim/events.js';
import { serializeState, deserializeState, stateEquals } from '../src/sim/serialize.js';
import { runSlideLabTrial } from '../src/tools/defendScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('fouls, cards & GK box immunity', () => {
  it('records fouls and cards without stopping play, and serializes discipline', () => {
    const r = runSlideLabTrial(tuning, pitch, 'behind', 12);
    expect(r.fouls).toBeGreaterThanOrEqual(1);

    const s = createMatchState(12, tuning, pitch);
    s.discipline.foulsA = 2;
    s.discipline.foulsB = 1;
    s.discipline.yellow[14] = 1;
    const restored = deserializeState(serializeState(s));
    expect(stateEquals(s, restored)).toBe(true);
    expect(s.phase).toBe(PHASES.PRE_MATCH);
  });

  it('emits GK box immunity FOUL_CALLED when opponent contacts keeper in HOLD inside 6-yard box', () => {
    const dt = 1 / tuning.loop.physicsHz;
    const s = createMatchState(77, tuning, pitch);
    s.phase = PHASES.OPEN_PLAY;
    const goalB = pitch.getGoalCenter('B');
    setPlayerPos(s, 11, goalB.x - 1.5, 0, 0);
    s.players.gkState[11] = GK_STATES.HOLD;
    s.players.gkHoldTimer[11] = 2.0;
    s.ball.possessor = 11;
    setPlayerPos(s, 9, goalB.x - 1.5, 0, 0.2);
    syncPrevTransforms(s);

    physicsStep(s, dt, tuning, pitch);
    /** @type {import('../src/sim/events.js').SimEventSlot | undefined} */
    let foul;
    drainEvents(s, (e) => {
      if (e.type === EVENT_TYPES.FOUL_CALLED && !foul) foul = e;
    });
    expect(foul).toBeDefined();
    expect(foul?.i).toBe(9);
    expect(foul?.j).toBe(11);
    expect(foul?.a).toBeCloseTo(0.5, 4);
  });
});
