// @ts-check
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';

/**
 * Build placeholder outer ground and 4 low-poly stand tiers behind touchlines and goal lines.
 * Merged into static meshes and toggled cleanly by quality tier (`stadiumEnabled`).
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} pitchGeo
 */
export function buildStadiumView(scene, pitchGeo) {
  const outerMat = new StandardMaterial('stadiumOuterGroundMat', scene);
  outerMat.diffuseColor = new Color3(0.11, 0.14, 0.16);
  outerMat.specularColor = new Color3(0, 0, 0);

  const outerGround = CreateGround(
    'stadiumOuterGround',
    { width: pitchGeo.length * 3.5, height: pitchGeo.width * 3.5 },
    scene
  );
  outerGround.position.y = -0.05;
  outerGround.material = outerMat;

  const standMat = new StandardMaterial('stadiumStandMat', scene);
  standMat.diffuseColor = new Color3(0.32, 0.36, 0.42);
  standMat.specularColor = new Color3(0.05, 0.05, 0.05);

  const setback = 14;
  const standHeight = 8;
  const standDepth = 10;

  const northStand = CreateBox(
    'standNorth',
    { width: pitchGeo.length + 12, height: standHeight, depth: standDepth },
    scene
  );
  northStand.position.set(0, standHeight / 2, pitchGeo.halfWidth + setback + standDepth / 2);

  const southStand = CreateBox(
    'standSouth',
    { width: pitchGeo.length + 12, height: standHeight * 0.75, depth: standDepth },
    scene
  );
  southStand.position.set(0, (standHeight * 0.75) / 2, -(pitchGeo.halfWidth + setback + standDepth / 2));

  const westStand = CreateBox(
    'standWest',
    { width: standDepth, height: standHeight, depth: pitchGeo.width + 12 },
    scene
  );
  westStand.position.set(-(pitchGeo.halfLength + setback + standDepth / 2), standHeight / 2, 0);

  const eastStand = CreateBox(
    'standEast',
    { width: standDepth, height: standHeight, depth: pitchGeo.width + 12 },
    scene
  );
  eastStand.position.set(pitchGeo.halfLength + setback + standDepth / 2, standHeight / 2, 0);

  const mergedStands = Mesh.MergeMeshes(
    [northStand, southStand, westStand, eastStand],
    true,
    true
  );
  if (mergedStands) {
    mergedStands.name = 'stadiumStands';
    mergedStands.material = standMat;
    mergedStands.convertToFlatShadedMesh();
  }

  /**
   * @param {boolean} visible
   */
  function setVisible(visible) {
    outerGround.isVisible = visible;
    if (mergedStands) {
      mergedStands.isVisible = visible;
    }
  }

  return {
    setVisible,
  };
}
