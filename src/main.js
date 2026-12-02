// @ts-check
import { loadTuning } from './config/loadTuning.js';
import { createLoop } from './core/loop.js';
import { createPitchGeometry } from './sim/PitchGeometry.js';
import { createMatchState, ROLES, syncPrevTransforms } from './sim/state.js';
import { physicsStep, logicStep } from './sim/step.js';
import { emit } from './sim/events.js';
import { serializeState, deserializeState } from './sim/serialize.js';
import { SCENARIOS } from './sim/scenarios.js';
import { createGameScene } from './render/scene.js';
import { buildPitchView } from './render/pitchView.js';
import { buildStadiumView } from './render/stadiumView.js';
import { createPlayersView } from './render/playersView.js';
import { createEventLog } from './render/eventLog.js';
import { createQualityManager } from './render/quality.js';
import { createCameraRig } from './camera/cameraRig.js';
import { createDebugPanel } from './tools/debugPanel.js';

/**
 * Parse ?seed=<int> from window.location.search, falling back to defaultSeed.
 * @param {number} defaultSeed
 * @returns {number}
 */
function resolveSeed(defaultSeed) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('seed');
  if (raw !== null && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return defaultSeed;
}

/**
 * Find first player index on team (`0` or `1`) matching role.
 * @param {import('./sim/state.js').MatchState} state
 * @param {number} teamId
 * @param {number} roleId
 * @returns {number}
 */
function findPlayerByRole(state, teamId, roleId) {
  for (let i = 0; i < state.players.count; i++) {
    if (state.players.team[i] === teamId && state.players.role[i] === roleId) {
      return i;
    }
  }
  return -1;
}

const tuning = loadTuning();
const seed = resolveSeed(tuning.rng.defaultSeed);
const pitchGeo = createPitchGeometry(tuning.pitch);

// Mutable live copy for temporary demo tuning sliders in lil-gui (loadTuning output stays deep-frozen)
const liveSimTuning = {
  ...tuning,
  demo: {
    mode: tuning.demo.mode,
    speed: tuning.demo.speed,
    sweepSpeed: tuning.demo.sweepSpeed,
    radius: tuning.demo.radius,
    visualRadius: tuning.demo.visualRadius,
  },
};

let matchState = createMatchState(seed, tuning, pitchGeo);

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('renderCanvas'));
const pausedOverlay = /** @type {HTMLDivElement} */ (document.getElementById('paused-overlay'));

const gameScene = createGameScene(canvas);
buildPitchView(gameScene.scene, pitchGeo);
const stadiumView = buildStadiumView(gameScene.scene, pitchGeo);
const playersView = createPlayersView(gameScene.scene, tuning, matchState);
const eventLog = createEventLog();

const qualityManager = createQualityManager({
  engine: gameScene.engine,
  dirLight: gameScene.dirLight,
  tuning,
  shadowCasters: playersView.getShadowCasters(),
  stadiumView,
});

const cameraRig = createCameraRig(gameScene.scene, canvas, tuning, pitchGeo, matchState);

/** @type {Array<() => void>} */
const queuedSimActions = [];
/** @type {string | null} */
let savedSnapshotJson = null;
let snapshotStatus = 'none';

const loop = createLoop({
  physicsHz: tuning.loop.physicsHz,
  logicHz: tuning.loop.logicHz,
  maxFrameDt: tuning.loop.maxFrameDt,
  maxSubstepsPerFrame: tuning.loop.maxSubstepsPerFrame,
  onPhysicsStep(dt) {
    const pendingEvents = debugPanel.popPendingEvents();
    for (let i = 0; i < pendingEvents.length; i++) {
      emit(matchState, pendingEvents[i].type, pendingEvents[i].a);
    }
    while (queuedSimActions.length > 0) {
      const fn = queuedSimActions.shift();
      if (fn) fn();
    }
    physicsStep(matchState, dt, liveSimTuning);
  },
  onLogicStep(dt) {
    logicStep(matchState, dt);
  },
  onRender(alpha) {
    const rawDt = gameScene.engine.getDeltaTime() / 1000;
    playersView.update(matchState, alpha);
    cameraRig.update(matchState, alpha, rawDt, loop.isPaused());
    eventLog.update(matchState);
    debugPanel.update(
      gameScene.engine.getFps(),
      loop.stats,
      loop.isPaused(),
      matchState,
      snapshotStatus,
      cameraRig.getHudStats()
    );
    gameScene.scene.render();
  },
});

/**
 * Load a scenario by index, reset loop accumulator, and snap camera immediately.
 * @param {number} index
 */
function loadScenarioByIndex(index) {
  const scenario = SCENARIOS[index];
  if (!scenario) {
    return;
  }
  scenario.apply(matchState, pitchGeo, tuning);
  loop.resetAccumulator();
  debugPanel.setSelectedScenarioIndex(index);
  playersView.update(matchState, 0);
  cameraRig.snapToState(matchState, 0);
  eventLog.update(matchState);
}

