// @ts-check
import GUI from 'lil-gui';
import { EVENT_TYPES } from '../sim/events.js';

/**
 * @typedef {Object} DebugPanelOptions
 * @property {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @property {{ mode: string, speed: number, sweepSpeed: number, radius: number }} liveDemoCfg
 * @property {number} seed
 * @property {Array<{ id: string, label: string }>} scenarios
 * @property {number} initialBallScale
 * @property {import('../camera/cameraRig.js').CameraMode} initialCameraMode
 * @property {import('../render/quality.js').QualityTier} initialQualityTier
 * @property {(mode: import('../camera/cameraRig.js').CameraMode) => void} onCameraModeChange
 * @property {(enabled: boolean) => void} onCameraDebugDrawChange
 * @property {(tier: import('../render/quality.js').QualityTier) => void} onQualityTierChange
 * @property {(scale: number) => void} onBallScaleChange
 * @property {(scenarioIndex: number) => void} onLoadScenario
 * @property {(action: () => void) => void} onQueueSimAction
 * @property {(type: 'A' | 'B' | 'none') => void} onPossessionPreset
 * @property {(where: 'ownBox' | 'halfway' | 'oppBox' | 'corner') => void} onTeleportBall
 * @property {() => void} onSaveSnapshot
 * @property {() => void} onLoadSnapshot
 * @property {() => void} onResetDemo
 */

/**
 * Create top-left monospace HUD and lil-gui debug panel.
 * Must be created/destroyed from main.js only.
 * @param {DebugPanelOptions} options
 */
