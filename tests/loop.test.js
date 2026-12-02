// @ts-check
import { describe, it, expect } from 'vitest';
import { createLoop } from '../src/core/loop.js';

describe('fixed-step loop', () => {
  it('(a) 1.0 s of 60 Hz frames yields 120 physics steps and 30 logic steps', () => {
    let phys = 0;
    let logic = 0;
    const loop = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.05,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {
        phys++;
      },
      onLogicStep: () => {
        logic++;
      },
      onRender: () => {},
    });

    for (let i = 0; i < 60; i++) {
      loop.frame(1 / 60);
    }

    expect(phys).toBe(120);
    expect(logic).toBe(30);
    expect(loop.stats.physicsTicksTotal).toBe(120);
    expect(loop.stats.logicTicksTotal).toBe(30);
  });

  it('(b) single rawDt of 15 s runs at most maxSubstepsPerFrame and increments droppedSubstepFrames', () => {
    let phys = 0;
    const loop = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.05,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {
        phys++;
      },
      onLogicStep: () => {},
      onRender: () => {},
    });

    // maxFrameDt = 0.05 -> 6 steps at 120Hz. Let's use maxFrameDt = 0.1 to ensure cap of 6 is hit with remainder
    const cappedLoop = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.1,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {
        phys++;
      },
      onLogicStep: () => {},
      onRender: () => {},
    });

    cappedLoop.frame(15);
    expect(phys).toBe(6);
    expect(cappedLoop.stats.lastFrameSubsteps).toBe(6);
    expect(cappedLoop.stats.droppedSubstepFrames).toBe(1);

    // Also verify default loop with 15 s never exceeds maxSubstepsPerFrame
    let phys2 = 0;
    const loop2 = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.05,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {
        phys2++;
      },
      onLogicStep: () => {},
      onRender: () => {},
    });
    loop2.frame(15);
    expect(phys2).toBeLessThanOrEqual(6);
  });

  it('(c) pause then 10 s of frames adds zero steps, resume gives no burst', () => {
    let phys = 0;
    const loop = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.05,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {
        phys++;
      },
      onLogicStep: () => {},
      onRender: () => {},
    });

    // Run 1 frame to build partial accumulator
    loop.frame(0.01);
    const beforePause = phys;
    loop.pause();

    for (let i = 0; i < 600; i++) {
      loop.frame(1 / 60);
    }
    expect(phys).toBe(beforePause);

    loop.resume();
    loop.frame(1 / 60);
    // 1/60s at 120Hz = 2 physics steps, no catch-up burst
    expect(phys - beforePause).toBe(2);
  });

  it('(d) alpha is always in [0, 1)', () => {
    /** @type {number[]} */
    const alphas = [];
    const loop = createLoop({
      physicsHz: 120,
      logicHz: 30,
      maxFrameDt: 0.05,
      maxSubstepsPerFrame: 6,
      onPhysicsStep: () => {},
      onLogicStep: () => {},
      onRender: (alpha) => {
        alphas.push(alpha);
      },
    });

    const dts = [0.003, 0.0166, 0.007, 0.033, 0.001, 0.022, 0.0083333333333];
    for (let i = 0; i < 100; i++) {
      loop.frame(dts[i % dts.length]);
    }

    for (const a of alphas) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(1);
    }
  });

  it('(e) physics tick count matches within 1 tick across 30, 60, and 144 fps for equal simulated duration', () => {
    const runAtFps = (/** @type {number} */ fps, /** @type {number} */ seconds) => {
      let phys = 0;
      const loop = createLoop({
        physicsHz: 120,
        logicHz: 30,
        maxFrameDt: 0.05,
        maxSubstepsPerFrame: 6,
        onPhysicsStep: () => {
          phys++;
        },
        onLogicStep: () => {},
        onRender: () => {},
      });
      const frames = Math.round(fps * seconds);
      const dt = seconds / frames;
      for (let i = 0; i < frames; i++) {
        loop.frame(dt);
      }
      return phys;
    };

    const t30 = runAtFps(30, 2.0);
    const t60 = runAtFps(60, 2.0);
    const t144 = runAtFps(144, 2.0);

    expect(Math.abs(t30 - t60)).toBeLessThanOrEqual(1);
    expect(Math.abs(t60 - t144)).toBeLessThanOrEqual(1);
    expect(Math.abs(t30 - t144)).toBeLessThanOrEqual(1);
  });
});
