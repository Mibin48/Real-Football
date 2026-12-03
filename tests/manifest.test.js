// @ts-check
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../src/anim/manifest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('manifest validation', () => {
  const rigJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'src/config/rig.json'), 'utf8'));
  const manifest = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'public/assets/characters/manifest.json'), 'utf8')
  );

  it('validates Shannon manifest against rig.json', () => {
    expect(validateManifest(manifest, rigJson)).toEqual([]);
  });

  it('reports specific errors for missing clip, bad contact phase, unknown clip name, and unknown bone', () => {
    const m1 = JSON.parse(JSON.stringify(manifest));
    delete m1.characters[0].clips.sprint;
    expect(validateManifest(m1, rigJson).some((e) => e.includes('sprint'))).toBe(true);

    const m2 = JSON.parse(JSON.stringify(manifest));
    m2.characters[0].clips.walk.leftContactPhase = 1.2;
    expect(validateManifest(m2, rigJson).some((e) => e.includes('leftContactPhase'))).toBe(true);

    const m3 = JSON.parse(JSON.stringify(manifest));
    m3.characters[0].clips.jog.name = 'NonExistentClip';
    const rigWithClips = { ...rigJson, clips: ['Idle', 'Walk', 'Jog', 'Sprint'] };
    expect(validateManifest(m3, rigWithClips).some((e) => e.includes('NonExistentClip'))).toBe(true);

    const m4 = JSON.parse(JSON.stringify(manifest));
    m4.characters[0].bones.leftFoot = 'FakeBone';
    expect(validateManifest(m4, rigJson).some((e) => e.includes('FakeBone'))).toBe(true);
  });
});
