// @ts-check

/** @type {Record<string, { new (data: number[]): ArrayBufferView }>} */
const TYPED_ARRAY_CONSTRUCTORS = {
  Float64Array,
  Float32Array,
  Int32Array,
  Uint16Array,
  Uint8Array,
  Int16Array,
  Int8Array,
};

/**
 * Convert match state into a JSON-safe plain object preserving typed-array types.
 * @param {unknown} value
 * @returns {unknown}
 */
export function serializeState(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (
    value instanceof Float64Array ||
    value instanceof Float32Array ||
    value instanceof Int32Array ||
    value instanceof Uint16Array ||
    value instanceof Uint8Array ||
    value instanceof Int16Array ||
    value instanceof Int8Array
  ) {
    return {
      __t: value.constructor.name,
      data: Array.from(value),
    };
  }

  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = serializeState(value[i]);
    }
    return out;
  }

  /** @type {Record<string, unknown>} */
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = serializeState(/** @type {Record<string, unknown>} */ (value)[k]);
  }
  return out;
}

/**
 * Reconstruct match state from a serialized plain object, restoring typed arrays.
 * @param {unknown} value
 * @returns {any}
 */
export function deserializeState(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = deserializeState(value[i]);
    }
    return out;
  }

  const record = /** @type {Record<string, unknown>} */ (value);
  if (
    typeof record.__t === 'string' &&
    Array.isArray(record.data) &&
    Object.keys(record).length === 2
  ) {
    const Ctor = TYPED_ARRAY_CONSTRUCTORS[record.__t];
    if (!Ctor) {
      throw new Error(`Unknown typed array constructor: ${record.__t}`);
    }
    return new Ctor(/** @type {number[]} */ (record.data));
  }

  /** @type {Record<string, unknown>} */
  const out = {};
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = deserializeState(record[k]);
  }
  return out;
}

/**
 * Deeply compare two match states, including typed-array constructor types and elements.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function stateEquals(a, b) {
  if (a === b || (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b))) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }

  const aTyped = ArrayBuffer.isView(a);
  const bTyped = ArrayBuffer.isView(b);
  if (aTyped || bTyped) {
    if (!aTyped || !bTyped || a.constructor !== b.constructor) {
      return false;
    }
    const ta = /** @type {Float64Array | Float32Array | Uint8Array | Int8Array} */ (a);
    const tb = /** @type {Float64Array | Float32Array | Uint8Array | Int8Array} */ (b);
    if (ta.length !== tb.length) {
      return false;
    }
    for (let i = 0; i < ta.length; i++) {
      if (ta[i] !== tb[i] && !(Number.isNaN(ta[i]) && Number.isNaN(tb[i]))) {
        return false;
      }
    }
    return true;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!stateEquals(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) {
      return false;
    }
    if (
      !stateEquals(
        /** @type {Record<string, unknown>} */ (a)[k],
        /** @type {Record<string, unknown>} */ (b)[k]
      )
    ) {
      return false;
    }
  }
  return true;
}
