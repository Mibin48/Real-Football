// @ts-check
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { ACTION_STATES, PASS_TYPES, TASKS } from '../sim/state.js';
import { EVENT_TYPES } from '../sim/events.js';
import { computeCharge } from '../sim/passMath.js';
import { getLastKickTelemetry } from '../sim/passing.js';

/**
 * Render target assist ring, pass lane line, charge gauge, kick/one-touch flash,
 * receiver marker, and loft landing marker. Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createPassView(scene, tuning) {
  const targetMat = new StandardMaterial('passTargetMat', scene);
  targetMat.diffuseColor = new Color3(0.2, 1.0, 0.3);
  targetMat.emissiveColor = new Color3(0.1, 0.8, 0.2);
  targetMat.alpha = 0.8;
  const targetRing = CreateTorus('passTargetRing', { diameter: 1.5, thickness: 0.08, tessellation: 24 }, scene);
  targetRing.material = targetMat;
  targetRing.position.y = 0.04;
  targetRing.isVisible = false;

  const lanePts = [new Vector3(0, 0.08, 0), new Vector3(0, 0.08, 1)];
  const laneLine = CreateLines('passLaneLine', { points: lanePts, updatable: true }, scene);
  laneLine.color = new Color3(0.3, 0.95, 0.45);
  laneLine.isVisible = false;

  const chargeMat = new StandardMaterial('passChargeMat', scene);
  chargeMat.diffuseColor = new Color3(1, 1, 1);
  chargeMat.emissiveColor = new Color3(0.9, 0.9, 0.9);
  chargeMat.alpha = 0.85;
  const chargeRing = CreateTorus('passChargeRing', { diameter: 1.4, thickness: 0.07, tessellation: 24 }, scene);
  chargeRing.material = chargeMat;
  chargeRing.position.y = 0.05;
  chargeRing.isVisible = false;

  const flashMat = new StandardMaterial('passFlashMat', scene);
  flashMat.diffuseColor = new Color3(0.2, 0.5, 1.0);
  flashMat.emissiveColor = new Color3(0.2, 0.5, 1.0);
  flashMat.alpha = 0.85;
  const flashDisc = CreateDisc('passKickFlash', { radius: 0.4, tessellation: 18 }, scene);
  flashDisc.rotation.x = Math.PI / 2;
  flashDisc.material = flashMat;
  flashDisc.isVisible = false;

  const recvMat = new StandardMaterial('passRecvMat', scene);
  recvMat.diffuseColor = new Color3(0.2, 0.9, 1.0);
  recvMat.emissiveColor = new Color3(0.1, 0.7, 0.9);
  const recvMarker = CreateTorus('passRecvMarker', { diameter: 1.1, thickness: 0.06, tessellation: 18 }, scene);
  recvMarker.material = recvMat;
  recvMarker.position.y = 0.06;
  recvMarker.isVisible = false;

  const landMat = new StandardMaterial('passLandMat', scene);
  landMat.diffuseColor = new Color3(1.0, 0.7, 0.2);
  landMat.emissiveColor = new Color3(0.8, 0.5, 0.1);
  landMat.alpha = 0.75;
  const landMarker = CreateDisc('passLandMarker', { radius: 0.55, tessellation: 20 }, scene);
  landMarker.rotation.x = Math.PI / 2;
  landMarker.material = landMat;
  landMarker.isVisible = false;

  let flashTimer = 0;
  let landTimer = 0;
  let showRings = true;
  let showLines = true;
  let showLanding = true;

  /**
   * @param {import('../sim/events.js').SimEventSlot} slot
   * @param {import('../sim/state.js').MatchState} state
   */
  function onSimEvent(slot, state) {
    if (slot.type === EVENT_TYPES.PASS_KICKED) {
      flashTimer = 0.35;
      flashDisc.position.set(state.ball.pos[0], 0.035, state.ball.pos[2]);
      const isOneTouch = slot.i >= 0 && state.players.oneTouch[slot.i] === 1;
      if (isOneTouch) {
        flashMat.diffuseColor.set(0.2, 0.95, 1.0);
        flashMat.emissiveColor.set(0.2, 0.95, 1.0);
      } else {
        flashMat.diffuseColor.set(0.2, 0.5, 1.0);
        flashMat.emissiveColor.set(0.2, 0.5, 1.0);
      }
      flashMat.alpha = 0.85;
      flashDisc.isVisible = showRings;

      const t = slot.b;
      if (t === PASS_TYPES.LOFT || t === PASS_TYPES.CROSS || t === PASS_TYPES.THROUGH_LOFT) {
        const tel = getLastKickTelemetry();
        landMarker.position.set(tel.targetX, 0.03, tel.targetZ);
        landTimer = Math.max(0.5, tel.eta);
        landMarker.isVisible = showLanding;
      }
    }
  }

  /**
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   * @param {number} renderDt
   */
  function update(state, alpha, renderDt) {
    const dt = Math.max(0, renderDt);
    if (flashTimer > 0) {
      flashTimer -= dt;
      if (flashTimer <= 0 || !showRings) {
        flashTimer = 0;
        flashDisc.isVisible = false;
      } else {
        flashMat.alpha = 0.85 * (flashTimer / 0.35);
      }
    }
    if (landTimer > 0) {
      landTimer -= dt;
      if (landTimer <= 0 || !showLanding || state.ball.contact === 1) {
        landTimer = 0;
        landMarker.isVisible = false;
      }
    }

    const p = state.players;
    let ctrlIdx = -1;
    for (let i = 0; i < p.count; i++) {
      if (p.controlledBy[i] === 0) {
        ctrlIdx = i;
        break;
      }
    }

    // Target ring & lane line
    const poss = state.ball.possessor;
    const targetIdx = ctrlIdx >= 0 && poss === ctrlIdx ? p.assistTarget[ctrlIdx] : -1;
    if (showRings && targetIdx >= 0) {
      const t3 = targetIdx * 3;
      const tx = p.prevPos[t3] + (p.pos[t3] - p.prevPos[t3]) * alpha;
      const tz = p.prevPos[t3 + 2] + (p.pos[t3 + 2] - p.prevPos[t3 + 2]) * alpha;
      targetRing.position.set(tx, 0.04, tz);
      const open = getLastKickTelemetry().openness;
      if (open >= 0.7) {
        targetMat.diffuseColor.set(0.2, 1.0, 0.35);
        targetMat.emissiveColor.set(0.1, 0.75, 0.2);
      } else if (open >= 0.4) {
        targetMat.diffuseColor.set(1.0, 0.75, 0.15);
        targetMat.emissiveColor.set(0.8, 0.55, 0.1);
      } else {
        targetMat.diffuseColor.set(1.0, 0.25, 0.2);
        targetMat.emissiveColor.set(0.8, 0.15, 0.1);
      }
      targetRing.isVisible = true;

      if (showLines && ctrlIdx >= 0) {
        const c3 = ctrlIdx * 3;
        const px = p.prevPos[c3] + (p.pos[c3] - p.prevPos[c3]) * alpha;
        const pz = p.prevPos[c3 + 2] + (p.pos[c3 + 2] - p.prevPos[c3 + 2]) * alpha;
        lanePts[0].set(px, 0.08, pz);
        lanePts[1].set(tx, 0.08, tz);
        CreateLines('passLaneLine', { points: lanePts, instance: laneLine });
        laneLine.isVisible = true;
      } else {
        laneLine.isVisible = false;
      }
    } else {
      targetRing.isVisible = false;
      laneLine.isVisible = false;
    }

    // Charge gauge around controlled player while CHARGING
    if (showRings && ctrlIdx >= 0 && p.actionState[ctrlIdx] === ACTION_STATES.CHARGING) {
      const c = computeCharge(p.chargeTime[ctrlIdx], tuning.passing);
      const c3 = ctrlIdx * 3;
      const px = p.prevPos[c3] + (p.pos[c3] - p.prevPos[c3]) * alpha;
      const pz = p.prevPos[c3 + 2] + (p.pos[c3 + 2] - p.prevPos[c3 + 2]) * alpha;
      chargeRing.position.set(px, 0.05, pz);
      chargeRing.scaling.setAll(0.7 + c * 0.8);
      if (c > tuning.passing.overchargeAt) {
        chargeMat.diffuseColor.set(1.0, 0.2, 0.2);
        chargeMat.emissiveColor.set(0.9, 0.15, 0.15);
      } else if (c >= tuning.passing.drivenMinCharge) {
        chargeMat.diffuseColor.set(1.0, 0.85, 0.2);
        chargeMat.emissiveColor.set(0.85, 0.7, 0.1);
      } else {
        chargeMat.diffuseColor.set(1.0, 1.0, 1.0);
        chargeMat.emissiveColor.set(0.8, 0.8, 0.8);
      }
      chargeRing.isVisible = true;
    } else {
      chargeRing.isVisible = false;
    }

    // Receiver marker
    const recv = state.ball.intendedReceiver;
    if (showRings && recv >= 0 && recv < p.count && p.task[recv] === TASKS.RECEIVE) {
      const r3 = recv * 3;
      const rx = p.prevPos[r3] + (p.pos[r3] - p.prevPos[r3]) * alpha;
      const rz = p.prevPos[r3 + 2] + (p.pos[r3 + 2] - p.prevPos[r3 + 2]) * alpha;
      recvMarker.position.set(rx, 0.06, rz);
      recvMarker.isVisible = true;
    } else {
      recvMarker.isVisible = false;
    }
  }

  return {
    onSimEvent,
    update,
    setShowRings: (/** @type {boolean} */ v) => { showRings = v; },
    setShowLines: (/** @type {boolean} */ v) => { showLines = v; },
    setShowLanding: (/** @type {boolean} */ v) => { showLanding = v; },
    dispose() {
      targetRing.dispose();
      targetMat.dispose();
      laneLine.dispose();
      chargeRing.dispose();
      chargeMat.dispose();
      flashDisc.dispose();
      flashMat.dispose();
      recvMarker.dispose();
      recvMat.dispose();
      landMarker.dispose();
      landMat.dispose();
    },
  };
}
