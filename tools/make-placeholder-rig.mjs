// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';

export const PLACEHOLDER_ANKLE_HEIGHT = 0.08;

/**
 * @typedef {Object} PlaceholderClipSpec
 * @property {string} name
 * @property {number} cycleSeconds
 * @property {number} nominalSpeed
 * @property {number} leftContactPhase
 * @property {'forward' | 'backward' | 'left' | 'right' | 'idle'} direction
 * @property {number} liftHeight
 */

/** @type {Record<string, PlaceholderClipSpec>} */
export const PLACEHOLDER_CLIPS = {
  idle: { name: 'Idle', cycleSeconds: 3.0, nominalSpeed: 0, leftContactPhase: 0, direction: 'idle', liftHeight: 0 },
  walk: { name: 'Walk', cycleSeconds: 2.0 / 1.8, nominalSpeed: 1.8, leftContactPhase: 0, direction: 'forward', liftHeight: 0.12 },
  jog: { name: 'Jog', cycleSeconds: 3.7 / 5.2, nominalSpeed: 5.2, leftContactPhase: 0, direction: 'forward', liftHeight: 0.22 },
  sprint: { name: 'Sprint', cycleSeconds: 4.4 / 8.4, nominalSpeed: 8.4, leftContactPhase: 0, direction: 'forward', liftHeight: 0.32 },
  walkBack: { name: 'WalkBack', cycleSeconds: 1.6 / 2.0, nominalSpeed: 2.0, leftContactPhase: 0, direction: 'backward', liftHeight: 0.12 },
  strafeL: { name: 'StrafeL', cycleSeconds: 1.5 / 2.6, nominalSpeed: 2.6, leftContactPhase: 0, direction: 'left', liftHeight: 0.14 },
  strafeR: { name: 'StrafeR', cycleSeconds: 1.5 / 2.6, nominalSpeed: 2.6, leftContactPhase: 0, direction: 'right', liftHeight: 0.14 },
};

/**
 * Pure analytic foot position in character local frame (+Z forward, +Y up)
 * for a given placeholder clip spec, cycle phase in [0, 1), and foot ('left' | 'right').
 * @param {PlaceholderClipSpec} clipSpec
 * @param {number} phase
 * @param {'left' | 'right'} foot
 * @returns {{ x: number, y: number, z: number }}
 */
export function placeholderFootLocal(clipSpec, phase, foot) {
  const baseX = foot === 'left' ? 0.12 : -0.12;
  const baseY = PLACEHOLDER_ANKLE_HEIGHT;

  if (clipSpec.direction === 'idle' || clipSpec.nominalSpeed === 0) {
    return { x: baseX, y: baseY, z: 0 };
  }

  const p = ((phase % 1) + 1) % 1;
  const footPhase = foot === 'left' ? p : (p + 0.5) % 1;
  const strideLen = clipSpec.nominalSpeed * clipSpec.cycleSeconds;
  const halfStride = strideLen * 0.5;

  // Planted during [0, 0.5), swing during [0.5, 1.0)
  let travel = 0;
  let lift = 0;
  if (footPhase < 0.5) {
    const stanceT = footPhase / 0.5; // 0 -> 1
    travel = halfStride * (0.5 - stanceT); // +halfStride/2 -> -halfStride/2 (velocity = -nominalSpeed)
    lift = 0;
  } else {
    const swingT = (footPhase - 0.5) / 0.5; // 0 -> 1
    travel = halfStride * (-0.5 + swingT);
    lift = 0.05 + clipSpec.liftHeight * Math.sin(Math.PI * swingT);
  }

  if (clipSpec.direction === 'forward') {
    return { x: baseX, y: baseY + lift, z: travel };
  }
  if (clipSpec.direction === 'backward') {
    return { x: baseX, y: baseY + lift, z: -travel };
  }
  if (clipSpec.direction === 'left') {
    return { x: baseX - travel, y: baseY + lift, z: 0 };
  }
  return { x: baseX + travel, y: baseY + lift, z: 0 };
}

