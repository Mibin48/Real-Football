// @ts-check
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { GK_STATES } from '../sim/state.js';
import { goalXOfTeam } from '../sim/sides.js';

const _gkIndices = [0, 11];

/**
 * Create goalkeeper debug visualizers: state ring, hands sphere during DIVE, predicted crossing marker.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function createGkView(scene, tuning, geometry) {
  let visible = true;

  /** @type {import('@babylonjs/core/Meshes/mesh.js').Mesh[]} */
  const rings = [];
  /** @type {StandardMaterial[]} */
  const ringMats = [];
  /** @type {import('@babylonjs/core/Meshes/mesh.js').Mesh[]} */
  const hands = [];
  const handMat = new StandardMaterial('gkHandMat', scene);
  handMat.diffuseColor = new Color3(0.1, 0.9, 0.9);
  handMat.emissiveColor = new Color3(0.05, 0.45, 0.45);
  handMat.alpha = 0.35;

  const crossMat = new StandardMaterial('gkCrossMat', scene);
  crossMat.emissiveColor = new Color3(1.0, 0.2, 0.8);
  const crossMarker = MeshBuilder.CreateSphere('gkCrossMarker', { diameter: 0.25 }, scene);
  crossMarker.material = crossMat;
  crossMarker.isVisible = false;

  for (let k = 0; k < 2; k++) {
    const rMat = new StandardMaterial(`gkRingMat_${k}`, scene);
    const ring = MeshBuilder.CreateTorus(`gkRing_${k}`, { diameter: 1.2, thickness: 0.06, tessellation: 24 }, scene);
    ring.material = rMat;
    ring.position.y = 0.03;
    rings.push(ring);
    ringMats.push(rMat);

    const h = MeshBuilder.CreateSphere(`gkHands_${k}`, { diameter: tuning.goalkeeper.dive.handsRadius * 2 }, scene);
    h.material = handMat;
    h.isVisible = false;
    hands.push(h);
  }

  /**
   * @param {import('../sim/state.js').MatchState} state
   */
  function update(state) {
    if (!visible) {
      for (let k = 0; k < 2; k++) {
        rings[k].isVisible = false;
        hands[k].isVisible = false;
      }
      crossMarker.isVisible = false;
      return;
    }

    const p = state.players;
    let showCross = false;

    for (let k = 0; k < 2; k++) {
      const gk = _gkIndices[k];
      const gks = p.gkState[gk];
      const gx = p.pos[gk * 3];
      const gz = p.pos[gk * 3 + 2];
      rings[k].isVisible = true;
      rings[k].position.set(gx, 0.03, gz);

      const mat = ringMats[k];
      if (gks === GK_STATES.RUSH) mat.emissiveColor.set(1.0, 0.55, 0.05);
      else if (gks === GK_STATES.CLOSE_DOWN) mat.emissiveColor.set(1.0, 0.9, 0.1);
      else if (gks === GK_STATES.REACT) mat.emissiveColor.set(0.1, 0.9, 0.95);
      else if (gks === GK_STATES.DIVE) mat.emissiveColor.set(0.95, 0.15, 0.15);
      else if (gks === GK_STATES.HOLD) mat.emissiveColor.set(0.15, 0.9, 0.25);
      else if (gks === GK_STATES.DISTRIBUTE || gks === GK_STATES.CLEAR) mat.emissiveColor.set(0.2, 0.4, 1.0);
      else mat.emissiveColor.set(0.9, 0.9, 0.9);

      if (gks === GK_STATES.DIVE) {
        hands[k].isVisible = true;
        const ext = Math.min(1, p.gkDiveTime[gk] / Math.max(0.01, tuning.goalkeeper.dive.extendSeconds));
        const hz = gz + p.gkDiveDirZ[gk] * tuning.goalkeeper.dive.reachH * p.gkReachMult[gk] * ext;
        const hy = Math.max(0.2, p.gkHandsY[gk] * ext + 0.9 * (1 - ext));
        hands[k].position.set(gx, hy, hz);
      } else {
        hands[k].isVisible = false;
      }

      if ((gks === GK_STATES.REACT || gks === GK_STATES.DIVE) && p.gkPlannedSave[gk] === 1) {
        const goalX = goalXOfTeam(state, p.team[gk], true, geometry);
        crossMarker.position.set(goalX, p.gkHandsY[gk], p.gkTargetZ[gk]);
        showCross = true;
      }
    }

    crossMarker.isVisible = showCross;
  }

  return {
    update,
    setVisible: (/** @type {boolean} */ v) => { visible = v; },
    dispose() {
      for (let k = 0; k < 2; k++) {
        rings[k].dispose();
        ringMats[k].dispose();
        hands[k].dispose();
      }
      handMat.dispose();
      crossMarker.dispose();
      crossMat.dispose();
    },
  };
}
