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
 * Recursively validate tuning fields.
 * Numbers must be finite and > 0 (except msaaSamples which must be finite >= 0).
 * @param {unknown} node
 * @param {string} path
 */
function validateFields(node, path) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(`Invalid tuning section "${path}": expected a plain object`);
  }
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (node));
  for (let i = 0; i < entries.length; i++) {
    const [key, val] = entries[i];
    const fullPath = path ? `${path}.${key}` : key;
    if (typeof val === 'number') {
      const allowZero = key === 'msaaSamples';
      if (!Number.isFinite(val) || (allowZero ? val < 0 : val <= 0)) {
        throw new Error(
          `Invalid tuning value for "${fullPath}": expected a finite number ${allowZero ? '>= 0' : '> 0'}, got ${val}`
        );
      }
    } else if (typeof val === 'boolean') {
      // Valid boolean flag
    } else if (typeof val === 'string') {
      if (val.trim() === '') {
        throw new Error(`Invalid tuning value for "${fullPath}": expected non-empty string`);
      }
    } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      validateFields(val, fullPath);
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

  validateFields(cloned, '');

  const { physicsHz, logicHz } = cloned.loop;
  if (!Number.isInteger(physicsHz) || !Number.isInteger(logicHz) || physicsHz % logicHz !== 0) {
    throw new Error(
      `Invalid tuning value for "loop.physicsHz" (${physicsHz}) / "loop.logicHz" (${logicHz}): physicsHz must be an integer multiple of logicHz`
    );
  }

  if (!cloned.events || !Number.isInteger(cloned.events.capacity) || cloned.events.capacity < 1) {
    throw new Error(
      `Invalid tuning value for "events.capacity": expected an integer >= 1, got ${cloned.events?.capacity}`
    );
  }

  if (!cloned.ball || typeof cloned.ball.radius !== 'number' || typeof cloned.ball.mass !== 'number') {
    throw new Error('Invalid tuning section "ball": radius and mass are required');
  }

  const cam = cloned.camera;
  if (
    !cam ||
    cam.minDistance > cam.baseDistance ||
    cam.baseDistance > cam.maxDistance
  ) {
    throw new Error(
      `Invalid tuning camera distances: require minDistance (${cam?.minDistance}) <= baseDistance (${cam?.baseDistance}) <= maxDistance (${cam?.maxDistance})`
    );
  }

  return deepFreeze(cloned);
}
