// @ts-check
import { createMatchState, PHASES, TACKLE_OUTCOMES } from '../sim/state.js';
import { SCENARIOS } from '../sim/scenarios.js';
import { physicsStep, logicStep } from '../sim/step.js';
import { requestTackle, requestSlide } from '../sim/defending.js';
import { EVENT_TYPES, drainEvents } from '../sim/events.js';

/**
 * Run N seeded standing-tackle trials in `tackleLab` and return success stats.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {{ trials?: number, mode?: 'jog'|'sprint'|'shield', poke?: boolean, tackleStat?: number }} [opts]
 */
export function runTackleLabBatch(tuning, geometry, opts = {}) {
  const trials = opts.trials ?? 200;
  const mode = opts.mode ?? 'jog';
  const poke = Boolean(opts.poke);
  const dt = 1 / tuning.loop.physicsHz;
  const logicRatio = tuning.loop.physicsHz / tuning.loop.logicHz;
  const scenario = SCENARIOS.find((s) => s.id === 'tackleLab');

  let wins = 0;
  let keeps = 0;
  let misses = 0;

  for (let t = 0; t < trials; t++) {
    const state = createMatchState(1000 + t, tuning, geometry);
    scenario?.apply(state, geometry, tuning);
    if (opts.tackleStat !== undefined) {
      state.players.tackleStat[14] = opts.tackleStat;
    }

    let tackled = false;
    let outcome = -1;
    for (let tick = 0; tick < 360; tick++) {
      // Script dribbler (player 9)
      if (mode === 'shield') {
        state.players.intentX[9] = 0;
        state.players.intentZ[9] = 0;
        state.players.intentSprint[9] = 0;
        state.players.pos[14 * 3] = state.players.pos[9 * 3] + 1.0;
        state.players.pos[14 * 3 + 2] = state.players.pos[9 * 3 + 2];
      } else {
        state.players.intentX[9] = 1;
        state.players.intentZ[9] = 0;
        state.players.intentSprint[9] = mode === 'sprint' ? 1 : 0;
      }

      // Script defender (player 14) advancing toward dribbler
      const dx = state.players.pos[9 * 3] - state.players.pos[14 * 3];
      const dz = state.players.pos[9 * 3 + 2] - state.players.pos[14 * 3 + 2];
      const dist = Math.hypot(dx, dz);
      if (dist > 0.1) {
        state.players.intentX[14] = dx / dist;
        state.players.intentZ[14] = dz / dist;
      }
      if (!tackled && dist <= 1.75) {
        tackled = requestTackle(state, 14, 9, poke, tuning);
      }

      physicsStep(state, dt, tuning, geometry);
      if (tick % logicRatio === 0) logicStep(state, dt * logicRatio, tuning, geometry);

      drainEvents(state, (ev) => {
        if (ev.type === EVENT_TYPES.TACKLE_RESULT) {
          outcome = ev.a;
        }
      });
      if (outcome >= 0) break;
    }

    if (outcome === TACKLE_OUTCOMES.WON_LOOSE) wins++;
    else if (outcome === TACKLE_OUTCOMES.WON_KEEP) {
      wins++;
      keeps++;
    } else {
      misses++;
    }
  }

  return {
    trials,
    wins,
    keeps,
    misses,
    winRate: wins / trials,
    keepShare: wins > 0 ? keeps / wins : 0,
  };
}

/**
 * Run a single scripted slide tackle trial.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {'front'|'side'|'behind'} approach
 * @param {number} [seed=42]
 */
export function runSlideLabTrial(tuning, geometry, approach = 'front', seed = 42) {
  const dt = 1 / tuning.loop.physicsHz;
  const state = createMatchState(seed, tuning, geometry);
  const scenario = SCENARIOS.find((s) => s.id === 'slideLab');
  scenario?.apply(state, geometry, tuning);
  state.phase = PHASES.OPEN_PLAY;

  // Position defender (14) for requested approach
  if (approach === 'front') {
    state.players.pos[14 * 3] = 5.0;
    state.players.pos[14 * 3 + 2] = 0;
    state.players.rotY[14] = -Math.PI / 2;
    state.players.heading[14] = -Math.PI / 2;
    state.players.speed[14] = 6.0;
  } else if (approach === 'side') {
    state.players.pos[14 * 3] = 2.0;
    state.players.pos[14 * 3 + 2] = -3.0;
    state.players.rotY[14] = 0;
    state.players.heading[14] = 0;
    state.players.speed[14] = 6.0;
  } else {
    state.players.pos[14 * 3] = -2.2;
    state.players.pos[14 * 3 + 2] = 0;
    state.players.rotY[14] = Math.PI / 2;
    state.players.heading[14] = Math.PI / 2;
    state.players.speed[14] = 7.5;
  }

  let fouls = 0;
  let cards = 0;
  let slid = false;
  let maxFallTimer = 0;

  for (let tick = 0; tick < 240; tick++) {
    state.players.intentX[9] = 1;
    state.players.intentZ[9] = 0;
    if (!slid && tick >= 5) {
      slid = requestSlide(
        state,
        14,
        Math.sin(state.players.rotY[14]),
        Math.cos(state.players.rotY[14]),
        tuning
      );
    }
    physicsStep(state, dt, tuning, geometry);
    if (state.players.fallTimer[9] > maxFallTimer) {
      maxFallTimer = state.players.fallTimer[9];
    }
    drainEvents(state, (ev) => {
      if (ev.type === EVENT_TYPES.FOUL_CALLED) fouls++;
      if (ev.type === EVENT_TYPES.CARD) cards++;
    });
  }

  return { fouls, cards, slid, victimFallTimer: maxFallTimer };
}
