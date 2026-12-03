// @ts-check
import { describe, it, expect } from 'vitest';
import { createInputMapper, PASS, LOB } from '../src/input/inputMapping.js';

describe('inputBuffer & released edges', () => {
  it('delivers both pressed and released edges when tap and release occur between samples at 30/60/144 fps', () => {
    for (const fps of [30, 60, 144]) {
      const mapper = createInputMapper({
        keyboardWalkScale: 0.4,
        gamepadDeadzone: 0.15,
        holdThresholdSeconds: 0.2,
      });
      const dt = 1 / fps;

      mapper.update(new Set(['KeyO']), null, dt);
      expect(mapper.getSnapshot().held & LOB).toBe(LOB);
      mapper.update(new Set(), null, dt);

      const pressed = mapper.consume();
      const released = mapper.consumeReleased();
      expect(pressed & LOB).toBe(LOB);
      expect(released & LOB).toBe(LOB);
      expect(mapper.consume()).toBe(0);
      expect(mapper.consumeReleased()).toBe(0);
    }
  });

  it('gamepad button 10 maps to LOB and KeyJ to PASS', () => {
    const mapper = createInputMapper({
      keyboardWalkScale: 0.4,
      gamepadDeadzone: 0.15,
      holdThresholdSeconds: 0.2,
    });
    const buttons = new Array(12).fill(null).map(() => ({ pressed: false, value: 0 }));
    buttons[10] = { pressed: true, value: 1 };
    mapper.update(new Set(['KeyJ']), { axes: [0, 0], buttons }, 0.016);
    const snap = mapper.getSnapshot();
    expect(snap.held & (PASS | LOB)).toBe(PASS | LOB);
  });
});