export function createDebugPanel({
  tuning,
  liveDemoCfg,
  seed,
  scenarios,
  initialBallScale,
  initialCameraMode,
  initialQualityTier,
  onCameraModeChange,
  onCameraDebugDrawChange,
  onQualityTierChange,
  onBallScaleChange,
  onLoadScenario,
  onQueueSimAction,
  onPossessionPreset,
  onTeleportBall,
  onSaveSnapshot,
  onLoadSnapshot,
  onResetDemo,
}) {
  const hudEl = document.createElement('div');
  hudEl.id = 'debug-hud';
  hudEl.style.position = 'fixed';
  hudEl.style.top = '10px';
  hudEl.style.left = '10px';
  hudEl.style.padding = '8px 12px';
  hudEl.style.background = 'rgba(0, 0, 0, 0.65)';
  hudEl.style.color = '#e6edf3';
  hudEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  hudEl.style.fontSize = '12px';
  hudEl.style.lineHeight = '1.45';
  hudEl.style.borderRadius = '6px';
  hudEl.style.pointerEvents = 'none';
  hudEl.style.whiteSpace = 'pre';
  hudEl.style.zIndex = '500';
  hudEl.style.display = tuning.debug.showHud ? 'block' : 'none';
  document.body.appendChild(hudEl);

  const gui = new GUI({ title: 'Phase 1 Debug' });

  const infoFolder = gui.addFolder('Tuning (Read-Only)');
  const infoState = {
    loop: `${tuning.loop.physicsHz}Hz phys / ${tuning.loop.logicHz}Hz logic`,
    pitch: `${tuning.pitch.length}m x ${tuning.pitch.width}m`,
    seed: String(seed),
  };
  infoFolder.add(infoState, 'loop').name('Loop').disable();
  infoFolder.add(infoState, 'pitch').name('Pitch').disable();
  infoFolder.add(infoState, 'seed').name('Seed').disable();

  // Camera & Quality
  const camFolder = gui.addFolder('Camera & Quality');
  const camState = {
    mode: initialCameraMode,
    debugDraw: false,
    quality: initialQualityTier,
  };
  const camModeController = camFolder
    .add(camState, 'mode', ['broadcast', 'dls', 'debugOrbit'])
    .name('Camera mode (C)')
    .onChange((/** @type {import('../camera/cameraRig.js').CameraMode} */ val) => {
      onCameraModeChange(val);
    });
  camFolder
    .add(camState, 'debugDraw')
    .name('Camera debug draw')
    .onChange((/** @type {boolean} */ val) => {
      onCameraDebugDrawChange(val);
    });
  camFolder
    .add(camState, 'quality', ['low', 'medium', 'high'])
    .name('Quality tier')
    .onChange((/** @type {import('../render/quality.js').QualityTier} */ val) => {
      onQualityTierChange(val);
    });

  // Temporary ball & possession test aids (removed in Phase 2)
  const demoFolder = gui.addFolder('Temp Ball & Camera Aids');
  demoFolder
    .add(liveDemoCfg, 'mode', ['circle', 'sweep', 'stationary'])
    .name('Ball mode');
  demoFolder.add(liveDemoCfg, 'speed', 1, 30, 0.5).name('Circle speed');
  demoFolder.add(liveDemoCfg, 'sweepSpeed', 5, 45, 1).name('Sweep speed');
  demoFolder.add(liveDemoCfg, 'radius', 2, 32, 0.5).name('Circle radius');
  const visualState = { ballScale: initialBallScale };
  demoFolder
    .add(visualState, 'ballScale', 1, 4, 0.1)
    .name('Ball scale')
    .onChange((/** @type {number} */ val) => {
      onBallScaleChange(val);
    });
  demoFolder
    .add({ fn: () => onPossessionPreset('A') }, 'fn')
    .name('Possession: A striker');
  demoFolder
    .add({ fn: () => onPossessionPreset('B') }, 'fn')
    .name('Possession: B striker');
  demoFolder
    .add({ fn: () => onPossessionPreset('none') }, 'fn')
    .name('Possession: none');
  demoFolder
    .add({ fn: () => onTeleportBall('ownBox') }, 'fn')
    .name('Ball -> Own box');
  demoFolder
    .add({ fn: () => onTeleportBall('halfway') }, 'fn')
    .name('Ball -> Halfway');
  demoFolder
    .add({ fn: () => onTeleportBall('oppBox') }, 'fn')
    .name('Ball -> Opposition box');
  demoFolder
    .add({ fn: () => onTeleportBall('corner') }, 'fn')
    .name('Ball -> Near corner flag');

  // Scenarios
  const scenarioFolder = gui.addFolder('Scenarios (1-8 / F1-F8)');
  /** @type {Record<string, number>} */
  const scenarioOptions = {};
  for (let i = 0; i < scenarios.length; i++) {
    scenarioOptions[scenarios[i].label] = i;
  }
  const scenarioState = {
    selectedIndex: 0,
    load() {
      onLoadScenario(Number(scenarioState.selectedIndex));
    },
  };
  const scenarioController = scenarioFolder
    .add(scenarioState, 'selectedIndex', scenarioOptions)
    .name('Scenario');
  scenarioFolder.add(scenarioState, 'load').name('Load');

  // Test events (queued to run at start of next physicsStep)
  const eventsFolder = gui.addFolder('Emit Test Event');
  const queueEvent = (/** @type {number} */ type, /** @type {number} */ a) => {
    onQueueSimAction(() => {
      // Handled by main.js emit wrapper
      void type;
      void a;
    });
  };
  void queueEvent;
  eventsFolder
    .add({ fn: () => onEmitEvent(EVENT_TYPES.BALL_KICKED, 18.2) }, 'fn')
    .name('BALL_KICKED');
  eventsFolder
    .add({ fn: () => onEmitEvent(EVENT_TYPES.POST_HIT, 12.5) }, 'fn')
    .name('POST_HIT');
  eventsFolder
    .add({ fn: () => onEmitEvent(EVENT_TYPES.GOAL_SCORED, 1.0) }, 'fn')
    .name('GOAL_SCORED');
  eventsFolder
    .add({ fn: () => onEmitEvent(EVENT_TYPES.WHISTLE, 0.0) }, 'fn')
    .name('WHISTLE');

  /** @type {Array<{ type: number, a: number }>} */
  const pendingEvents = [];
  /**
   * @param {number} type
   * @param {number} a
   */
  function onEmitEvent(type, a) {
    pendingEvents.push({ type, a });
  }

  // Snapshots
  const snapFolder = gui.addFolder('Snapshots');
  snapFolder.add({ fn: () => onSaveSnapshot() }, 'fn').name('Save snapshot');
  snapFolder.add({ fn: () => onLoadSnapshot() }, 'fn').name('Load snapshot');

  const controlsState = {
    showHud: tuning.debug.showHud,
    blockMainThread2s() {
      const start = performance.now();
      while (performance.now() - start < 2000) {
        // Intentional 2000 ms busy-wait to test dt clamping
      }
    },
    resetDemo() {
      onResetDemo();
    },
    copySeedUrl() {
      const url = new URL(window.location.href);
      url.searchParams.set('seed', String(seed));
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url.toString()).catch(() => {});
      }
    },
  };

  gui
    .add(controlsState, 'showHud')
    .name('Show HUD')
    .onChange((/** @type {boolean} */ val) => {
      hudEl.style.display = val ? 'block' : 'none';
    });
  gui.add(controlsState, 'blockMainThread2s').name('Block main thread 2 s');
  gui.add(controlsState, 'resetDemo').name('Reset demo');
  gui.add(controlsState, 'copySeedUrl').name('Copy seed URL');

  /**
   * @param {number} index
   */
  function setSelectedScenarioIndex(index) {
    scenarioState.selectedIndex = index;
    scenarioController.updateDisplay();
  }

  /**
   * @param {import('../camera/cameraRig.js').CameraMode} mode
   */
  function setCameraMode(mode) {
    camState.mode = mode;
    camModeController.updateDisplay();
  }

  /**
   * Update HUD text once per render frame.
   * @param {number} fps
   * @param {import('../core/loop.js').LoopStats} stats
   * @param {boolean} paused
   * @param {import('../sim/state.js').MatchState} state
   * @param {string} snapshotStatus
   * @param {{ mode: string, D: number, lookAhead: number, trackedX: number, trackedZ: number, focusX: number, focusZ: number, camSpeed: number }} camHud
   */
  function update(fps, stats, paused, state, snapshotStatus, camHud) {
    if (hudEl.style.display === 'none') {
      return;
    }
    hudEl.textContent =
      `FPS:                  ${fps.toFixed(1)}\n` +
      `Physics ticks/sec:    ${stats.physicsTicksPerSec.toFixed(1)}\n` +
      `Logic ticks/sec:      ${stats.logicTicksPerSec.toFixed(1)}\n` +
      `physicsTicksTotal:    ${stats.physicsTicksTotal}\n` +
      `logicTicksTotal:      ${stats.logicTicksTotal}\n` +
      `Last frame substeps:  ${stats.lastFrameSubsteps}\n` +
      `Dropped-substep frms: ${stats.droppedSubstepFrames}\n` +
      `Seed:                 ${seed}\n` +
      `Paused:               ${paused}\n` +
      `Phase:                ${state.phase}\n` +
      `Scenario:             ${state.scenario.id || '(none)'}\n` +
      `Events dropped:       ${state.events.dropped}\n` +
      `Snapshot:             ${snapshotStatus}\n` +
      `Cam: ${camHud.mode} D=${camHud.D.toFixed(1)} LA=${camHud.lookAhead.toFixed(1)} spd=${camHud.camSpeed.toFixed(1)}\n` +
      `Tracked: (${camHud.trackedX.toFixed(1)}, ${camHud.trackedZ.toFixed(1)}) Focus: (${camHud.focusX.toFixed(1)}, ${camHud.focusZ.toFixed(1)})`;
  }

  function destroy() {
    gui.destroy();
    hudEl.remove();
  }

  return {
    update,
    setSelectedScenarioIndex,
    setCameraMode,
    popPendingEvents: () => pendingEvents.splice(0, pendingEvents.length),
    destroy,
  };
}