const debugPanel = createDebugPanel({
  tuning,
  liveDemoCfg: liveSimTuning.demo,
  seed,
  scenarios: SCENARIOS,
  initialBallScale: playersView.getBallScale(),
  initialCameraMode: cameraRig.getMode(),
  initialQualityTier: qualityManager.getTier(),
  onCameraModeChange: (mode) => cameraRig.setMode(mode),
  onCameraDebugDrawChange: (enabled) => cameraRig.setDebugDraw(enabled),
  onQualityTierChange: (tier) => qualityManager.applyTier(tier),
  onBallScaleChange: (scale) => playersView.setBallScale(scale),
  onLoadScenario: loadScenarioByIndex,
  onQueueSimAction: (fn) => queuedSimActions.push(fn),
  onPossessionPreset: (who) => {
    queuedSimActions.push(() => {
      if (who === 'A') {
        matchState.ball.lastTouchTeam = 0;
        matchState.ball.lastTouchPlayer = findPlayerByRole(matchState, 0, ROLES.ST);
      } else if (who === 'B') {
        matchState.ball.lastTouchTeam = 1;
        matchState.ball.lastTouchPlayer = findPlayerByRole(matchState, 1, ROLES.ST);
      } else {
        matchState.ball.lastTouchTeam = -1;
        matchState.ball.lastTouchPlayer = -1;
      }
    });
  },
  onTeleportBall: (where) => {
    queuedSimActions.push(() => {
      let x = 0;
      let z = 0;
      if (where === 'ownBox') {
        const spot = pitchGeo.getPenaltySpot('A');
        x = spot.x;
        z = spot.z;
      } else if (where === 'oppBox') {
        const spot = pitchGeo.getPenaltySpot('B');
        x = spot.x;
        z = spot.z;
      } else if (where === 'corner') {
        const corner = pitchGeo.getCornerArc('B', 'top');
        x = corner.x;
        z = corner.z;
      }
      matchState.ball.pos[0] = x;
      matchState.ball.pos[1] = tuning.ball.radius;
      matchState.ball.pos[2] = z;
      syncPrevTransforms(matchState);
    });
  },
  onSaveSnapshot: () => {
    savedSnapshotJson = JSON.stringify(serializeState(matchState));
    snapshotStatus = `saved @ tick ${matchState.meta.tick}`;
  },
  onLoadSnapshot: () => {
    if (!savedSnapshotJson) {
      return;
    }
    matchState = deserializeState(JSON.parse(savedSnapshotJson));
    loop.resetAccumulator();
    snapshotStatus = `loaded @ tick ${matchState.meta.tick}`;
    playersView.update(matchState, 0);
    cameraRig.snapToState(matchState, 0);
  },
  onResetDemo: () => {
    matchState = createMatchState(seed, tuning, pitchGeo);
    loop.resetAccumulator();
    playersView.update(matchState, 0);
    cameraRig.snapToState(matchState, 0);
  },
});

function showPauseOverlay() {
  loop.pause();
  pausedOverlay.style.display = 'flex';
}

function resumeFromPause() {
  if (!loop.isPaused()) {
    return;
  }
  pausedOverlay.style.display = 'none';
  loop.resume();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    showPauseOverlay();
  }
});

window.addEventListener('blur', () => {
  showPauseOverlay();
});

pausedOverlay.addEventListener('click', (event) => {
  if (event.target === pausedOverlay) {
    resumeFromPause();
  }
});

window.addEventListener('keydown', (event) => {
  if (
    loop.isPaused() &&
    (event.key === 'p' ||
      event.key === 'P' ||
      event.key === ' ' ||
      event.key === 'Enter')
  ) {
    event.preventDefault();
    resumeFromPause();
    return;
  }

  if (event.code.startsWith('F') && event.code.length === 2) {
    const idx = Number.parseInt(event.code.slice(1), 10) - 1;
    if (idx >= 0 && idx < SCENARIOS.length) {
      event.preventDefault();
      loadScenarioByIndex(idx);
      return;
    }
  }

  const target = /** @type {HTMLElement | null} */ (event.target);
  const tag = target ? target.tagName : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    return;
  }

  if (event.key === 'c' || event.key === 'C') {
    cameraRig.cycleMode();
    debugPanel.setCameraMode(cameraRig.getMode());
    return;
  }

  if (event.code.startsWith('Digit') && event.code.length === 6) {
    const idx = Number.parseInt(event.code.slice(5), 10) - 1;
    if (idx >= 0 && idx < SCENARIOS.length) {
      loadScenarioByIndex(idx);
    }
  }
});

gameScene.engine.runRenderLoop(() => {
  const rawDtSeconds = gameScene.engine.getDeltaTime() / 1000;
  loop.frame(rawDtSeconds);
});
