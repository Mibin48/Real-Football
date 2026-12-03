// @ts-check
import { createMatchState, clearInputs, setPlayerPos, syncPrevTransforms } from '../sim/state.js';
import { stepPlayers, computeVSprintMax } from '../sim/locomotion.js';

/**
 * Prepare a clean isolated match state with player `playerIdx` at (0, 0) facing +X,
 * other players moved out of the way so separation doesn't interfere.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 * @param {number} [speedStat]
 */
function setupSoloRunner(tuning, geometry, speedStat = tuning.player.defaultSpeedStat) {
  const s = createMatchState(12345, tuning, geometry);
  let ctrlIdx = 0;
  for (let i = 0; i < s.players.count; i++) {
    if (s.players.controlledBy[i] === 0) {
      ctrlIdx = i;
    } else {
      setPlayerPos(s, i, -45 + (i % 5) * 3, 0, -25 + Math.floor(i / 5) * 3);
    }
  }
  setPlayerPos(s, ctrlIdx, 0, 0, 0);
  s.players.rotY[ctrlIdx] = Math.PI / 2;
  s.players.heading[ctrlIdx] = Math.PI / 2;
  s.players.speed[ctrlIdx] = 0;
  s.players.speedStat[ctrlIdx] = speedStat;
  s.players.stamina[ctrlIdx] = 1.0;
  syncPrevTransforms(s);
  clearInputs(s);
  return { s, ctrlIdx };
}

/**
 * 1. Sprint from rest (12 s).
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runSprintFromRest(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  setPlayerPos(s, ctrlIdx, -geometry.halfLength, 0, 0);
  syncPrevTransforms(s);
  const dt = 1 / tuning.loop.physicsHz;
  const vSprintMax = computeVSprintMax(s.players.speedStat[ctrlIdx], tuning.player);

  s.inputs.moveX[0] = 1;
  s.inputs.moveY[0] = 0;
  s.inputs.sprint[0] = 1;

  let timeTo515 = -1;
  let timeTo90Pct = -1;
  const totalTicks = Math.round(12 * tuning.loop.physicsHz);

  for (let t = 1; t <= totalTicks; t++) {
    stepPlayers(s, dt, tuning, geometry);
    const spd = s.players.speed[ctrlIdx];
    const simT = t * dt;
    if (timeTo515 < 0 && spd >= 5.15) timeTo515 = simT;
    if (timeTo90Pct < 0 && spd >= 0.9 * vSprintMax) timeTo90Pct = simT;
  }

  return {
    timeTo515,
    timeTo90Pct,
    topSpeed: s.players.speed[ctrlIdx],
    vSprintMax,
  };
}

/**
 * 2. Jog from rest.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runJogFromRest(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  const dt = 1 / tuning.loop.physicsHz;
  s.inputs.moveX[0] = 1;
  s.inputs.moveY[0] = 0;
  s.inputs.sprint[0] = 0;

  let timeTo99Pct = -1;
  const totalTicks = Math.round(5 * tuning.loop.physicsHz);
  for (let t = 1; t <= totalTicks; t++) {
    stepPlayers(s, dt, tuning, geometry);
    if (timeTo99Pct < 0 && s.players.speed[ctrlIdx] >= 0.99 * tuning.player.jogSpeed) {
      timeTo99Pct = t * dt;
    }
  }
  return {
    timeTo99Pct,
    jogSpeed: tuning.player.jogSpeed,
    finalSpeed: s.players.speed[ctrlIdx],
  };
}

/**
 * 3. Stop from sprint.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runStopFromSprint(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  const dt = 1 / tuning.loop.physicsHz;
  s.inputs.moveX[0] = 1;
  s.inputs.sprint[0] = 1;
  for (let t = 0; t < 5 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
  }

  s.inputs.moveX[0] = 0;
  s.inputs.sprint[0] = 0;
  let stopTime = -1;
  for (let t = 1; t <= 3 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
    if (s.players.speed[ctrlIdx] <= 0.05) {
      stopTime = t * dt;
      break;
    }
  }
  return { stopTime };
}

/**
 * 4. 180° reversal at sprint.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runReversal180(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  const dt = 1 / tuning.loop.physicsHz;
  s.inputs.moveX[0] = 1;
  s.inputs.sprint[0] = 1;
  for (let t = 0; t < 4 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
  }

  // Reverse to -X (theta = -PI/2)
  s.inputs.moveX[0] = -1;
  const targetTheta = -Math.PI / 2;
  const tolRad = (15 * Math.PI) / 180;
  let minSpeed = Infinity;
  let timeWithin15Deg = -1;
  let timeBackTo5 = -1;

  for (let t = 1; t <= 4 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
    const spd = s.players.speed[ctrlIdx];
    if (spd < minSpeed) minSpeed = spd;

    let diff = Math.abs(s.players.heading[ctrlIdx] - targetTheta);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    const simT = t * dt;
    if (timeWithin15Deg < 0 && diff <= tolRad) {
      timeWithin15Deg = simT;
    }
    if (timeBackTo5 < 0 && diff <= tolRad && spd >= 5.0) {
      timeBackTo5 = simT;
    }
  }
  return { minSpeed, timeWithin15Deg, timeBackTo5 };
}

/**
 * 5. 90° cut at sprint.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runCut90(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  const dt = 1 / tuning.loop.physicsHz;
  s.inputs.moveX[0] = 1;
  s.inputs.sprint[0] = 1;
  for (let t = 0; t < 4 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
  }

  const entrySpeed = s.players.speed[ctrlIdx];
  s.inputs.moveX[0] = 0;
  s.inputs.moveY[0] = 1;
  let minSpeed = entrySpeed;
  for (let t = 1; t <= 2 * tuning.loop.physicsHz; t++) {
    stepPlayers(s, dt, tuning, geometry);
    if (s.players.speed[ctrlIdx] < minSpeed) minSpeed = s.players.speed[ctrlIdx];
  }
  return { entrySpeed, minSpeed, ratio: minSpeed / entrySpeed };
}

/**
 * 6. Stamina drain: continuous sprint until S === 0.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runStaminaDrain(tuning, geometry) {
  const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
  const dt = 1 / tuning.loop.physicsHz;
  const vSprintMax = computeVSprintMax(s.players.speedStat[ctrlIdx], tuning.player);
  s.players.speed[ctrlIdx] = vSprintMax;
  s.players.locoState[ctrlIdx] = 3; // SPRINT
  s.inputs.sprint[0] = 1;
  let drainSeconds = -1;
  let angle = Math.PI / 2;
  for (let t = 1; t <= 60 * tuning.loop.physicsHz; t++) {
    // Run in a wide smooth circle so no 180-deg TURN interrupts sprinting
    angle += 0.35 * dt;
    s.inputs.moveX[0] = Math.sin(angle);
    s.inputs.moveY[0] = Math.cos(angle);
    stepPlayers(s, dt, tuning, geometry);
    if (s.players.stamina[ctrlIdx] <= 0) {
      drainSeconds = t * dt;
      break;
    }
  }
  return { drainSeconds };
}

/**
 * 7. Jockey strafe: steady speeds along forward, lateral, and backward axes.
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function runJockeyStrafe(tuning, geometry) {
  const measureAxis = (/** @type {number} */ mx, /** @type {number} */ mz) => {
    const { s, ctrlIdx } = setupSoloRunner(tuning, geometry);
    const dt = 1 / tuning.loop.physicsHz;
    s.inputs.jockey[0] = 1;
    s.inputs.jockeyHasTarget[0] = 1;
    s.inputs.jockeyTargetX[0] = 40;
    s.inputs.jockeyTargetZ[0] = 0;
    s.inputs.moveX[0] = mx;
    s.inputs.moveY[0] = mz;
    for (let t = 0; t < 2 * tuning.loop.physicsHz; t++) {
      stepPlayers(s, dt, tuning, geometry);
    }
    return s.players.speed[ctrlIdx];
  };

  return {
    forwardSpeed: measureAxis(1, 0),
    lateralSpeed: measureAxis(0, 1),
    backwardSpeed: measureAxis(-1, 0),
  };
}

