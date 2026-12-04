// @ts-check
import { computeBodyPose } from '../anim/bodyPoseMath.js';

const _snap = {
  tackleState: 0,
  tackleTimer: 0,
  slideTime: 0,
  fallTimer: 0,
  gkState: 0,
  gkTimer: 0,
  gkReact: 0,
  gkDiveKind: 0,
  gkDiveTime: 0,
  gkDiveDirX: 0,
  gkDiveDirZ: 0,
  rotY: 0,
  jumpY: 0,
};
const _out = { pitch: 0, roll: 0, yOffset: 0, lateralOffset: 0, weight: 0 };

/**
 * Create procedural body pose applicator for character/capsule instances (zero per-frame allocations).
 * @param {Array<{ inner?: import('@babylonjs/core/Meshes/transformNode.js').TransformNode, root: import('@babylonjs/core/Meshes/transformNode.js').TransformNode }>} instances
 * @param {number} [baseInnerY=0]
 */
export function createBodyPoseView(instances, baseInnerY = 0) {
  /**
   * @param {import('../sim/state.js').MatchState} state
   */
  function update(state) {
    const p = state.players;
    const count = Math.min(instances.length, p.count);
    for (let i = 0; i < count; i++) {
      _snap.tackleState = p.tackleState[i];
      _snap.tackleTimer = p.tackleTimer[i];
      _snap.slideTime = p.slideTime[i];
      _snap.fallTimer = p.fallTimer[i];
      _snap.gkState = p.gkState[i];
      _snap.gkTimer = p.gkTimer[i];
      _snap.gkReact = p.gkReact[i];
      _snap.gkDiveKind = p.gkDiveKind[i];
      _snap.gkDiveTime = p.gkDiveTime[i];
      _snap.gkDiveDirX = p.gkDiveDirX[i];
      _snap.gkDiveDirZ = p.gkDiveDirZ[i];
      _snap.rotY = p.rotY[i];
      _snap.jumpY = p.jumpY[i];

      computeBodyPose(_snap, _out);
      const target = instances[i].inner ?? instances[i].root;
      target.rotation.x = _out.pitch;
      target.rotation.z = -_out.roll;
      if (instances[i].inner) {
        target.position.y = baseInnerY + _out.yOffset;
        target.position.x = _out.lateralOffset;
      }
    }
  }

  return { update };
}
