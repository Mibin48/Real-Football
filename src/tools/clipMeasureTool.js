// @ts-check
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { measureClip, suggestStrideAnchor } from '../anim/clipMeasure.js';

const SAMPLES = 64;

/**
 * Drive a hidden character instance through each manifest locomotion clip over 64 uniform samples
 * and measure groundSpeed, leftContactPhase, plantedFraction, and suggested strideAnchors.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('@babylonjs/core/assetContainer.js').AssetContainer} container
 * @param {any} charCfg
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function runClipMeasureTool(scene, container, charCfg, tuning) {
  const inst = container.instantiateModelsToScene(
    (name) => `measure_${name}`,
    false,
    { doNotInstantiate: true }
  );
  const root = new TransformNode('measureRoot', scene);
  for (const rn of inst.rootNodes) rn.parent = root;
  root.position.set(0, -100, 0);
  root.scaling.setAll(charCfg.scale);
  root.rotation.y = ((charCfg.yawOffsetDeg ?? 0) * Math.PI) / 180;

  const allNodes = root.getDescendants(false);
  const lBone = /** @type {TransformNode | null} */ (
    allNodes.find(
      (n) =>
        n instanceof TransformNode &&
        (n.name === `measure_${charCfg.bones.leftFoot}` || n.name === charCfg.bones.leftFoot)
    ) ?? null
  );
  const rBone = /** @type {TransformNode | null} */ (
    allNodes.find(
      (n) =>
        n instanceof TransformNode &&
        (n.name === `measure_${charCfg.bones.rightFoot}` || n.name === charCfg.bones.rightFoot)
    ) ?? null
  );

  /** @type {Record<string, any>} */
  const clipsReport = {};
  const invRoot = root.getWorldMatrix().clone().invert();
  const tmpV = new Vector3();

  if (lBone && rBone) {
    const clipKeys = ['walk', 'jog', 'sprint', 'walkBack', 'strafeL', 'strafeR'];
    for (const key of clipKeys) {
      const spec = charCfg.clips[key];
      if (!spec) continue;
      const grp = inst.animationGroups.find(
        (g) => g.name.endsWith(spec.name) || g.name === spec.name
      );
      if (!grp) continue;

      grp.start(true, 0);
      grp.setWeightForAllAnimatables(1);

      const leftFootLocal = [];
      const rightFootLocal = [];
      for (let s = 0; s < SAMPLES; s++) {
        const phase = s / SAMPLES;
        const frame = grp.from + phase * (grp.to - grp.from);
        grp.goToFrame(frame);
        root.computeWorldMatrix(true);

        Vector3.TransformCoordinatesToRef(lBone.getAbsolutePosition(), invRoot, tmpV);
        leftFootLocal.push({ x: tmpV.x, y: tmpV.y, z: tmpV.z });

        Vector3.TransformCoordinatesToRef(rBone.getAbsolutePosition(), invRoot, tmpV);
        rightFootLocal.push({ x: tmpV.x, y: tmpV.y, z: tmpV.z });
      }
      grp.stop();

      const m = measureClip({ leftFootLocal, rightFootLocal }, spec.cycleSeconds);
      clipsReport[key] = {
        cycleSeconds: spec.cycleSeconds,
        nominalSpeed: Number(m.groundSpeed.toFixed(3)),
        leftContactPhase: Number(m.leftContactPhase.toFixed(3)),
        plantedFraction: Number(m.plantedFraction.toFixed(3)),
        suggestedStrideAnchor: Number(
          suggestStrideAnchor(m.groundSpeed, spec.cycleSeconds).toFixed(3)
        ),
      };
    }
  }

  for (const g of inst.animationGroups) g.dispose();
  root.dispose();

  const walkAnchor = clipsReport.walk?.suggestedStrideAnchor ?? 2.0;
  const jogAnchor = clipsReport.jog?.suggestedStrideAnchor ?? 3.7;
  const sprintAnchor = clipsReport.sprint?.suggestedStrideAnchor ?? 4.4;
  const defaultSprintSpd =
    tuning.player.sprintSpeedAtStat05 +
    (tuning.player.sprintSpeedAtStat10 - tuning.player.sprintSpeedAtStat05) *
      ((tuning.player.defaultSpeedStat - 0.5) / 0.5);

  const strideAnchors = [
    [0.5, Number((walkAnchor * 0.55).toFixed(2))],
    [tuning.player.walkSpeed, walkAnchor],
    [tuning.player.jogSpeed, jogAnchor],
    [Number(defaultSprintSpd.toFixed(2)), sprintAnchor],
  ];

  return {
    clips: clipsReport,
    strideAnchors,
    jockeyStrides: {
      jockeyStrideForward: walkAnchor,
      jockeyStrideLateral:
        clipsReport.strafeL?.suggestedStrideAnchor ?? tuning.player.jockeyStrideLateral,
      jockeyStrideBackward:
        clipsReport.walkBack?.suggestedStrideAnchor ?? tuning.player.jockeyStrideBackward,
    },
  };
}
