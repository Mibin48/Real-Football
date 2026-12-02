// @ts-check
import GUI from 'lil-gui';

/**
 * @typedef {Object} DebugPanelOptions
 * @property {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @property {{ speed: number, radius: number }} liveDemoCfg
 * @property {number} seed
 * @property {(enabled: boolean) => void} onToggleOrbit
 * @property {() => void} onResetDemo
 * @property {() => boolean} isOrbitEnabled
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
  onToggleOrbit,
  onResetDemo,
  isOrbitEnabled,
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

  const gui = new GUI({ title: 'Phase 0.1 Debug' });

  const infoFolder = gui.addFolder('Tuning (Read-Only)');
  const infoState = {
    loop: `${tuning.loop.physicsHz}Hz phys / ${tuning.loop.logicHz}Hz logic`,
    pitch: `${tuning.pitch.length}m x ${tuning.pitch.width}m`,
    seed: String(seed),
  };
  infoFolder.add(infoState, 'loop').name('Loop').disable();
  infoFolder.add(infoState, 'pitch').name('Pitch').disable();
  infoFolder.add(infoState, 'seed').name('Seed').disable();

  const demoFolder = gui.addFolder('Demo Body');
  demoFolder.add(liveDemoCfg, 'speed', 1, 30, 0.5).name('demo.speed');
  demoFolder.add(liveDemoCfg, 'radius', 2, 32, 0.5).name('demo.radius');

  const controlsState = {
    orbitCamera: isOrbitEnabled(),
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
    .add(controlsState, 'orbitCamera')
    .name('Orbit camera')
    .onChange((/** @type {boolean} */ val) => {
      onToggleOrbit(val);
    });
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
   * Update HUD text once per render frame.
   * @param {number} fps
   * @param {import('../core/loop.js').LoopStats} stats
   * @param {boolean} paused
   */
  function update(fps, stats, paused) {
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
      `Paused:               ${paused}`;
  }

  function destroy() {
    gui.destroy();
    hudEl.remove();
  }

  return {
    update,
    destroy,
  };
}
