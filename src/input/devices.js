// @ts-check
import { createInputMapper, screenToWorld } from './inputMapping.js';

const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
]);

/**
 * DOM keyboard + Gamepad API device sampler.
 * Produces normalized + world-space snapshots via pure inputMapping.js.
 * @param {{ keyboardWalkScale: number, gamepadDeadzone: number, holdThresholdSeconds: number, knockOnDoubleTapSeconds?: number }} inputCfg
 */
export function createDeviceInput(inputCfg) {
  const keysDown = new Set();
  const mapper = createInputMapper(inputCfg);
  const worldDir = { x: 0, z: 0 };

  /**
   * @param {KeyboardEvent} e
   */
  function onKeyDown(e) {
    if (e.repeat) return;
    const target = /** @type {HTMLElement | null} */ (e.target);
    const tag = target ? target.tagName : '';
    const inForm = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    if (!inForm && PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }
    if (!inForm) {
      keysDown.add(e.code);
    }
  }

  /**
   * @param {KeyboardEvent} e
   */
  function onKeyUp(e) {
    keysDown.delete(e.code);
  }

  function clearAll() {
    keysDown.clear();
    mapper.reset();
  }

  function onVisibilityChange() {
    if (document.hidden) {
      clearAll();
    }
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearAll);
  document.addEventListener('visibilitychange', onVisibilityChange);

  const outSnapshot = {
    moveX: 0,
    moveY: 0,
    worldX: 0,
    worldZ: 0,
    sprint: 0,
    jockey: 0,
    held: 0,
    pressed: 0,
    released: 0,
  };

  /**
   * Sample keyboard + gamepad 0 and map screen movement to world XZ using `viewYaw`.
   * @param {number} dtSeconds
   * @param {number} viewYaw
   */
  function sample(dtSeconds, viewYaw) {
    let gp = null;
    if (typeof navigator !== 'undefined' && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      if (pads && pads[0]) {
        gp = pads[0];
      }
    }
    const snap = mapper.update(keysDown, gp, dtSeconds);
    screenToWorld(snap.moveX, snap.moveY, viewYaw, worldDir);

    outSnapshot.moveX = snap.moveX;
    outSnapshot.moveY = snap.moveY;
    outSnapshot.worldX = worldDir.x;
    outSnapshot.worldZ = worldDir.z;
    outSnapshot.sprint = snap.sprint;
    outSnapshot.jockey = snap.jockey;
    outSnapshot.held = snap.held;
    outSnapshot.pressed = snap.pressed;
    outSnapshot.released = snap.released;
    return outSnapshot;
  }

  /**
   * Consume accumulated pressed edge bits.
   * @returns {number}
   */
  function consume() {
    const p = mapper.consume();
    outSnapshot.pressed = 0;
    return p;
  }

  /**
   * Consume accumulated released edge bits.
   * @returns {number}
   */
  function consumeReleased() {
    const r = mapper.consumeReleased();
    outSnapshot.released = 0;
    return r;
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', clearAll);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    sample,
    consume,
    consumeReleased,
    clearAll,
    dispose,
  };
}
