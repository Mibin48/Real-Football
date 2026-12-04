// @ts-check
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { measureKickClip, measureHeaderClip, measureTrapClip } from '../anim/actionMeasure.js';

/**
 * Sample each manifest action clip on instance 0 at 60 Hz in local space,
 * compute suggested markers using pure actionMeasure.js, and support live-applying
 * or copying JSON.
 *
 * @param {any} charManifest
 * @param {{
 *   root: import('@babylonjs/core/Meshes/transformNode.js').TransformNode,
 *   groups: Record<string, import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null>,
 *   bones: Record<string, import('@babylonjs/core/Meshes/transformNode.js').TransformNode | null>
 * }} instance0
 */
export function runActionMeasureTool(charManifest, instance0) {
  const actions = charManifest?.actions;
  if (!actions || typeof actions !== 'object') {
    return { json: '{}', suggested: {}, summary: 'No actions in manifest' };
  }

  const dt = 1 / 60;
  const invRoot = new Matrix();
  const tmpLocal = new Vector3();
  instance0.root.computeWorldMatrix(true);
  instance0.root.getWorldMatrix().invertToRef(invRoot);

  /** @type {Record<string, any>} */
  const suggested = {};
  const grpMap = instance0.groups;

  for (const [key, spec] of Object.entries(actions)) {
    if (!spec || typeof spec !== 'object') continue;
    const grp = grpMap[`action_${key}`];
    if (!grp) continue;

    const fps = grp.animatables?.[0]?.target?.animations?.[0]?.framePerSecond ?? 30;
    const dur = Math.max(0.2, (grp.to - grp.from) / fps);
    const n = Math.max(6, Math.round(dur / dt));

    const leftFootLocal = [];
    const rightFootLocal = [];
    const hipsLocal = [];

    grp.start(false, 0);
    grp.setWeightForAllAnimatables(1);
    for (let s = 0; s < n; s++) {
      const t = s * dt;
      grp.goToFrame(grp.from + t * fps);
      instance0.root.computeWorldMatrix(true);
      if (instance0.bones.leftFoot) {
        Vector3.TransformCoordinatesToRef(instance0.bones.leftFoot.getAbsolutePosition(), invRoot, tmpLocal);
        leftFootLocal.push({ x: tmpLocal.x, y: tmpLocal.y, z: tmpLocal.z });
      }
      if (instance0.bones.rightFoot) {
        Vector3.TransformCoordinatesToRef(instance0.bones.rightFoot.getAbsolutePosition(), invRoot, tmpLocal);
        rightFootLocal.push({ x: tmpLocal.x, y: tmpLocal.y, z: tmpLocal.z });
      }
      if (instance0.bones.hips) {
        Vector3.TransformCoordinatesToRef(instance0.bones.hips.getAbsolutePosition(), invRoot, tmpLocal);
        hipsLocal.push({ x: tmpLocal.x, y: tmpLocal.y, z: tmpLocal.z });
      }
    }
    grp.setWeightForAllAnimatables(0);
    grp.pause();

    if (key === 'header') {
      const m = measureHeaderClip({ hipsLocal }, dt);
      suggested[key] = {
        ...spec,
        takeoffTime: Number(m.takeoffTime.toFixed(3)),
        contactTime: Number(m.contactTime.toFixed(3)),
        landTime: Number(m.landTime.toFixed(3)),
      };
    } else if (key.startsWith('trap')) {
      const m = measureTrapClip({ footLocal: rightFootLocal }, dt);
      suggested[key] = {
        ...spec,
        contactTime: Number(m.contactTime.toFixed(3)),
        endTime: Number(m.endTime.toFixed(3)),
      };
    } else {
      const m = measureKickClip({ leftFootLocal, rightFootLocal }, dt);
      suggested[key] = {
        ...spec,
        backswingTime: Number(m.backswingTime.toFixed(3)),
        contactTime: Number(m.contactTime.toFixed(3)),
        endTime: Number(m.endTime.toFixed(3)),
        foot: m.foot,
      };
    }
  }

  const json = JSON.stringify(suggested, null, 2);
  console.log('[actionMeasureTool] Suggested markers:\n' + json);
  return {
    json,
    suggested,
    summary: `Measured ${Object.keys(suggested).length} action clips`,
  };
}
