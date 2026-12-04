// @ts-check
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import {
  computeLocoWeights,
  computeStrafeWeights,
  clipPhase,
  clipFrame,
  interpolatePhase,
  smoothWeights,
} from '../anim/blendMath.js';
import { computeLean } from '../anim/leanMath.js';
import { computeLookAt } from '../anim/lookAtMath.js';
import { createActionLayer } from './actionLayer.js';
import { LOCO_STATES, ACTION_CLIPS } from '../sim/state.js';
import { getSprintMax } from '../sim/locomotion.js';

const _targetW = { idle: 0, walk: 0, jog: 0, sprint: 0 };
const _strafeW = { forward: 0, right: 0, back: 0, left: 0 };
const _leanOut = { pitch: 0, roll: 0 };
const _lookOut = { neckYaw: 0, headYaw: 0, neckPitch: 0, headPitch: 0 };
const _bodyPos = { x: 0, y: 0, z: 0 };
const _ballTarget = { x: 0, y: 0, z: 0 };
const _qAdd = new Quaternion();
const _axisRight = new Vector3(1, 0, 0);
const _axisUp = new Vector3(0, 1, 0);
const _axisFwd = new Vector3(0, 0, 1);

/**
 * Wrap angle to (-PI, PI].
 * @param {number} a
 * @returns {number}
 */
function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