/**
 * Pure per-tick driver for replaying a scripted test live on the pitch via slot 0 inputs.
 * Returns `true` while the script is still running, `false` when complete.
 * @param {number} scriptId - 1..7
 * @param {number} elapsedSec
 * @param {import('../sim/state.js').MatchState} state
 * @param {number} ctrlIdx
 * @returns {boolean}
 */
export function sampleLiveScript(scriptId, elapsedSec, state, ctrlIdx) {
  const inp = state.inputs;
  inp.moveX[0] = 0;
  inp.moveY[0] = 0;
  inp.sprint[0] = 0;
  inp.jockey[0] = 0;
  inp.jockeyHasTarget[0] = 0;

  if (scriptId === 1) {
    if (elapsedSec > 6.0) return false;
    inp.moveX[0] = 1;
    inp.sprint[0] = 1;
    return true;
  }
  if (scriptId === 2) {
    if (elapsedSec > 4.5) return false;
    inp.moveX[0] = 1;
    return true;
  }
  if (scriptId === 3) {
    if (elapsedSec > 5.0) return false;
    if (elapsedSec < 3.5) {
      inp.moveX[0] = 1;
      inp.sprint[0] = 1;
    }
    return true;
  }
  if (scriptId === 4) {
    if (elapsedSec > 5.5) return false;
    inp.moveX[0] = elapsedSec < 3.0 ? 1 : -1;
    inp.sprint[0] = 1;
    return true;
  }
  if (scriptId === 5) {
    if (elapsedSec > 5.0) return false;
    if (elapsedSec < 3.0) {
      inp.moveX[0] = 1;
    } else {
      inp.moveY[0] = 1;
    }
    inp.sprint[0] = 1;
    return true;
  }
  if (scriptId === 6) {
    if (state.players.stamina[ctrlIdx] <= 0 || elapsedSec > 50.0) return false;
    const angle = Math.PI / 2 + 0.35 * elapsedSec;
    inp.moveX[0] = Math.sin(angle);
    inp.moveY[0] = Math.cos(angle);
    inp.sprint[0] = 1;
    return true;
  }
  if (scriptId === 7) {
    if (elapsedSec > 4.5) return false;
    inp.jockey[0] = 1;
    inp.jockeyHasTarget[0] = 1;
    inp.jockeyTargetX[0] = 40;
    inp.jockeyTargetZ[0] = 0;
    if (elapsedSec < 1.5) inp.moveX[0] = 1;
    else if (elapsedSec < 3.0) inp.moveY[0] = 1;
    else inp.moveX[0] = -1;
    return true;
  }
  return false;
}
