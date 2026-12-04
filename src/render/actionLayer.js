// @ts-check
import { Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { ACTION_STATES, ACTION_CLIPS } from '../sim/state.js';
import { resolveActionClip } from '../anim/manifest.js';
import { computeActionPose, warnIfRatio } from '../anim/actionTimeMap.js';
import { computeKickPose } from '../anim/kickPoseMath.js';

const _simSnap = {
  actionState: 0,
  actionTimer: 0,
  actionDuration: 0,
  actionClipKind: 0,
  jumpState: 0,
  jumpY: 0,
  jumpVy: 0,
  jumpVy0: 0,
  reactTimer: 0,
  reactDuration: 0,
  reactType: 0,
};
const _poseOut = { clipKind: 0, clipTime: 0, weight: 0, phase: 'none', speedRatio: 1 };
const _kickOut = {
  kickHipPitch: 0,
  kickKneeFlex: 0,
  plantHipPitch: 0,
  plantKneeFlex: 0,
  torsoPitch: 0,
  torsoTwist: 0,
  armSwing: 0,
  neckFlex: 0,
  chestArmOut: 0,
};
const _qAdd = new Quaternion();

/**
 * Create per-22-player action animation layer (real clips + procedural fallback + tail + root-Y strip).
 * Zero per-frame heap allocations.
 * @param {Array<{
 *   root: import('@babylonjs/core/Meshes/transformNode.js').TransformNode,
 *   groups: Record<string, import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null>,
 *   bones: Record<string, import('@babylonjs/core/Meshes/transformNode.js').TransformNode | null>
 * }>} instances
 * @param {any} charManifest
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createActionLayer(instances, charManifest, tuning) {
  const count = instances.length;
  const warnedFallback = new Set();

  // Initialize & pause all action groups
  /** @type {string[]} */
  const actionGroupKeys = [];
  if (charManifest.actions && typeof charManifest.actions === 'object') {
    for (const k of Object.keys(charManifest.actions)) {
      actionGroupKeys.push(`action_${k}`);
      if (charManifest.actions[k]?.nameL) {
        actionGroupKeys.push(`action_${k}_L`);
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const grpMap = instances[i].groups;
    for (let k = 0; k < actionGroupKeys.length; k++) {
      const g = grpMap[actionGroupKeys[k]];
      if (g) {
        g.start(false, 0);
        g.setWeightForAllAnimatables(0);
        g.pause();
      }
    }
  }

  // Record rest hips Y from instance 0
  const restHipsY = instances[0]?.bones.hips ? instances[0].bones.hips.position.y : 0;

  // Per-player preallocated tail & pose cache
  const tails = new Array(count);
  const playerPoses = new Array(count);
  const playerTau = new Float32Array(count);
  const playerFoot = new Uint8Array(count);
  const activeGroupKey = new Array(count).fill('');
  const prevActionState = new Uint8Array(count);
  const prevFollowClipTime = new Float32Array(count);
  const prevFollowKind = new Uint8Array(count);
  const prevFollowEnd = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    tails[i] = {
      active: false,
      clipKind: 0,
      clipTime: 0,
      elapsed: 0,
      startSpeed: 0,
      endTime: 0,
    };
    playerPoses[i] = {
      clipKind: 0,
      clipTime: 0,
      weight: 0,
      phase: 'none',
      speedRatio: 1,
      clipName: '',
      usedProcedural: false,
      stripRootY: false,
    };
  }

  let forceProcedural = !charManifest.actions;
  let tailEnabled = true;
  let stripRootYEnabled = true;
  let speedRatioWarnLimit = tuning.anim?.actions?.speedRatioWarn ?? 2.5;
  let previewClipKey = 'none';
  let previewTimeScale = 1.0;
  let previewPauseAtContact = false;
  let previewClock = 0;

  const hudStats = {
    phase: 'none',
    clipKind: 0,
    clipTime: 0,
    weight: 0,
    speedRatio: 1,
    speedWarn: false,
    kickFoot: 1,
    reactType: 0,
    reactTimer: 0,
    clipName: '',
  };

  /**
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} renderDt
   * @param {boolean} isPaused
   */
  function update(state, renderDt, isPaused) {
    const p = state.players;
    const actCfg = tuning.anim?.actions ?? {
      blendInSeconds: 0.05,
      blendOutSeconds: 0.15,
      followNaturalSpeed: 1.0,
      reactSeconds: 0.45,
      speedRatioWarn: 2.5,
    };
    const g = tuning.ball.gravity;
    const cfgObj = { ...actCfg, gravity: g };

    if (!isPaused && previewClipKey !== 'none') {
      previewClock += renderDt * previewTimeScale;
    }

    for (let i = 0; i < count; i++) {
      const grpMap = instances[i].groups;
      const tail = tails[i];
      const pPose = playerPoses[i];
      const foot = p.kickFoot[i] ?? 1;
      playerFoot[i] = foot;

      // Preview clip override on controlled player
      if (p.controlledBy[i] === 0 && previewClipKey !== 'none' && charManifest.actions?.[previewClipKey]) {
        const spec = charManifest.actions[previewClipKey];
        const grp = grpMap[`action_${previewClipKey}`];
        const dur = spec.endTime ?? spec.landTime ?? 1.2;
        const ct = spec.contactTime ?? dur * 0.5;
        const tPlay = previewPauseAtContact ? ct : previewClock % Math.max(0.1, dur);
        for (let k = 0; k < actionGroupKeys.length; k++) {
          const og = grpMap[actionGroupKeys[k]];
          if (og && og !== grp) {
            og.setWeightForAllAnimatables(0);
            og.pause();
          }
        }
        if (grp) {
          grp.play(false);
          grp.setWeightForAllAnimatables(1);
          const fps = grp.animatables?.[0]?.target?.animations?.[0]?.framePerSecond ?? 30;
          grp.goToFrame(tPlay * fps);
          grp.pause();
        }
        pPose.weight = 1;
        pPose.phase = 'preview';
        pPose.clipTime = tPlay;
        pPose.usedProcedural = false;
        pPose.stripRootY = previewClipKey === 'header' && stripRootYEnabled;
        hudStats.phase = 'preview';
        hudStats.clipTime = tPlay;
        hudStats.weight = 1;
        hudStats.clipName = spec.name;
        continue;
      }

      // Check tail trigger when sim FOLLOW -> NONE
      if (prevActionState[i] === ACTION_STATES.FOLLOW && p.actionState[i] === ACTION_STATES.NONE) {
        if (tailEnabled && prevFollowKind[i] > 0 && prevFollowClipTime[i] < prevFollowEnd[i]) {
          tail.active = true;
          tail.clipKind = prevFollowKind[i];
          tail.clipTime = prevFollowClipTime[i];
          tail.elapsed = 0;
          tail.startSpeed = p.speed[i];
          tail.endTime = prevFollowEnd[i];
        }
      }
      prevActionState[i] = p.actionState[i];

      // Cancel tail on new action or >3 m/s speed change
      if (tail.active) {
        if (
          p.actionState[i] !== ACTION_STATES.NONE ||
          p.jumpState[i] !== 0 ||
          p.reactTimer[i] > 0 ||
          Math.abs(p.speed[i] - tail.startSpeed) > (actCfg.tailCancelSpeedDelta ?? 5.5) ||
          tail.elapsed >= actCfg.blendOutSeconds
        ) {
          tail.active = false;
        } else if (!isPaused) {
          tail.elapsed += renderDt;
          tail.clipTime += renderDt * (actCfg.followNaturalSpeed ?? 1.0);
        }
      }

      const activeKind =
        p.actionState[i] === ACTION_STATES.WINDUP || p.actionState[i] === ACTION_STATES.FOLLOW
          ? p.actionClipKind[i]
          : p.jumpState[i] !== 0 && p.actionClipKind[i] === ACTION_CLIPS.HEADER
            ? ACTION_CLIPS.HEADER
            : p.actionClipKind[i] === ACTION_CLIPS.TACKLE_STAND
              ? ACTION_CLIPS.TACKLE_STAND
              : p.reactTimer[i] > 0
                ? p.reactType[i]
                : tail.active
                  ? tail.clipKind
                  : 0;

      if (activeKind === 0) {
        if (activeGroupKey[i]) {
          const oldG = grpMap[activeGroupKey[i]];
          if (oldG) {
            oldG.setWeightForAllAnimatables(0);
            oldG.pause();
          }
          activeGroupKey[i] = '';
        }
        pPose.weight = 0;
        pPose.phase = 'none';
        pPose.clipKind = 0;
        pPose.usedProcedural = false;
        pPose.stripRootY = false;
        if (p.controlledBy[i] === 0) {
          hudStats.phase = 'none';
          hudStats.clipKind = 0;
          hudStats.clipTime = 0;
          hudStats.weight = 0;
          hudStats.speedRatio = 1;
          hudStats.speedWarn = false;
          hudStats.kickFoot = foot;
          hudStats.reactType = p.reactType[i];
          hudStats.reactTimer = p.reactTimer[i];
          hudStats.clipName = '';
        }
        continue;
      }

      if (activeKind === ACTION_CLIPS.TACKLE_STAND || activeKind === ACTION_CLIPS.THROW) {
        if (activeGroupKey[i]) {
          const oldG = grpMap[activeGroupKey[i]];
          if (oldG) {
            oldG.setWeightForAllAnimatables(0);
            oldG.pause();
          }
          activeGroupKey[i] = '';
        }
        pPose.clipKind = activeKind;
        pPose.clipTime = 0;
        pPose.weight = 1;
        pPose.phase = activeKind === ACTION_CLIPS.THROW ? 'throw' : 'tackle';
        pPose.speedRatio = 1;
        pPose.clipName = activeKind === ACTION_CLIPS.THROW ? 'procedural_throw' : 'procedural_tackle';
        pPose.usedProcedural = true;
        pPose.stripRootY = false;
        playerTau[i] =
          activeKind === ACTION_CLIPS.THROW
            ? p.actionState[i] === ACTION_STATES.FOLLOW
              ? 1.5
              : 0.7
            : p.tackleState[i] === 2
              ? 1.0
              : p.stretchTimer[i] > 0
                ? 0.85
                : 0.6;
        continue;
      }

      const resolved = forceProcedural
        ? { key: null, spec: null, clipName: null, reason: 'FORCED_PROCEDURAL' }
        : resolveActionClip(charManifest, activeKind, foot);

      if (resolved.reason !== 'DIRECT' && !warnedFallback.has(resolved.reason)) {
        console.warn(`[actionLayer] ${resolved.reason}`);
        warnedFallback.add(resolved.reason);
      }

      _simSnap.actionState = p.actionState[i];
      _simSnap.actionTimer = p.actionTimer[i];
      _simSnap.actionDuration = p.actionDuration[i];
      _simSnap.actionClipKind = p.actionClipKind[i];
      _simSnap.jumpState = p.jumpState[i];
      _simSnap.jumpY = p.jumpY[i];
      _simSnap.jumpVy = p.jumpVy[i];
      _simSnap.jumpVy0 = p.jumpVy0[i];
      _simSnap.reactTimer = p.reactTimer[i];
      _simSnap.reactDuration = p.reactDuration[i];
      _simSnap.reactType = p.reactType[i];

      computeActionPose(_simSnap, resolved.spec, tail, cfgObj, _poseOut);

      if (_poseOut.phase === 'follow' && resolved.spec) {
        prevFollowClipTime[i] = _poseOut.clipTime;
        prevFollowKind[i] = _poseOut.clipKind;
        prevFollowEnd[i] = resolved.spec.endTime ?? _poseOut.clipTime;
      }

      pPose.clipKind = _poseOut.clipKind;
      pPose.clipTime = _poseOut.clipTime;
      pPose.weight = _poseOut.weight;
      pPose.phase = _poseOut.phase;
      pPose.speedRatio = _poseOut.speedRatio;
      pPose.clipName = resolved.clipName ?? 'procedural';
      pPose.stripRootY =
        stripRootYEnabled &&
        _poseOut.clipKind === ACTION_CLIPS.HEADER &&
        (resolved.spec?.stripRootY ?? true);

      const gKey = resolved.key
        ? foot === 0 && resolved.spec?.nameL
          ? `action_${resolved.key}_L`
          : `action_${resolved.key}`
        : '';
      const grp = gKey ? grpMap[gKey] : null;

      if (grp && _poseOut.weight >= 0.001) {
        if (activeGroupKey[i] && activeGroupKey[i] !== gKey) {
          const oldG = grpMap[activeGroupKey[i]];
          if (oldG) {
            oldG.setWeightForAllAnimatables(0);
            oldG.pause();
          }
        }
        activeGroupKey[i] = gKey;
        grp.play(false);
        grp.setWeightForAllAnimatables(_poseOut.weight);
        const fps = grp.animatables?.[0]?.target?.animations?.[0]?.framePerSecond ?? 30;
        grp.goToFrame(_poseOut.clipTime * fps);
        grp.pause();
        pPose.usedProcedural = false;
      } else {
        if (activeGroupKey[i]) {
          const oldG = grpMap[activeGroupKey[i]];
          if (oldG) {
            oldG.setWeightForAllAnimatables(0);
            oldG.pause();
          }
          activeGroupKey[i] = '';
        }
        pPose.usedProcedural = true;
        // Map phase to tau in [0, 2] for procedural fallback
        if (_poseOut.phase === 'windup' || _poseOut.phase === 'rise') {
          playerTau[i] = p.actionDuration[i] > 1e-6 ? 1 - p.actionTimer[i] / p.actionDuration[i] : 0.5;
        } else if (_poseOut.phase === 'follow' || _poseOut.phase === 'fall') {
          playerTau[i] = 1 + (p.actionDuration[i] > 1e-6 ? 1 - p.actionTimer[i] / p.actionDuration[i] : 0.5);
        } else {
          playerTau[i] = 1.0;
        }
      }

      if (p.controlledBy[i] === 0) {
        hudStats.phase = pPose.phase;
        hudStats.clipKind = pPose.clipKind;
        hudStats.clipTime = pPose.clipTime;
        hudStats.weight = pPose.weight;
        hudStats.speedRatio = pPose.speedRatio;
        hudStats.speedWarn = warnIfRatio(pPose.speedRatio, speedRatioWarnLimit);
        hudStats.kickFoot = foot;
        hudStats.reactType = p.reactType[i];
        hudStats.reactTimer = p.reactTimer[i];
        hudStats.clipName = pPose.clipName;
      }
    }
  }

  /**
   * Post-animation hook: strip header root Y and apply procedural leg/torso additive rotations when fallback is active.
   * @param {number} i
   * @param {{ bones: Record<string, import('@babylonjs/core/Meshes/transformNode.js').TransformNode | null> }} inst
   */
  function applyPostAnim(i, inst) {
    const pPose = playerPoses[i];
    if (pPose.weight < 0.001) return;

    if (pPose.stripRootY && inst.bones.hips) {
      if (inst.bones.hips.position.y > restHipsY) {
        inst.bones.hips.position.y = restHipsY;
      }
    }

    if (!pPose.usedProcedural) return;

    const foot = playerFoot[i];
    computeKickPose(pPose.clipKind, playerTau[i], foot, tuning.anim?.proceduralKick, _kickOut);
    const w = pPose.weight;

    const kickHip = foot === 1 ? inst.bones.rightUpLeg : inst.bones.leftUpLeg;
    const kickKnee = foot === 1 ? inst.bones.rightLeg : inst.bones.leftLeg;
    const plantHip = foot === 1 ? inst.bones.leftUpLeg : inst.bones.rightUpLeg;
    const plantKnee = foot === 1 ? inst.bones.leftLeg : inst.bones.rightLeg;

    if (kickHip && kickHip.rotationQuaternion && _kickOut.kickHipPitch !== 0) {
      Quaternion.RotationYawPitchRollToRef(0, -_kickOut.kickHipPitch * w, 0, _qAdd);
      kickHip.rotationQuaternion.multiplyInPlace(_qAdd);
    }
    if (kickKnee && kickKnee.rotationQuaternion && _kickOut.kickKneeFlex !== 0) {
      Quaternion.RotationYawPitchRollToRef(0, _kickOut.kickKneeFlex * w, 0, _qAdd);
      kickKnee.rotationQuaternion.multiplyInPlace(_qAdd);
    }
    if (plantHip && plantHip.rotationQuaternion && _kickOut.plantHipPitch !== 0) {
      Quaternion.RotationYawPitchRollToRef(0, -_kickOut.plantHipPitch * w, 0, _qAdd);
      plantHip.rotationQuaternion.multiplyInPlace(_qAdd);
    }
    if (plantKnee && plantKnee.rotationQuaternion && _kickOut.plantKneeFlex !== 0) {
      Quaternion.RotationYawPitchRollToRef(0, _kickOut.plantKneeFlex * w, 0, _qAdd);
      plantKnee.rotationQuaternion.multiplyInPlace(_qAdd);
    }
    if (inst.bones.spine && inst.bones.spine.rotationQuaternion) {
      Quaternion.RotationYawPitchRollToRef(_kickOut.torsoTwist * w, _kickOut.torsoPitch * w, 0, _qAdd);
      inst.bones.spine.rotationQuaternion.multiplyInPlace(_qAdd);
    }
    if (inst.bones.neck && inst.bones.neck.rotationQuaternion && _kickOut.neckFlex !== 0) {
      Quaternion.RotationYawPitchRollToRef(0, _kickOut.neckFlex * w, 0, _qAdd);
      inst.bones.neck.rotationQuaternion.multiplyInPlace(_qAdd);
    }
  }

  return {
    update,
    applyPostAnim,
    getPlayerActionWeight: (/** @type {number} */ i) => playerPoses[i]?.weight ?? 0,
    getPlayerPose: (/** @type {number} */ i) => playerPoses[i],
    getHudStats: () => hudStats,
    setForceProcedural: (/** @type {boolean} */ v) => { forceProcedural = v; },
    setTailEnabled: (/** @type {boolean} */ v) => { tailEnabled = v; },
    setStripRootY: (/** @type {boolean} */ v) => { stripRootYEnabled = v; },
    setSpeedRatioWarn: (/** @type {number} */ v) => { speedRatioWarnLimit = v; },
    setPreviewClip: (/** @type {string} */ key) => { previewClipKey = key; previewClock = 0; },
    setPreviewTimeScale: (/** @type {number} */ v) => { previewTimeScale = v; },
    setPreviewPauseAtContact: (/** @type {boolean} */ v) => { previewPauseAtContact = v; },
  };
}
