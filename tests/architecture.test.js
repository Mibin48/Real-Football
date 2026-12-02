// @ts-check
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { createMatchState } from '../src/sim/state.js';
import { physicsStep } from '../src/sim/step.js';
import { stateEquals } from '../src/sim/serialize.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Recursively collect all .js files under a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function collectJsFiles(dir) {
  /** @type {string[]} */
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Strip single-line and multi-line comments from JS source.
 * @param {string} src
 * @returns {string}
 */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
}

describe('architecture & determinism', () => {
  it('src/sim and src/camera/cameraMath.js have no forbidden APIs or render/ui/tools/DOM imports', () => {
    const simDir = path.join(rootDir, 'src', 'sim');
    const files = [
      ...collectJsFiles(simDir),
      path.join(rootDir, 'src', 'camera', 'cameraMath.js'),
    ];
    const forbidden = [
      'Math.random',
      'Date.now',
      'performance.now',
      '@babylonjs',
      'document.',
      'window.',
    ];
    const forbiddenImport = /from\s+['"][^'"]*\/(render|ui|tools)\b/;

    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const token of forbidden) {
        expect(text, `${path.relative(rootDir, file)} must not contain ${token}`).not.toContain(
          token
        );
      }
      expect(
        forbiddenImport.test(text),
        `${path.relative(rootDir, file)} must not import from render, ui, or tools`
      ).toBe(false);
    }
  });

  it('physicsStep and logicStep contain no per-tick allocations', () => {
    const stepPath = path.join(rootDir, 'src', 'sim', 'step.js');
    const stripped = stripComments(fs.readFileSync(stepPath, 'utf8'));
    const forbiddenAlloc = ['new Array', 'new Float', 'new Uint', 'new Int', '[]'];
    for (const token of forbiddenAlloc) {
      expect(stripped, `src/sim/step.js must not contain ${token}`).not.toContain(token);
    }
  });

  it('no src file outside src/config contains hardcoded pitch literals', () => {
    const srcDir = path.join(rootDir, 'src');
    const configDir = path.join(srcDir, 'config');
    const files = collectJsFiles(srcDir).filter((f) => !f.startsWith(configDir));
    const literalPattern = /(?<![\d.])(52\.5|34|16\.5|7\.32|2\.44|9\.15)(?![\d])/;

    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(
        literalPattern.test(text),
        `${path.relative(rootDir, file)} contains hardcoded pitch literal`
      ).toBe(false);
    }
  });

  it('loadTuning validates numbers, integer Hz ratio, events capacity, and deep-freezes result', () => {
    const valid = loadTuning();
    expect(Object.isFrozen(valid)).toBe(true);
    expect(Object.isFrozen(valid.pitch)).toBe(true);
    expect(Object.isFrozen(valid.loop)).toBe(true);
    expect(Object.isFrozen(valid.events)).toBe(true);
    expect(Object.isFrozen(valid.ball)).toBe(true);

    const badNumber = JSON.parse(JSON.stringify(valid));
    badNumber.pitch.length = 0;
    expect(() => loadTuning(badNumber)).toThrow(/pitch\.length/);

    const badRatio = JSON.parse(JSON.stringify(valid));
    badRatio.loop.physicsHz = 100;
    badRatio.loop.logicHz = 30;
    expect(() => loadTuning(badRatio)).toThrow(/physicsHz/);

    const badCap = JSON.parse(JSON.stringify(valid));
    badCap.events.capacity = 1.5;
    expect(() => loadTuning(badCap)).toThrow(/events\.capacity/);
  });

  it('10,000 physicsStep calls with same seed are deterministic and equal', () => {
    const tuning = loadTuning();
    const pitch = createPitchGeometry(tuning.pitch);
    const dt = 1 / tuning.loop.physicsHz;

    const s1 = createMatchState(12345, tuning, pitch);
    const s2 = createMatchState(12345, tuning, pitch);

    for (let i = 0; i < 10_000; i++) {
      physicsStep(s1, dt, tuning);
      physicsStep(s2, dt, tuning);
    }

    expect(stateEquals(s1, s2)).toBe(true);
  });
});