/**
 * Build a deterministic 16-joint humanoid gltf-transform Document in memory.
 * @returns {import('@gltf-transform/core').Document}
 */
export function buildPlaceholderDocument() {
  const doc = new Document();
  const buffer = doc.createBuffer('placeholderBuf');

  const rootNode = doc.createNode('Root').setTranslation([0, 0, 0]);
  const hips = doc.createNode('Hips').setTranslation([0, 0.9, 0]);
  const spine = doc.createNode('Spine').setTranslation([0, 0.22, 0]);
  const chest = doc.createNode('Chest').setTranslation([0, 0.24, 0]);
  const neck = doc.createNode('Neck').setTranslation([0, 0.22, 0]);
  const head = doc.createNode('Head').setTranslation([0, 0.22, 0]);

  const lUpLeg = doc.createNode('LeftUpperLeg').setTranslation([0.12, 0, 0]);
  const lLowLeg = doc.createNode('LeftLowerLeg').setTranslation([0, -0.41, 0]);
  const lFoot = doc.createNode('LeftFoot').setTranslation([0, -0.41, 0]);

  const rUpLeg = doc.createNode('RightUpperLeg').setTranslation([-0.12, 0, 0]);
  const rLowLeg = doc.createNode('RightLowerLeg').setTranslation([0, -0.41, 0]);
  const rFoot = doc.createNode('RightFoot').setTranslation([0, -0.41, 0]);

  const lUpArm = doc.createNode('LeftUpperArm').setTranslation([0.22, 0.14, 0]);
  const lLowArm = doc.createNode('LeftLowerArm').setTranslation([0, -0.28, 0]);

  const rUpArm = doc.createNode('RightUpperArm').setTranslation([-0.22, 0.14, 0]);
  const rLowArm = doc.createNode('RightLowerArm').setTranslation([0, -0.28, 0]);

  rootNode.addChild(hips);
  hips.addChild(spine).addChild(lUpLeg).addChild(rUpLeg);
  spine.addChild(chest);
  chest.addChild(neck).addChild(lUpArm).addChild(rUpArm);
  neck.addChild(head);
  lUpLeg.addChild(lLowLeg);
  lLowLeg.addChild(lFoot);
  rUpLeg.addChild(rLowLeg);
  rLowLeg.addChild(rFoot);
  lUpArm.addChild(lLowArm);
  rUpArm.addChild(rLowArm);

  const joints = [
    rootNode, hips, spine, chest, neck, head,
    lUpLeg, lLowLeg, lFoot,
    rUpLeg, rLowLeg, rFoot,
    lUpArm, lLowArm,
    rUpArm, rLowArm,
  ];

  const skin = doc.createSkin('PlaceholderSkin').setSkeleton(hips);
  for (const j of joints) {
    skin.addJoint(j);
  }

  // Simple skinned box spanning y in [0, 1.8]
  const posArr = new Float32Array([
    -0.2, 0.0, -0.15,
     0.2, 0.0, -0.15,
     0.2, 0.0,  0.15,
    -0.2, 0.0,  0.15,
    -0.2, 1.8, -0.15,
     0.2, 1.8, -0.15,
     0.2, 1.8,  0.15,
    -0.2, 1.8,  0.15,
  ]);
  const jointsArr = new Uint16Array(8 * 4);
  const weightsArr = new Float32Array(8 * 4);
  for (let v = 0; v < 8; v++) {
    jointsArr[v * 4] = 1; // Hips
    weightsArr[v * 4] = 1.0;
  }
  const idxArr = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1,
    1, 5, 6, 1, 6, 2,
    2, 6, 7, 2, 7, 3,
    3, 7, 4, 3, 4, 0,
  ]);

  const posAcc = doc.createAccessor('POSITION').setType('VEC3').setArray(posArr).setBuffer(buffer);
  const jntAcc = doc.createAccessor('JOINTS_0').setType('VEC4').setArray(jointsArr).setBuffer(buffer);
  const wgtAcc = doc.createAccessor('WEIGHTS_0').setType('VEC4').setArray(weightsArr).setBuffer(buffer);
  const idxAcc = doc.createAccessor('INDICES').setType('SCALAR').setArray(idxArr).setBuffer(buffer);

  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('JOINTS_0', jntAcc)
    .setAttribute('WEIGHTS_0', wgtAcc)
    .setIndices(idxAcc);
  const mesh = doc.createMesh('PlaceholderMesh').addPrimitive(prim);
  const meshNode = doc.createNode('Body').setMesh(mesh).setSkin(skin);

  const scene = doc.createScene('Scene').addChild(rootNode).addChild(meshNode);
  doc.getRoot().setDefaultScene(scene);

  // Add all 7 procedural cyclic clips
  const samples = 16;
  for (const spec of Object.values(PLACEHOLDER_CLIPS)) {
    const anim = doc.createAnimation(spec.name);
    const times = new Float32Array(samples + 1);
    const chestRot = new Float32Array((samples + 1) * 4);
    const lLegRot = new Float32Array((samples + 1) * 4);
    const rLegRot = new Float32Array((samples + 1) * 4);
    const lArmRot = new Float32Array((samples + 1) * 4);
    const rArmRot = new Float32Array((samples + 1) * 4);

    for (let k = 0; k <= samples; k++) {
      const p = k / samples;
      times[k] = p * spec.cycleSeconds;
      const s = Math.sin(p * Math.PI * 2);

      // Subtle chest breathing in idle, counter-twist in locomotion
      const chestAngle = spec.direction === 'idle' ? 0.03 * s : 0.06 * s;
      chestRot[k * 4] = spec.direction === 'idle' ? Math.sin(chestAngle * 0.5) : 0;
      chestRot[k * 4 + 1] = spec.direction === 'idle' ? 0 : Math.sin(chestAngle * 0.5);
      chestRot[k * 4 + 2] = 0;
      chestRot[k * 4 + 3] = Math.cos(chestAngle * 0.5);

      const swingAmp = spec.direction === 'idle' ? 0 : Math.min(0.65, spec.nominalSpeed * 0.08);
      const lAng = swingAmp * s;
      const rAng = -swingAmp * s;

      lLegRot[k * 4] = Math.sin(lAng * 0.5);
      lLegRot[k * 4 + 3] = Math.cos(lAng * 0.5);
      rLegRot[k * 4] = Math.sin(rAng * 0.5);
      rLegRot[k * 4 + 3] = Math.cos(rAng * 0.5);

      // Arm counter-swing
      lArmRot[k * 4] = Math.sin(-lAng * 0.4);
      lArmRot[k * 4 + 3] = Math.cos(-lAng * 0.4);
      rArmRot[k * 4] = Math.sin(-rAng * 0.4);
      rArmRot[k * 4 + 3] = Math.cos(-rAng * 0.4);
    }

    const inAcc = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const addRotTrack = (/** @type {import('@gltf-transform/core').Node} */ node, /** @type {Float32Array} */ arr) => {
      const outAcc = doc.createAccessor().setType('VEC4').setArray(/** @type {any} */ (arr)).setBuffer(buffer);
      const sampler = doc.createAnimationSampler().setInput(inAcc).setOutput(outAcc);
      const ch = doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(sampler);
      anim.addSampler(sampler).addChannel(ch);
    };
    addRotTrack(chest, chestRot);
    addRotTrack(lUpLeg, lLegRot);
    addRotTrack(rUpLeg, rLegRot);
    addRotTrack(lUpArm, lArmRot);
    addRotTrack(rUpArm, rArmRot);
  }

  return doc;
}

async function runCli() {
  const args = process.argv.slice(2);
  let outPath = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') outPath = args[++i] ?? '';
  }
  if (!outPath) {
    console.error('Usage: node tools/make-placeholder-rig.mjs --out <path.glb>');
    process.exit(1);
  }
  const io = new NodeIO();
  const doc = buildPlaceholderDocument();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await io.write(outPath, doc);
  console.log(`Wrote placeholder rig -> ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
