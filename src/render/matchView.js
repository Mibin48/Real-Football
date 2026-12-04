// @ts-check
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { RESTART_KINDS } from '../sim/state.js';
import { attackSign } from '../sim/sides.js';

/**
 * Render match-rules debug visuals: restart spot ring, exclusion ring, offside line.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function createMatchView(scene, geometry) {
  let visible = true;

  const spotMat = new StandardMaterial('matchSpotMat', scene);
  spotMat.emissiveColor = new Color3(0.2, 0.9, 1.0);
  const spotRing = MeshBuilder.CreateTorus('matchSpotRing', { diameter: 1.0, thickness: 0.06, tessellation: 24 }, scene);
  spotRing.material = spotMat;
  spotRing.isVisible = false;

  const exclMat = new StandardMaterial('matchExclMat', scene);
  exclMat.emissiveColor = new Color3(1.0, 0.75, 0.1);
  exclMat.alpha = 0.5;
  const exclRing = MeshBuilder.CreateTorus('matchExclRing', { diameter: 18.3, thickness: 0.08, tessellation: 48 }, scene);
  exclRing.material = exclMat;
  exclRing.isVisible = false;

  const offMat = new StandardMaterial('matchOffsideMat', scene);
  offMat.emissiveColor = new Color3(1.0, 0.15, 0.25);
  offMat.alpha = 0.7;
  const offLine = MeshBuilder.CreateBox('matchOffsideLine', { width: 0.08, height: 0.02, depth: geometry.width }, scene);
  offLine.material = offMat;
  offLine.isVisible = false;

  /**
   * @param {import('../sim/state.js').MatchState} state
   */
  function update(state) {
    const m = state.match;
    if (!visible || !m || m.enabled !== 1) {
      spotRing.isVisible = false;
      exclRing.isVisible = false;
      offLine.isVisible = false;
      return;
    }

    if (m.deadBall === 1 && m.restartKind !== RESTART_KINDS.NONE) {
      spotRing.isVisible = true;
      spotRing.position.set(m.restartX, 0.03, m.restartZ);
      if (m.restartKind === RESTART_KINDS.FREE_KICK) {
        exclRing.isVisible = true;
        exclRing.position.set(m.restartX, 0.03, m.restartZ);
        exclRing.scaling.setAll(1);
      } else if (m.restartKind === RESTART_KINDS.THROW_IN) {
        exclRing.isVisible = true;
        exclRing.position.set(m.restartX, 0.03, m.restartZ);
        exclRing.scaling.setAll(4.0 / 18.3);
      } else {
        exclRing.isVisible = false;
      }
    } else {
      spotRing.isVisible = false;
      exclRing.isVisible = false;
    }

    if (m.offside.active === 1) {
      const sign = attackSign(state, m.offside.team);
      offLine.isVisible = true;
      offLine.position.set(m.offside.secondLastU * sign, 0.025, 0);
    } else {
      offLine.isVisible = false;
    }
  }

  return {
    update,
    setVisible: (/** @type {boolean} */ v) => { visible = v; },
    dispose() {
      spotRing.dispose();
      exclRing.dispose();
      offLine.dispose();
      spotMat.dispose();
      exclMat.dispose();
      offMat.dispose();
    },
  };
}
