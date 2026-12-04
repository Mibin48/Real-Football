// @ts-check
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { getLastShotTelemetry } from '../sim/shooting.js';
import { goalXOfTeam } from '../sim/sides.js';

/**
 * Render goal-plane aim marker ring and optional goal-mouth grid overlay.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} geometry
 */
export function createShotView(scene, geometry) {
  const aimMat = new StandardMaterial('shotAimMat', scene);
  aimMat.diffuseColor = new Color3(0.2, 1.0, 0.3);
  aimMat.emissiveColor = new Color3(0.1, 0.9, 0.25);
  aimMat.alpha = 0.85;
  const aimRing = CreateTorus('shotAimRing', { diameter: 0.7, thickness: 0.06, tessellation: 20 }, scene);
  aimRing.rotation.z = Math.PI / 2;
  aimRing.material = aimMat;
  aimRing.isVisible = false;

  // Goal-mouth grid on +X goal plane
  const gx = geometry.halfLength;
  const hw = geometry.goalWidth * 0.5;
  const gh = geometry.goalHeight;
  const gridLines = [];
  const linePts = [
    new Vector3(gx, 0, -hw),
    new Vector3(gx, gh, -hw),
    new Vector3(gx, gh, hw),
    new Vector3(gx, 0, hw),
    new Vector3(gx, 0, -hw),
    new Vector3(gx, gh * 0.5, -hw),
    new Vector3(gx, gh * 0.5, hw),
    new Vector3(gx, 0, 0),
    new Vector3(gx, gh, 0),
  ];
  const goalGrid = CreateLines('shotGoalGrid', { points: linePts }, scene);
  goalGrid.color = new Color3(1.0, 0.9, 0.3);
  goalGrid.isVisible = false;
  gridLines.push(goalGrid);

  let showAim = true;
  let showGrid = false;

  /**
   * @param {import('../sim/state.js').MatchState} state
   */
  function update(state) {
    const tel = getLastShotTelemetry();
    const poss = state.ball.possessor;
    const controlled = poss >= 0 && state.players.controlledBy[poss] >= 0;
    if (showAim && controlled) {
      const team = state.players.team[poss];
      const goalX = goalXOfTeam(state, team, false, geometry);
      aimRing.position.set(goalX, tel.targetY, tel.targetZ);
      if (tel.onTarget === 1) {
        aimMat.diffuseColor.set(0.2, 1.0, 0.3);
        aimMat.emissiveColor.set(0.1, 0.9, 0.25);
      } else {
        aimMat.diffuseColor.set(1.0, 0.25, 0.2);
        aimMat.emissiveColor.set(0.9, 0.15, 0.1);
      }
      aimRing.isVisible = true;
    } else {
      aimRing.isVisible = false;
    }
    goalGrid.isVisible = showGrid;
  }

  /** @param {{ showAim?: boolean, showGrid?: boolean }} opts */
  function setOptions(opts) {
    if (typeof opts.showAim === 'boolean') showAim = opts.showAim;
    if (typeof opts.showGrid === 'boolean') showGrid = opts.showGrid;
  }

  return { update, setOptions };
}
