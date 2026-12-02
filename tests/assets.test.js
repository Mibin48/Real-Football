// @ts-check
import { describe, it, expect } from 'vitest';
import { Document } from '@gltf-transform/core';
import {
  extractRigSpec,
  validateGlbDocument,
  checkBudget,
} from '../tools/validate-assets.mjs';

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
});
