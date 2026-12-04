// @ts-check
import { describe, it, expect } from 'vitest';
import { Document } from '@gltf-transform/core';
import {
  extractRigSpec,
  validateGlbDocument,
  checkBudget,
} from '../tools/validate-assets.mjs';
import { mergeClipsIntoCharacter } from '../tools/merge-clips.mjs';
import { buildPlaceholderDocument, PLACEHOLDER_CLIPS } from '../tools/make-placeholder-rig.mjs';

/**
 * Build a minimal 3-joint skinned glTF Document in memory.
 * @param {{ height?: number, scale?: [number, number, number], extraNonJointAnim?: boolean, omitJoint?: boolean }} [opts]
 */
function buildTestDoc(opts = {}) {
  const height = opts.height ?? 1.8;
  const scale = opts.scale ?? [1, 1, 1];
  const doc = new Document();
  const buffer = doc.createBuffer('buf');

  const hips = doc.createNode('Hips').setTranslation([0, 0.9, 0]).setScale(scale);
  const spine = doc.createNode('Spine').setTranslation([0, 0.4, 0]);
  const head = doc.createNode('Head').setTranslation([0, 0.4, 0]);
  hips.addChild(spine);
  if (!opts.omitJoint) {
    spine.addChild(head);
  }

  const joints = opts.omitJoint ? [hips, spine] : [hips, spine, head];
  const skin = doc.createSkin('PlayerSkin').setSkeleton(hips);
  for (const j of joints) {
    skin.addJoint(j);
  }

  const posArray = new Float32Array([
    -0.2, 0, 0,
    0.2, 0, 0,
    0.0, height, 0,
  ]);
  const posAcc = doc.createAccessor('POSITION').setType('VEC3').setArray(posArray).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', posAcc);
  const mesh = doc.createMesh('BodyMesh').addPrimitive(prim);
  const meshNode = doc.createNode('BodyNode').setMesh(mesh).setSkin(skin);

  const scene = doc.createScene('Scene').addChild(hips).addChild(meshNode);
  doc.getRoot().setDefaultScene(scene);

  // Valid animation targeting Hips
  const inputAcc = doc.createAccessor('time').setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buffer);
  const outputAcc = doc
    .createAccessor('trans')
    .setType('VEC3')
    .setArray(new Float32Array([0, 0.9, 0, 0, 0.95, 0]))
    .setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(inputAcc).setOutput(outputAcc);
  const target = opts.extraNonJointAnim ? meshNode : hips;
  const channel = doc
    .createAnimationChannel()
    .setTargetNode(target)
    .setTargetPath('translation')
    .setSampler(sampler);
  doc.createAnimation('Idle').addSampler(sampler).addChannel(channel);

  return doc;
}

describe('asset validator', () => {
  const refDoc = buildTestDoc();
  const rigSpec = extractRigSpec(refDoc);

  it('passes a valid 3-joint skinned document', () => {
    const res = validateGlbDocument(buildTestDoc(), rigSpec);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it('fails when a joint is missing', () => {
    const res = validateGlbDocument(buildTestDoc({ omitJoint: true }), rigSpec);
    expect(res.errors.some((e) => e.includes('Missing joint'))).toBe(true);
  });

  it('fails when mesh/root is 100x scale', () => {
    const res = validateGlbDocument(
      buildTestDoc({ height: 180, scale: [100, 100, 100] }),
      rigSpec
    );
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('fails when an animation channel targets a non-joint node', () => {
    const res = validateGlbDocument(buildTestDoc({ extraNonJointAnim: true }), rigSpec);
    expect(res.errors.some((e) => e.includes('non-joint'))).toBe(true);
  });

  it('fails when total byte size exceeds budget', () => {
    const err = checkBudget(2000 * 1024, 1500);
    expect(err).toContain('exceeds budget');
    expect(checkBudget(1000 * 1024, 1500)).toBeNull();
  });

  it('merges clips in-memory, strips non-joint tracks, and fails on mismatched joints', () => {
    const charDoc = buildTestDoc();
    const clipDoc = buildTestDoc();
    clipDoc.getRoot().listAnimations()[0].setName('Orig');
    // Add a non-joint animation track targeting BodyNode
    const bodyNode = clipDoc.getRoot().listNodes().find((n) => n.getName() === 'BodyNode');
    const buf = clipDoc.getRoot().listBuffers()[0];
    const inAcc = clipDoc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buf);
    const outAcc = clipDoc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0])).setBuffer(buf);
    const smp = clipDoc.createAnimationSampler().setInput(inAcc).setOutput(outAcc);
    const ch = clipDoc.createAnimationChannel().setTargetNode(bodyNode ?? null).setTargetPath('translation').setSampler(smp);
    clipDoc.getRoot().listAnimations()[0].addSampler(smp).addChannel(ch);

    const { warnings } = mergeClipsIntoCharacter(charDoc, [{ clipName: 'Walk', doc: clipDoc }]);
    expect(warnings).toEqual([]);
    const mergedWalk = charDoc.getRoot().listAnimations().find((a) => a.getName() === 'Walk');
    expect(mergedWalk).toBeTruthy();
    expect(mergedWalk?.listChannels().every((c) => c.getTargetNode()?.getName() !== 'BodyNode')).toBe(true);

    const badClip = buildTestDoc({ omitJoint: true });
    // Rename Spine to UnknownJoint and target it with an animation channel
    const badJoint = badClip.getRoot().listNodes().find((n) => n.getName() === 'Spine');
    badJoint?.setName('UnknownJoint');
    badClip.getRoot().listAnimations()[0].listChannels()[0].setTargetNode(badJoint ?? null);
    expect(() => mergeClipsIntoCharacter(charDoc, [{ clipName: 'Bad', doc: badClip }])).toThrow(
      /UnknownJoint/
    );
  });

  it('placeholder rig passes validator rules and contains all expected clips', () => {
    const doc = buildPlaceholderDocument();
    const spec = extractRigSpec(doc);
    const res = validateGlbDocument(doc, spec);
    expect(res.errors).toEqual([]);
    for (const c of Object.values(PLACEHOLDER_CLIPS)) {
      expect(spec.clips).toContain(c.name);
    }
  });

  it('rejects action clip with > 0.25 m Hips XZ drift and warns on < 0.2 s action clip', () => {
    const doc = buildTestDoc();
    const spec = extractRigSpec(doc);
    const anim = doc.getRoot().listAnimations()[0];
    anim.setName('badDrift');
    const outAcc = anim.listChannels()[0].getSampler()?.getOutput();
    outAcc?.setArray(new Float32Array([0, 0.9, 0, 0.5, 0.9, 0]));
    const resDrift = validateGlbDocument(doc, spec, { actionClips: new Set(['badDrift']) });
    expect(resDrift.errors.some((e) => e.includes('drift'))).toBe(true);

    const docShort = buildTestDoc();
    const specShort = extractRigSpec(docShort);
    const animShort = docShort.getRoot().listAnimations()[0];
    animShort.setName('tooShort');
    animShort.listChannels()[0].getSampler()?.getInput()?.setArray(new Float32Array([0, 0.1]));
    const resShort = validateGlbDocument(docShort, specShort, { actionClips: new Set(['tooShort']) });
    expect(resShort.warnings.some((w) => w.includes('duration'))).toBe(true);
  });
});
