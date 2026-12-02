// @ts-check
import { loadTuning } from './config/loadTuning.js';
import { createLoop } from './core/loop.js';
import { createPitchGeometry } from './sim/PitchGeometry.js';
import { createMatchState } from './sim/matchState.js';
import { physicsStep, logicStep } from './sim/step.js';
import { createGameScene } from './render/scene.js';
import { buildPitchView } from './render/pitchView.js';
import { createDemoView } from './render/demoView.js';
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

const tuning = loadTuning();
const seed = resolveSeed(tuning.rng.defaultSeed);
const pitchGeo = createPitchGeometry(tuning.pitch);

// Mutable live copy for demo tuning sliders in lil-gui (loadTuning output stays deep-frozen)
const liveSimTuning = {
  demo: {
    speed: tuning.demo.speed,
    radius: tuning.demo.radius,
    visualRadius: tuning.demo.visualRadius,
  },
};

let matchState = createMatchState(seed, tuning);

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('renderCanvas'));
const pausedOverlay = /** @type {HTMLDivElement} */ (document.getElementById('paused-overlay'));

const gameScene = createGameScene(canvas, tuning);
buildPitchView(gameScene.scene, pitchGeo);
const demoView = createDemoView(gameScene.scene, tuning.demo);

const loop = createLoop({
  physicsHz: tuning.loop.physicsHz,
  logicHz: tuning.loop.logicHz,
  maxFrameDt: tuning.loop.maxFrameDt,
  maxSubstepsPerFrame: tuning.loop.maxSubstepsPerFrame,
  onPhysicsStep(dt) {
    physicsStep(matchState, dt, liveSimTuning);
  },
  onLogicStep(dt) {
    logicStep(matchState, dt);
  },
  onRender(alpha) {
    demoView.update(matchState.demo, alpha);
    debugPanel.update(gameScene.engine.getFps(), loop.stats, loop.isPaused());
    gameScene.scene.render();
  },
});

const debugPanel = createDebugPanel({
  tuning,
  liveDemoCfg: liveSimTuning.demo,
  seed,
  onToggleOrbit: (enabled) => gameScene.setOrbitEnabled(enabled),
  onResetDemo: () => {
    matchState = createMatchState(seed, tuning);
    demoView.update(matchState.demo, 0);
  },
  isOrbitEnabled: () => gameScene.isOrbitEnabled(),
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
  if ((event.key === 'p' || event.key === 'P') && loop.isPaused()) {
    resumeFromPause();
  }
});

gameScene.engine.runRenderLoop(() => {
  const rawDtSeconds = gameScene.engine.getDeltaTime() / 1000;
  loop.frame(rawDtSeconds);
});
