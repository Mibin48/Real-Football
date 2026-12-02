// @ts-check
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color4 } from '@babylonjs/core/Maths/math.color.js';

/**
 * Create Babylon.js Engine, Scene, and lights.
 * Cameras are owned by cameraRig.js.
 * @param {HTMLCanvasElement} canvas
 */
export function createGameScene(canvas) {
  const engine = new Engine(
    canvas,
    true,
    {
      preserveDrawingBuffer: true,
      stencil: true,
    },
    true
  );

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.55, 0.74, 0.92, 1.0);

  const hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 0.72;

  const dirLight = new DirectionalLight('dirLight', new Vector3(-0.35, -1, 0.45), scene);
  dirLight.position = new Vector3(30, 60, -35);
  dirLight.intensity = 0.75;

  function onResize() {
    engine.resize();
  }
  window.addEventListener('resize', onResize);

  function dispose() {
    window.removeEventListener('resize', onResize);
    scene.dispose();
    engine.dispose();
  }

  return {
    engine,
    scene,
    hemiLight,
    dirLight,
    dispose,
  };
}
