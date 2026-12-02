// @ts-check
import defaultTuning from './tuning.json' with { type: 'json' };

/**
 * @typedef {typeof defaultTuning} TuningConfig
 */

/**
 * Deep-freeze an object in place.
 * @template T
 * @param {T} obj
 * @returns {Readonly<T>}
 */
function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const val = /** @type {Record<string, unknown>} */ (obj)[keys[i]];
    if (val !== null && typeof val === 'object') {
      deepFreeze(val);
    }
  }
  return Object.freeze(obj);
}

/**
 * Recursively validate that all numbers are finite and > 0.
 * @param {unknown} node
 * @param {string} path
 */
function validateNumbers(node, path) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(`Invalid tuning section "${path}": expected a plain object`);
  }
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (node));
  for (let i = 0; i < entries.length; i++) {
    const [key, val] = entries[i];
    const fullPath = path ? `${path}.${key}` : key;
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(
          `Invalid tuning value for "${fullPath}": expected a finite number > 0, got ${val}`
        );
      }
    } else if (typeof val === 'boolean') {
      // Valid boolean flag (e.g., debug.showHud)
    } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      validateNumbers(val, fullPath);
    } else {
      throw new Error(
        `Invalid tuning value for "${fullPath}": unexpected type ${typeof val}`
      );
    }
  }
}

/**
 * Clone, validate, and deep-freeze tuning configuration.
 * @param {TuningConfig} [raw]
 * @returns {Readonly<TuningConfig>}
 */
export function loadTuning(raw = defaultTuning) {
  /** @type {TuningConfig} */
  const cloned = JSON.parse(JSON.stringify(raw));

  validateNumbers(cloned, '');

  const { physicsHz, logicHz } = cloned.loop;
  if (!Number.isInteger(physicsHz) || !Number.isInteger(logicHz) || physicsHz % logicHz !== 0) {
    throw new Error(
      `Invalid tuning value for "loop.physicsHz" (${physicsHz}) / "loop.logicHz" (${logicHz}): physicsHz must be an integer multiple of logicHz`
    );
  }

  return deepFreeze(cloned);
}