/**
 * Drive 22 character animation instances + additive lean and look-at.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Array<{
 *   root: import('@babylonjs/core/Meshes/transformNode.js').TransformNode,
 *   groups: Record<string, import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null>,
 *   bones: Record<string, import('@babylonjs/core/Meshes/transformNode.js').TransformNode | null>
 * }>} instances
 * @param {any} charManifest
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createAnimController(scene, instances, charManifest, tuning) {
  const count = instances.length;
  const clips = charManifest.clips;
  const missingWarned = new Set();

  if (!clips.walkBack && !missingWarned.has('walkBack')) {
    console.warn('Manifest missing optional clip "walkBack"; falling back to walk/jog.');
    missingWarned.add('walkBack');
  }
  if ((!clips.strafeL || !clips.strafeR) && !missingWarned.has('strafe')) {
    console.warn('Manifest missing optional strafe clips; falling back to walk/jog.');
    missingWarned.add('strafe');
  }

  // Per-player preallocated animation state
  const smoothedLoco = new Array(count);
  const leanStates = new Array(count);
  const lookStates = new Array(count);
  const idleOffsets = new Float32Array(count);
  const idleTimes = new Float32Array(count);
  const actionLayer = createActionLayer(instances, charManifest, tuning);

  const groupKeys = ['idle', 'walk', 'jog', 'sprint', 'walkBack', 'strafeL', 'strafeR'];

  for (let i = 0; i < count; i++) {
    smoothedLoco[i] = { idle: 1, walk: 0, jog: 0, sprint: 0 };
    leanStates[i] = { pitch: 0, roll: 0 };
    lookStates[i] = { yaw: 0, pitch: 0 };
    // Deterministic per-player offset derived from player index (no randomness)
    idleOffsets[i] = (i * 0.37) % 1;
    idleTimes[i] = idleOffsets[i];

    const grpMap = instances[i].groups;
    for (let k = 0; k < groupKeys.length; k++) {
      const g = grpMap[groupKeys[k]];
      if (g) {
        g.start(true, 0);
        g.setWeightForAllAnimatables(groupKeys[k] === 'idle' ? 1 : 0);
        g.pause();
      }
    }
  }

  // Live tunable overrides
  let blendTau = tuning.anim.blendSmoothTau;
  let pitchMult = 1.0;
  let rollMult = 1.0;
  let lookAtEnabled = true;
  let lookAtMaxYawDeg = tuning.anim.lookAtMaxYawDeg;
  let lookAtMaxPitchDeg = tuning.anim.lookAtMaxPitchDeg;
  let animateAll22 = true;

  // Snapshot of controlled player's weights & lean for HUD
  const hudAnimStats = {
    wIdle: 1,
    wWalk: 0,
    wJog: 0,
    wSprint: 0,
    leanPitch: 0,
    leanRoll: 0,
  };

  /** @type {import('../sim/state.js').MatchState | null} */
  let latestState = null;
  let latestDt = 0;
  let latestPaused = false;

  /**
   * Apply weight & frame to a group; pause when weight < 0.001 so inactive clips don't evaluate.
   * @param {import('@babylonjs/core/Animations/animationGroup.js').AnimationGroup | null} g
   * @param {number} weight
   * @param {number} normPhase
   */
  function applyGroup(g, weight, normPhase) {
    if (!g) return;
    if (weight < 0.001) {
      g.setWeightForAllAnimatables(0);
      if (g.isPlaying) g.pause();
      return;
    }
    if (!g.isStarted) {
      g.start(true, 0);
    }
    if (g.isPlaying) {
      g.pause();
    }
    g.setWeightForAllAnimatables(weight);
    const frame = clipFrame(normPhase, g.from, g.to);
    g.goToFrame(frame, true);
  }

  /**
   * Update animation groups each render frame.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   * @param {number} renderDt
   * @param {boolean} isPaused
   */
  function update(state, alpha, renderDt, isPaused) {
    latestState = state;
    latestDt = isPaused ? 0 : renderDt;
    latestPaused = isPaused;
    actionLayer.update(state, renderDt, isPaused);

    const p = state.players;
    const bx = state.ball.prevPos[0] + (state.ball.pos[0] - state.ball.prevPos[0]) * alpha;
    const bz = state.ball.prevPos[2] + (state.ball.pos[2] - state.ball.prevPos[2]) * alpha;

    // If animateAll22 is false, animate only controlled player + 6 nearest the ball
    let nearMask = 0;
    if (!animateAll22) {
      // Find controlled + 6 nearest using simple selection (zero allocation)
      for (let i = 0; i < count; i++) {
        if (p.controlledBy[i] === 0) nearMask |= 1 << i;
      }
      for (let pick = 0; pick < 6; pick++) {
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < count; i++) {
          if ((nearMask & (1 << i)) !== 0) continue;
          const dx = p.pos[i * 3] - bx;
          const dz = p.pos[i * 3 + 2] - bz;
          const d = dx * dx + dz * dz;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) nearMask |= 1 << bestIdx;
      }
    }

    for (let i = 0; i < count; i++) {
      const inst = instances[i];
      const grpMap = inst.groups;

      if (!animateAll22 && (nearMask & (1 << i)) === 0) {
        applyGroup(grpMap.idle, 1, idleTimes[i]);
        applyGroup(grpMap.walk, 0, 0);
        applyGroup(grpMap.jog, 0, 0);
        applyGroup(grpMap.sprint, 0, 0);
        applyGroup(grpMap.walkBack, 0, 0);
        applyGroup(grpMap.strafeL, 0, 0);
        applyGroup(grpMap.strafeR, 0, 0);
        continue;
      }

      if (!isPaused) {
        const idleDur = clips.idle?.cycleSeconds ?? 3.0;
        idleTimes[i] = (idleTimes[i] + renderDt / idleDur) % 1;
      }

      const spd = p.speed[i];
      const sprintMax = getSprintMax(state, i, tuning);
      const strideP = interpolatePhase(p.prevStridePhase[i], p.stridePhase[i], alpha);

      if (p.locoState[i] === LOCO_STATES.JOCKEY && spd >= tuning.player.strideIdleSpeed) {
        const rel = wrapAngle(p.heading[i] - p.rotY[i]);
        computeStrafeWeights(rel, _strafeW);

        // Scale forward/back/strafe by speed
        const wWalkJog = Math.min(1, spd / tuning.player.jogSpeed);
        const wFwd = _strafeW.forward;
        const wBack = _strafeW.back;
        const wLeft = _strafeW.left;
        const wRight = _strafeW.right;

        const hasBack = Boolean(grpMap.walkBack);
        const hasStrafe = Boolean(grpMap.strafeL && grpMap.strafeR);

        const walkW = wFwd * (1 - wWalkJog * 0.3) + (hasBack ? 0 : wBack) + (hasStrafe ? 0 : wLeft + wRight);
        const jogW = wFwd * (wWalkJog * 0.3);
        const locoScale = Math.max(0, 1 - actionLayer.getPlayerActionWeight(i));

        applyGroup(grpMap.idle, 0.05 * locoScale, idleTimes[i]);
        applyGroup(grpMap.walk, walkW * locoScale, clipPhase(strideP, clips.walk.leftContactPhase));
        applyGroup(grpMap.jog, jogW * locoScale, clipPhase(strideP, clips.jog.leftContactPhase));
        applyGroup(grpMap.sprint, 0, 0);
        if (hasBack) {
          applyGroup(grpMap.walkBack, wBack * locoScale, clipPhase(strideP, clips.walkBack.leftContactPhase));
        }
        if (hasStrafe) {
          applyGroup(grpMap.strafeL, wLeft * locoScale, clipPhase(strideP, clips.strafeL.leftContactPhase));
          applyGroup(grpMap.strafeR, wRight * locoScale, clipPhase(strideP, clips.strafeR.leftContactPhase));
        }

        if (p.controlledBy[i] === 0) {
          hudAnimStats.wIdle = 0;
          hudAnimStats.wWalk = walkW;
          hudAnimStats.wJog = jogW;
          hudAnimStats.wSprint = 0;
        }
      } else {
        computeLocoWeights(spd, sprintMax, tuning.player, _targetW);
        const curW = smoothedLoco[i];
        smoothWeights(curW, _targetW, isPaused ? 0 : renderDt, blendTau, curW);
        const locoScale = Math.max(0, 1 - actionLayer.getPlayerActionWeight(i));

        applyGroup(grpMap.idle, curW.idle * locoScale, idleTimes[i]);
        applyGroup(grpMap.walk, curW.walk * locoScale, clipPhase(strideP, clips.walk.leftContactPhase));
        applyGroup(grpMap.jog, curW.jog * locoScale, clipPhase(strideP, clips.jog.leftContactPhase));
        applyGroup(grpMap.sprint, curW.sprint * locoScale, clipPhase(strideP, clips.sprint.leftContactPhase));
        applyGroup(grpMap.walkBack, 0, 0);
        applyGroup(grpMap.strafeL, 0, 0);
        applyGroup(grpMap.strafeR, 0, 0);

        if (p.controlledBy[i] === 0) {
          hudAnimStats.wIdle = curW.idle;
          hudAnimStats.wWalk = curW.walk;
          hudAnimStats.wJog = curW.jog;
          hudAnimStats.wSprint = curW.sprint;
        }
      }
    }
  }

  // Post-animation additive procedural lean & head/neck look-at toward the ball
  // (later phases can aim lookAt at pass target)
  const afterAnimObs = scene.onAfterAnimationsObservable.add(() => {
    if (!latestState) return;
    const p = latestState.players;
    const animCfg = tuning.anim;
    const dt = latestPaused ? 0 : latestDt;

    _ballTarget.x = latestState.ball.pos[0];
    _ballTarget.y = latestState.ball.pos[1];
    _ballTarget.z = latestState.ball.pos[2];

    for (let i = 0; i < count; i++) {
      const inst = instances[i];
      const isTurn = p.locoState[i] === LOCO_STATES.TURN;
      computeLean(
        p.accelLong[i],
        p.headingRate[i],
        p.speed[i],
        animCfg,
        leanStates[i],
        dt,
        isTurn,
        _leanOut
      );
      const actW = actionLayer.getPlayerActionWeight(i);
      const actPose = actionLayer.getPlayerPose(i);
      const leanScale = 1 - 0.5 * actW;
      const pitch = _leanOut.pitch * pitchMult * leanScale;
      const roll = _leanOut.roll * rollMult * leanScale;

      if (p.controlledBy[i] === 0) {
        hudAnimStats.leanPitch = pitch;
        hudAnimStats.leanRoll = roll;
      }

      actionLayer.applyPostAnim(i, inst);

      // Split additive lean across spine (40%) and chest (60%)
      const spine = inst.bones.spine;
      const chest = inst.bones.chest;
      if (spine && spine.rotationQuaternion) {
        Quaternion.RotationYawPitchRollToRef(0, pitch * 0.4, -roll * 0.4, _qAdd);
        spine.rotationQuaternion.multiplyInPlace(_qAdd);
      }
      if (chest && chest.rotationQuaternion) {
        Quaternion.RotationYawPitchRollToRef(0, pitch * 0.6, -roll * 0.6, _qAdd);
        chest.rotationQuaternion.multiplyInPlace(_qAdd);
      }

      const disableLookAtForHeader =
        actPose &&
        actPose.clipKind === ACTION_CLIPS.HEADER &&
        (actPose.phase === 'rise' || actPose.phase === 'fall') &&
        Math.abs(p.jumpVy[i]) < 1.5;

      if (lookAtEnabled && !disableLookAtForHeader) {
        _bodyPos.x = p.pos[i * 3];
        _bodyPos.y = p.pos[i * 3 + 1];
        _bodyPos.z = p.pos[i * 3 + 2];
        computeLookAt(
          p.rotY[i],
          _bodyPos,
          _ballTarget,
          {
            ...animCfg,
            lookAtMaxYawDeg,
            lookAtMaxPitchDeg,
          },
          lookStates[i],
          dt,
          _lookOut
        );

        const neck = inst.bones.neck;
        const head = inst.bones.head;
        if (neck && neck.rotationQuaternion) {
          Quaternion.RotationYawPitchRollToRef(_lookOut.neckYaw, _lookOut.neckPitch, 0, _qAdd);
          neck.rotationQuaternion.multiplyInPlace(_qAdd);
        }
        if (head && head.rotationQuaternion) {
          Quaternion.RotationYawPitchRollToRef(_lookOut.headYaw, _lookOut.headPitch, 0, _qAdd);
          head.rotationQuaternion.multiplyInPlace(_qAdd);
        }
      }
    }
  });

  void _axisRight;
  void _axisUp;
  void _axisFwd;

  return {
    update,
    actionLayer,
    getHudStats: () => hudAnimStats,
    setBlendTau: (/** @type {number} */ v) => { blendTau = v; },
    setPitchMult: (/** @type {number} */ v) => { pitchMult = v; },
    setRollMult: (/** @type {number} */ v) => { rollMult = v; },
    setLookAtEnabled: (/** @type {boolean} */ v) => { lookAtEnabled = v; },
    setLookAtMaxYawDeg: (/** @type {number} */ v) => { lookAtMaxYawDeg = v; },
    setLookAtMaxPitchDeg: (/** @type {number} */ v) => { lookAtMaxPitchDeg = v; },
    setAnimateAll22: (/** @type {boolean} */ v) => { animateAll22 = v; },
    dispose() {
      scene.onAfterAnimationsObservable.remove(afterAnimObs);
    },
  };
}
