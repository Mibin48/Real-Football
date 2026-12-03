// @ts-check
import { drainEvents, EVENT_NAMES } from '../sim/events.js';

const MAX_LOG_LINES = 8;

/**
 * Create a top-right monospace overlay that drains sim events once per render frame
 * and optionally fans each slot out to a secondary consumer (e.g., ballLabView).
 */
export function createEventLog() {
  const el = document.createElement('div');
  el.id = 'event-log';
  el.style.position = 'fixed';
  el.style.top = '10px';
  el.style.right = '280px';
  el.style.padding = '8px 12px';
  el.style.background = 'rgba(0, 0, 0, 0.65)';
  el.style.color = '#d2e0f0';
  el.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  el.style.fontSize = '11px';
  el.style.lineHeight = '1.45';
  el.style.borderRadius = '6px';
  el.style.pointerEvents = 'none';
  el.style.whiteSpace = 'pre';
  el.style.minWidth = '240px';
  el.style.zIndex = '500';
  el.textContent = 'Events (last 8):\n—';
  document.body.appendChild(el);

  /** @type {string[]} */
  const lines = [];
  let dirty = false;
  /** @type {((slot: import('../sim/events.js').SimEventSlot) => void) | null} */
  let fanoutHandler = null;
  let showFootsteps = true;

  /**
   * @param {import('../sim/events.js').SimEventSlot} slot
   */
  function onEvent(slot) {
    if (fanoutHandler) {
      fanoutHandler(slot);
    }
    if (!showFootsteps && slot.type === 10) {
      return;
    }
    const name = EVENT_NAMES[slot.type] ?? `UNKNOWN(${slot.type})`;
    const line = `[tick ${slot.tick}] ${name} a=${slot.a.toFixed(2)}`;
    if (lines.length >= MAX_LOG_LINES) {
      lines.shift();
    }
    lines.push(line);
    dirty = true;
  }

  /**
   * Drain active events from `state` once and refresh overlay if any arrived.
   * @param {import('../sim/state.js').MatchState} state
   * @param {(slot: import('../sim/events.js').SimEventSlot) => void} [fanout]
   */
  function update(state, fanout) {
    fanoutHandler = fanout ?? null;
    dirty = false;
    drainEvents(state, onEvent);
    fanoutHandler = null;
    if (dirty) {
      el.textContent = `Events (last ${MAX_LOG_LINES}):\n${lines.join('\n')}`;
    }
  }

  function clear() {
    lines.length = 0;
    el.textContent = `Events (last ${MAX_LOG_LINES}):\n—`;
  }

  function destroy() {
    el.remove();
  }

  return {
    update,
    clear,
    setShowFootsteps(/** @type {boolean} */ v) {
      showFootsteps = v;
    },
    destroy,
  };
}
