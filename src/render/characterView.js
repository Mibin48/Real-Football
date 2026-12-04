// @ts-check
import '@babylonjs/loaders/glTF/2.0/glTFLoader.js';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { ROLES } from '../sim/state.js';
import { validateManifest } from '../anim/manifest.js';
import { createAnimController } from './animController.js';
import rigJson from '../config/rig.json' with { type: 'json' };

const TARGET_HEIGHT_M = 1.8;
const _tmpLeft = new Vector3();
const _tmpRight = new Vector3();

/**
 * Load character GLB once from manifest, instantiate 22 independent skinned rigs,
 * align height to 1.8 m, apply team tint materials (3 total), and drive animations via animController.
 * Falls back gracefully if loading fails.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/state.js').MatchState} initialState
 */
export async function createCharacterView(scene, tuning, initialState) {
  const resp = await fetch('/assets/characters/manifest.json');
  if (!resp.ok) {
    throw new Error(`Failed to fetch character manifest: ${resp.status}`);
  }
  const manifest = await resp.json();
  const errors = validateManifest(manifest, { ...rigJson, clips: [] });
  if (errors.length > 0) {
    throw new Error(`Invalid character manifest: ${errors.join('; ')}`);
  }

  const charCfg = manifest.characters[0];
  const container = await LoadAssetContainerAsync(
    `/assets/characters/${charCfg.file}`,
    scene
  );

  // Measure rest height from first instance
  const count = initialState.players.count;
  /** @type {Array<{ root: TransformNode, inner: TransformNode, meshes: import('@babylonjs/core/Meshes/abstractMesh.js').AbstractMesh[], groups: Record<string, import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null>, bones: Record<string, TransformNode | null> }>} */
  const instances = new Array(count);

  const yawOffsetRad = ((charCfg.yawOffsetDeg ?? 0) * Math.PI) / 180;
  let fittedScale = charCfg.scale;
  let groundOffsetY = 0;

  // Create 3 per-team tinted materials cloned from the base character material
  /** @type {Record<'A' | 'B' | 'GK', import('@babylonjs/core/Materials/material.js').Material | null>} */
  const teamMats = { A: null, B: null, GK: null };
  const baseMat = container.materials[0] ?? null;
  if (baseMat) {
    for (const key of /** @type {Array<'A' | 'B' | 'GK'>} */ (['A', 'B', 'GK'])) {
      const cloned = baseMat.clone(`charMat_${key}`);
      const rgb = manifest.teams[key];
      if (cloned instanceof PBRMaterial) {
        cloned.albedoColor = new Color3(rgb[0], rgb[1], rgb[2]);
      } else if (cloned instanceof StandardMaterial) {
        cloned.diffuseColor = new Color3(rgb[0], rgb[1], rgb[2]);
      }
      teamMats[key] = cloned;
    }
  }

  for (let i = 0; i < count; i++) {
    const inst = container.instantiateModelsToScene(
      (name) => `p${i}_${name}`,
      false,
      { doNotInstantiate: true }
    );

    const outerRoot = new TransformNode(`charOuter_${i}`, scene);
    const innerRoot = new TransformNode(`charInner_${i}`, scene);
    innerRoot.parent = outerRoot;

    for (const rn of inst.rootNodes) {
      rn.parent = innerRoot;
    }

    if (i === 0) {
      innerRoot.scaling.setAll(charCfg.scale);
      outerRoot.computeWorldMatrix(true);
      const bounds = outerRoot.getHierarchyBoundingVectors(true);
      const rawHeight = bounds.max.y - bounds.min.y;
      if (rawHeight > 1e-4) {
        fittedScale = charCfg.scale * (TARGET_HEIGHT_M / rawHeight);
      }
      innerRoot.scaling.setAll(fittedScale);
      outerRoot.computeWorldMatrix(true);
      const fittedBounds = outerRoot.getHierarchyBoundingVectors(true);
      groundOffsetY = -fittedBounds.min.y;
    }

    innerRoot.scaling.setAll(fittedScale);
    innerRoot.position.y = groundOffsetY;
    innerRoot.rotation.y = yawOffsetRad;

    const isGK = initialState.players.role[i] === ROLES.GK;
    const isA = initialState.players.team[i] === 0;
    const teamMat = isGK ? teamMats.GK : isA ? teamMats.A : teamMats.B;

    const childMeshes = outerRoot.getChildMeshes(false);
    if (teamMat) {
      for (let m = 0; m < childMeshes.length; m++) {
        childMeshes[m].material = teamMat;
      }
    }

    // Index animation groups by manifest clip key
    /** @type {Record<string, import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null>} */
    const groups = {
      idle: null,
      walk: null,
      jog: null,
      sprint: null,
      walkBack: null,
      strafeL: null,
      strafeR: null,
    };
    const clipEntries = Object.entries(charCfg.clips);
    for (let c = 0; c < clipEntries.length; c++) {
      const [key, spec] = clipEntries[c];
      if (!spec || typeof spec !== 'object') continue;
      const targetName = /** @type {any} */ (spec).name;
      const found = inst.animationGroups.find((g) => g.name.endsWith(targetName) || g.name === targetName);
      groups[key] = found ?? null;
    }
    if (charCfg.actions && typeof charCfg.actions === 'object') {
      for (const [aKey, aSpec] of Object.entries(charCfg.actions)) {
        if (!aSpec || typeof aSpec !== 'object') continue;
        const specObj = /** @type {any} */ (aSpec);
        const found = inst.animationGroups.find(
          (g) => g.name.endsWith(specObj.name) || g.name === specObj.name
        );
        groups[`action_${aKey}`] = found ?? null;
        if (specObj.nameL) {
          const foundL = inst.animationGroups.find(
            (g) => g.name.endsWith(specObj.nameL) || g.name === specObj.nameL
          );
          groups[`action_${aKey}_L`] = foundL ?? null;
        }
      }
    }

    // Index TransformNodes for bones
    const allNodes = outerRoot.getDescendants(false);
    /** @type {Record<string, TransformNode | null>} */
    const bones = {
      hips: null,
      spine: null,
      chest: null,
      neck: null,
      head: null,
      leftFoot: null,
      rightFoot: null,
      leftUpLeg: null,
      leftLeg: null,
      rightUpLeg: null,
      rightLeg: null,
      leftArm: null,
      rightArm: null,
    };
    for (const bKey of Object.keys(bones)) {
      const boneName = charCfg.bones[bKey];
      if (!boneName) continue;
      const foundNode = allNodes.find(
        (n) => n instanceof TransformNode && (n.name === `p${i}_${boneName}` || n.name === boneName)
      );
      bones[bKey] = /** @type {TransformNode | null} */ (foundNode ?? null);
    }

    instances[i] = {
      root: outerRoot,
      inner: innerRoot,
      meshes: childMeshes,
      groups,
      bones,
    };
  }

  const animController = createAnimController(scene, instances, charCfg, tuning);

  // Measure standing foot rest height from instance 0 idle pose
  let footRestHeight = 0.08;
  instances[0].root.computeWorldMatrix(true);
  if (instances[0].bones.leftFoot && instances[0].bones.rightFoot) {
    instances[0].bones.leftFoot.getAbsolutePosition().clone();
    const ly = instances[0].bones.leftFoot.getAbsolutePosition().y;
    const ry = instances[0].bones.rightFoot.getAbsolutePosition().y;
    footRestHeight = Math.min(ly, ry);
  }

  let visible = true;

  /**
   * @param {boolean} v
   */
  function setVisible(v) {
    visible = v;
    for (let i = 0; i < count; i++) {
      instances[i].root.setEnabled(v);
    }
  }

  /**
   * Update character transforms and animations each render frame.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   * @param {number} renderDt
   * @param {boolean} isPaused
   */
  function update(state, alpha, renderDt, isPaused) {
    if (!visible) return;
    const pos = state.players.pos;
    const prevPos = state.players.prevPos;
    const rotY = state.players.rotY;
    const prevRotY = state.players.prevRotY;

    for (let i = 0; i < count; i++) {
      const b = i * 3;
      const x = prevPos[b] + (pos[b] - prevPos[b]) * alpha;
      const y = prevPos[b + 1] + (pos[b + 1] - prevPos[b + 1]) * alpha;
      const z = prevPos[b + 2] + (pos[b + 2] - prevPos[b + 2]) * alpha;
      instances[i].root.position.set(x, y, z);

      let dRot = rotY[i] - prevRotY[i];
      if (dRot > Math.PI) dRot -= Math.PI * 2;
      else if (dRot < -Math.PI) dRot += Math.PI * 2;
      instances[i].root.rotation.y = prevRotY[i] + dRot * alpha;
    }

    animController.update(state, alpha, renderDt, isPaused);
  }

  /**
   * Read world positions of left and right foot bones for `playerIdx`.
   * @param {number} playerIdx
   * @param {Vector3} outLeft
   * @param {Vector3} outRight
   * @returns {boolean}
   */
  function getFootWorldPositions(playerIdx, outLeft, outRight) {
    const inst = instances[playerIdx];
    if (!inst || !inst.bones.leftFoot || !inst.bones.rightFoot) return false;
    outLeft.copyFrom(inst.bones.leftFoot.getAbsolutePosition());
    outRight.copyFrom(inst.bones.rightFoot.getAbsolutePosition());
    return true;
  }

  /** @returns {import('@babylonjs/core/Meshes/abstractMesh.js').AbstractMesh[]} */
  function getShadowCasters() {
    /** @type {import('@babylonjs/core/Meshes/abstractMesh.js').AbstractMesh[]} */
    const list = [];
    for (let i = 0; i < count; i++) {
      for (let m = 0; m < instances[i].meshes.length; m++) {
        list.push(instances[i].meshes[m]);
      }
    }
    return list;
  }

  void _tmpLeft;
  void _tmpRight;

  return {
    update,
    setVisible,
    isVisible: () => visible,
    getFootWorldPositions,
    getStandingFootRestHeight: () => footRestHeight,
    getShadowCasters,
    getAnimController: () => animController,
    getActionLayer: () => animController.actionLayer,
    getInstances: () => instances,
    getBaseInnerY: () => groundOffsetY,
    getBoneWorldPos: (/** @type {number} */ idx, /** @type {string} */ boneKey) => {
      const b = instances[idx]?.bones?.[boneKey];
      if (!b) return null;
      const wp = b.getAbsolutePosition();
      return { x: wp.x, y: wp.y, z: wp.z };
    },
    getActionMeasureContext: () => ({ charCfg, instance0: instances[0] }),
    getMeasureContext: () => ({ container, charCfg }),
    dispose() {
      animController.dispose();
      for (let i = 0; i < count; i++) {
        instances[i].root.dispose();
      }
      container.dispose();
    },
  };
}
