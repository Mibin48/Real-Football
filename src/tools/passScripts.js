// @ts-check
import { createMatchState, TASKS } from '../sim/state.js';
import { SCENARIOS } from '../sim/scenarios.js';
import { physicsStep, logicStep } from '../sim/step.js';
import { drainEvents, EVENT_TYPES } from '../sim/events.js';
import { requestAction, BTN_PASS, BTN_THROUGH, BTN_LOB } from '../sim/passing.js';

export { BTN_PASS, BTN_THROUGH, BTN_LOB };

/**
 * Enable or disable scripted diagonal runner intents in runnerLab.
 * @param {import('../sim/state.js').MatchState} state
 * @param {boolean} diagonalRunner
 * @param {boolean} touchlineRunner
 */
export function applyRunnerLabIntents(state, diagonalRunner, touchlineRunner) {
  const p = state.players;
  if (diagonalRunner && p.task[8] !== TASKS.RECEIVE) {
    p.task[8] = TASKS.SCRIPTED;
    p.intentX[8] = 0.85;
    p.intentZ[8] = 0.45;
    p.intentSprint[8] = 0;
  } else if (!diagonalRunner && p.task[8] === TASKS.SCRIPTED) {
    p.task[8] = TASKS.NONE;
    p.intentX[8] = 0;
    p.intentZ[8] = 0;
    p.intentSprint[8] = 0;
  }

  if (touchlineRunner && p.task[6] !== TASKS.RECEIVE) {
    p.task[6] = TASKS.SCRIPTED;
    p.intentX[6] = 0.45;
    p.intentZ[6] = 0.89;
    p.intentSprint[6] = 0;
  } else if (!touchlineRunner && p.task[6] === TASKS.SCRIPTED) {
    p.task[6] = TASKS.NONE;
    p.intentX[6] = 0;
    p.intentZ[6] = 0;
    p.intentSprint[6] = 0;
  }
}

/**
 * Run a scripted pass test on a named scenario.
 * @param {Object} opts
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} opts.geometry
 * @param {string} opts.scenarioId
 * @param {number} [opts.seed=12345]
 * @param {number} [opts.passerIdx=9]
 * @param {number} [opts.button=BTN_PASS]
 * @param {number} [opts.charge=0.3]
 * @param {boolean} [opts.isTap=true]
 * @param {number} [opts.dirX=1]
 * @param {number} [opts.dirZ=0]
 * @param {boolean} [opts.diagonalRunner=false]
 * @param {boolean} [opts.touchlineRunner=false]
 * @param {number} [opts.kickAtTick=6]
 * @param {number} [opts.durationSec=3.0]
 */
export function runPassScript({
  tuning,
  geometry,
  scenarioId,
  seed = 12345,
  passerIdx = 9,
  button = BTN_PASS,
  charge = 0.3,
  isTap = true,
  dirX = 1,
  dirZ = 0,
  diagonalRunner = false,
  touchlineRunner = false,
  kickAtTick = 6,
  durationSec = 3.0,
}) {
  const state = createMatchState(seed, tuning, geometry);
  const sc = SCENARIOS.find((s) => s.id === scenarioId);
  if (!sc) throw new Error(`Unknown scenario: ${scenarioId}`);
  sc.apply(state, geometry, tuning);
  drainEvents(state, () => {});

  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const totalTicks = Math.round(durationSec * tuning.loop.physicsHz);

  let kicked = false;
  let kickSpeed = 0;
  let kickType = 0;
  let receiverAtKick = -1;
  let received = false;

  for (let t = 0; t < totalTicks; t++) {
    applyRunnerLabIntents(state, diagonalRunner, touchlineRunner);
    if (t === kickAtTick) {
      requestAction(state, passerIdx, button, charge, isTap, tuning, geometry, dirX, dirZ);
    }
    physicsStep(state, dt, tuning, geometry);
    if (t % logicRatio === 0) {
      logicStep(state, 1 / tuning.loop.logicHz, tuning, geometry);
    }
    drainEvents(state, (ev) => {
      if (ev.type === EVENT_TYPES.PASS_KICKED) {
        kicked = true;
        kickSpeed = ev.a;
        kickType = ev.b;
        receiverAtKick = ev.j;
      }
      if (ev.type === EVENT_TYPES.POSSESSION_CHANGED && ev.i >= 0 && ev.i === receiverAtKick) {
        received = true;
      }
    });
  }

  return {
    state,
    kicked,
    kickSpeed,
    kickType,
    receiverAtKick,
    received,
  };
}
