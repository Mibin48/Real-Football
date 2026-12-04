// @ts-check
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, resolveActionClip } from '../src/anim/manifest.js';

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

  it('validates actions section, marker ordering, optional fallback chain, and no-actions validity', () => {
    // No actions section is valid (procedural fallback)
    const mNoAct = JSON.parse(JSON.stringify(manifest));
    delete mNoAct.characters[0].actions;
    expect(validateManifest(mNoAct, rigJson)).toEqual([]);
    expect(resolveActionClip(mNoAct.characters[0], 1, 1).reason).toBe('NO_ACTIONS_SECTION');

    // Invalid marker ordering
    const mBadOrder = JSON.parse(JSON.stringify(manifest));
    mBadOrder.characters[0].actions.shot.contactTime = 0.1;
    expect(validateManifest(mBadOrder, rigJson).some((e) => e.includes('contactTime'))).toBe(true);

    // Fallback chain: passLoft -> passShort, volley -> shot, trapThigh -> trapGround, left -> right
    const mFallback = JSON.parse(JSON.stringify(manifest));
    delete mFallback.characters[0].actions.passLoft;
    delete mFallback.characters[0].actions.volley;
    expect(resolveActionClip(mFallback.characters[0], 2, 1).key).toBe('passShort');
    expect(resolveActionClip(mFallback.characters[0], 4, 1).key).toBe('shot');
    expect(resolveActionClip(mFallback.characters[0], 7, 1).key).toBe('trapGround');
    expect(resolveActionClip(mFallback.characters[0], 1, 0).reason).toBe('FALLBACK_LEFT_TO_RIGHT');
  });
});
