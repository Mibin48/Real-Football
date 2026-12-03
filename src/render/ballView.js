// @ts-check
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Quaternion } from '@babylonjs/core/Maths/math.vector.js';

/**
 * Create a high-contrast procedural panel texture so ball spin is unmistakable.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 */
function createBallPanelTexture(scene) {
  const size = 256;
  const tex = new DynamicTexture('ballPanelTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#111827';
  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const ch = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) {
        ctx.beginPath();
        ctx.arc(c * cw + cw * 0.5, r * ch + ch * 0.5, cw * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Equatorial orange band to make spin axis immediately readable
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, size * 0.46, size, size * 0.08);

  tex.update(true);
  return tex;
}

/**
 * Create the ball visual mesh with quaternion slerp interpolation and panel texture.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createBallView(scene, tuning) {
  const ballRadius = tuning.ball.radius;
  const matBall = new StandardMaterial('ballPanelMat', scene);
  matBall.diffuseTexture = createBallPanelTexture(scene);
  matBall.specularColor = new Color3(0.25, 0.25, 0.25);

  const ballMesh = CreateSphere(
    'ballMesh',
    { diameter: ballRadius * 2, segments: 24 },
    scene
  );
  ballMesh.material = matBall;

  const qPrev = new Quaternion(0, 0, 0, 1);
  const qCur = new Quaternion(0, 0, 0, 1);
  const qOut = new Quaternion(0, 0, 0, 1);
  ballMesh.rotationQuaternion = new Quaternion(0, 0, 0, 1);

  let ballScale = 1.3;
  ballMesh.scaling.setAll(ballScale);

  /**
   * @param {number} scale
   */
  function setBallScale(scale) {
    ballScale = scale;
    ballMesh.scaling.setAll(scale);
  }

  /**
   * Update ball position and orientation by interpolating prev -> current with alpha.
   * Zero per-frame heap allocations.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   */
  function update(state, alpha) {
    const b = state.ball;
    const bx = b.prevPos[0] + (b.pos[0] - b.prevPos[0]) * alpha;
    const by = b.prevPos[1] + (b.pos[1] - b.prevPos[1]) * alpha;
    const bz = b.prevPos[2] + (b.pos[2] - b.prevPos[2]) * alpha;
    ballMesh.position.set(bx, by + ballRadius * (ballScale - 1), bz);

    qPrev.set(b.prevQuat[0], b.prevQuat[1], b.prevQuat[2], b.prevQuat[3]);
    qCur.set(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);
    Quaternion.SlerpToRef(qPrev, qCur, alpha, qOut);
    if (ballMesh.rotationQuaternion) {
      ballMesh.rotationQuaternion.copyFrom(qOut);
    }
  }

  function dispose() {
    ballMesh.dispose();
    matBall.dispose();
  }

  return {
    update,
    setBallScale,
    getBallScale: () => ballScale,
    getMesh: () => ballMesh,
    dispose,
  };
}
