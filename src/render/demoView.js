// @ts-check
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';

/**
 * Create the demo body visual sphere with interpolated rendering.
 * Temporary for Phase 0.1; will be deleted in later phases.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {{ visualRadius: number }} demoCfg
 */
export function createDemoView(scene, demoCfg) {
  const mat = new StandardMaterial('demoSphereMat', scene);
  mat.diffuseColor = new Color3(0.98, 0.72, 0.16);
  mat.emissiveColor = new Color3(0.18, 0.12, 0.02);

  const sphere = CreateSphere(
    'demoSphere',
    { diameter: demoCfg.visualRadius * 2, segments: 20 },
    scene
  );
  sphere.material = mat;
  sphere.position.y = demoCfg.visualRadius;

  /**
   * Update sphere position by interpolating prev and current sim positions.
   * Zero per-frame allocations.
   * @param {import('../sim/matchState.js').DemoBodyState} demoState
   * @param {number} alpha
   */
  function update(demoState, alpha) {
    const x = demoState.prevX + (demoState.x - demoState.prevX) * alpha;
    const z = demoState.prevZ + (demoState.z - demoState.prevZ) * alpha;
    sphere.position.x = x;
    sphere.position.z = z;
  }

  return {
    sphere,
    update,
  };
}
