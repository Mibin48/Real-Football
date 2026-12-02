// @ts-check
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color4 } from '@babylonjs/core/Maths/math.color.js';

/**
 * Create Babylon.js Engine, Scene, broadcast camera (with optional orbit toggle), and lights.
 * @param {HTMLCanvasElement} canvas
 * @param {import('../config/loadTuning.js').TuningConfig} tuning
 */
export function createGameScene(canvas, tuning) {
  const engine = new Engine(canvas, true, {
    preserveDrawingBuffer: true,
    stencil: true,
  }, true);

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.08, 0.11, 0.15, 1.0);

  const cameraPos = new Vector3(0, tuning.camera.height, -tuning.camera.distance);
  const camera = new ArcRotateCamera(
    'broadcastCamera',
    -Math.PI / 2,
    Math.PI / 3,
    tuning.camera.distance,
    Vector3.Zero(),
    scene
  );
  camera.setPosition(cameraPos);
  camera.setTarget(Vector3.Zero());
  camera.fov = tuning.camera.fov;
  camera.minZ = 0.5;
  camera.maxZ = 500;
  camera.lowerBetaLimit = 0.05;
  camera.upperBetaLimit = Math.PI / 2 - 0.02;
  camera.lowerRadiusLimit = 5;
  camera.upperRadiusLimit = 200;

  let orbitEnabled = false;

  /**
   * Enable or disable mouse orbit controls.
   * @param {boolean} enabled
   */
  function setOrbitEnabled(enabled) {
    orbitEnabled = enabled;
    if (enabled) {
      camera.attachControl(canvas, true);
    } else {
      camera.detachControl();
      camera.setPosition(new Vector3(0, tuning.camera.height, -tuning.camera.distance));
      camera.setTarget(Vector3.Zero());
    }
  }

  const hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 0.75;

  const dirLight = new DirectionalLight('dirLight', new Vector3(-0.35, -1, 0.45), scene);
  dirLight.intensity = 0.65;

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
    camera,
    setOrbitEnabled,
    isOrbitEnabled: () => orbitEnabled,
    dispose,
  };
}
