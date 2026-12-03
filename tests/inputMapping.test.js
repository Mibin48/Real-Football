// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import {
  PASS,
  THROUGH,
  SHOOT,
  TACKLE,
  screenToWorld,
  mapKeyboard,
  mapGamepad,
  createInputMapper,
} from '../src/input/inputMapping.js';

const tuning = loadTuning();
const inputCfg = tuning.input;

describe('inputMapping', () => {
  it('normalizes keyboard diagonal movement to magnitude 1 and scales by keyboardWalkScale when Z held', () => {
    const keys = new Set(['KeyW', 'KeyD']);
    const snap = mapKeyboard(keys, inputCfg);
    expect(Math.hypot(snap.moveX, snap.moveY)).toBeCloseTo(1.0, 6);
    expect(snap.moveX).toBeGreaterThan(0);
    expect(snap.moveY).toBeGreaterThan(0);

    keys.add('KeyZ');
    const walkSnap = mapKeyboard(keys, inputCfg);
    expect(Math.hypot(walkSnap.moveX, walkSnap.moveY)).toBeCloseTo(inputCfg.keyboardWalkScale, 6);
  });

  it('applies gamepad radial deadzone and rescales [0.15, 1.0] -> [0, 1]', () => {
    // At deadzone edge 0.15 -> 0
    const sDead = mapGamepad([0.15, 0], null, inputCfg);
    expect(Math.hypot(sDead.moveX, sDead.moveY)).toBe(0);

    // At full 1.0 -> 1.0
    const sFull = mapGamepad([1.0, 0], null, inputCfg);
    expect(sFull.moveX).toBeCloseTo(1.0, 6);

    // At 0.575 -> (0.575 - 0.15) / 0.85 = 0.5 within 1e-6
    const sMid = mapGamepad([0.575, 0], null, inputCfg);
    expect(sMid.moveX).toBeCloseTo(0.5, 6);
    expect(Math.abs(sMid.moveX - 0.5)).toBeLessThan(1e-6);
  });

  it('maps screenToWorld for yaw 0 and PI/2', () => {
    const out = { x: 0, z: 0 };
    screenToWorld(1, 0, 0, out);
    expect(out.x).toBeCloseTo(1, 6);
    expect(out.z).toBeCloseTo(0, 6);

    screenToWorld(0, 1, 0, out);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.z).toBeCloseTo(1, 6);

    screenToWorld(0, 1, Math.PI / 2, out);
    expect(out.x).toBeCloseTo(1, 6);
    expect(out.z).toBeCloseTo(0, 6);

    screenToWorld(1, 0, Math.PI / 2, out);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.z).toBeCloseTo(-1, 6);
  });

  it('latches button tap between samples and delivers held button edge once', () => {
    const mapper = createInputMapper(inputCfg);
    const keys = new Set(['KeyJ']);

    mapper.update(keys, null, 0.008);
    keys.delete('KeyJ');
    mapper.update(keys, null, 0.008);
    expect(mapper.consume() & PASS).toBe(PASS);
    expect(mapper.consume()).toBe(0);

    // Held button delivers pressed bit once
    keys.add('KeyL');
    mapper.update(keys, null, 0.016);
    expect(mapper.consume() & SHOOT).toBe(SHOOT);
    mapper.update(keys, null, 0.016);
    expect(mapper.consume() & SHOOT).toBe(0);
  });

  it('distinguishes tackle tap (< 0.2s emits TACKLE on release) vs hold (>= 0.2s sets jockey, no tap)', () => {
    const mapper = createInputMapper(inputCfg);
    const keys = new Set(['KeyU']);

    // Tap (< 0.2 s)
    mapper.update(keys, null, 0.05);
    expect(mapper.getSnapshot().jockey).toBe(0);
    expect(mapper.getSnapshot().pressed & TACKLE).toBe(0);
    keys.delete('KeyU');
    mapper.update(keys, null, 0.05);
    expect(mapper.consume() & TACKLE).toBe(TACKLE);

    // Hold (>= 0.2 s)
    keys.add('KeyU');
    mapper.update(keys, null, 0.12);
    expect(mapper.getSnapshot().jockey).toBe(0);
    mapper.update(keys, null, 0.10);
    expect(mapper.getSnapshot().jockey).toBe(1);
    keys.delete('KeyU');
    mapper.update(keys, null, 0.05);
    expect(mapper.consume() & TACKLE).toBe(0);
    expect(mapper.getSnapshot().jockey).toBe(0);
  });

  it('reset (blur) clears held and pending state', () => {
    const mapper = createInputMapper(inputCfg);
    mapper.update(new Set(['KeyK', 'KeyW']), null, 0.016);
    expect(mapper.getSnapshot().held & THROUGH).toBe(THROUGH);
    mapper.reset();
    expect(mapper.getSnapshot().held).toBe(0);
    expect(mapper.getSnapshot().pressed).toBe(0);
    expect(mapper.getSnapshot().moveY).toBe(0);
  });
});
