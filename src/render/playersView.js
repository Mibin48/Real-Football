// @ts-check
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { ROLES } from '../sim/state.js';

const PLAYER_HEIGHT = 1.8;
const PLAYER_RADIUS = 0.3;
const PLAYER_HALF_HEIGHT = PLAYER_HEIGHT / 2;

/**
 * Render 22 player capsules with facing indicators (using 3 shared materials) and the ball.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/state.js').MatchState} initialState
 */
export function createPlayersView(scene, tuning, initialState) {
  const matTeamA = new StandardMaterial('teamAMat', scene);
  matTeamA.diffuseColor = new Color3(0.85, 0.18, 0.18);

  const matTeamB = new StandardMaterial('teamBMat', scene);
  matTeamB.diffuseColor = new Color3(0.18, 0.42, 0.9);

  const matGK = new StandardMaterial('gkMat', scene);
  matGK.diffuseColor = new Color3(0.95, 0.8, 0.15);

  const matBall = new StandardMaterial('ballMat', scene);
  matBall.diffuseColor = new Color3(0.98, 0.98, 0.98);
  matBall.emissiveColor = new Color3(0.15, 0.15, 0.15);

  const count = initialState.players.count;
  /** @type {import('@babylonjs/core/Meshes/mesh.js').Mesh[]} */
  const playerMeshes = new Array(count);

  for (let i = 0; i < count; i++) {
    const isGK = initialState.players.role[i] === ROLES.GK;
    const isTeamA = initialState.players.team[i] === 0;
    const mat = isGK ? matGK : isTeamA ? matTeamA : matTeamB;

    const capsule = CreateCapsule(
      `player_${i}`,
      { height: PLAYER_HEIGHT, radius: PLAYER_RADIUS, tessellation: 12 },
      scene
    );
    capsule.material = mat;

    const nose = CreateBox(
      `playerNose_${i}`,
      { width: 0.14, height: 0.14, depth: 0.34 },
      scene
    );
    nose.material = mat;
    nose.parent = capsule;
    nose.position.set(0, 0.42, PLAYER_RADIUS + 0.08);

    playerMeshes[i] = capsule;
  }

  const ballRadius = tuning.ball.radius;
  const ballMesh = CreateSphere(
    'ballMesh',
    { diameter: ballRadius * 2, segments: 20 },
    scene
  );
  ballMesh.material = matBall;

  let ballScale = 2.5;
  ballMesh.scaling.setAll(ballScale);

  /**
   * @param {number} scale
   */
  function setBallScale(scale) {
    ballScale = scale;
    ballMesh.scaling.setAll(scale);
  }

  /**
   * Interpolate player capsules and ball from prev -> current state.
   * Zero per-frame heap allocations.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   */
  function update(state, alpha) {
    const pos = state.players.pos;
    const prevPos = state.players.prevPos;
    const rotY = state.players.rotY;
    const prevRotY = state.players.prevRotY;

    for (let i = 0; i < count; i++) {
      const base = i * 3;
      const x = prevPos[base] + (pos[base] - prevPos[base]) * alpha;
      const y = prevPos[base + 1] + (pos[base + 1] - prevPos[base + 1]) * alpha;
      const z = prevPos[base + 2] + (pos[base + 2] - prevPos[base + 2]) * alpha;

      const mesh = playerMeshes[i];
      mesh.position.set(x, y + PLAYER_HALF_HEIGHT, z);

      let dRot = rotY[i] - prevRotY[i];
      if (dRot > Math.PI) dRot -= Math.PI * 2;
      else if (dRot < -Math.PI) dRot += Math.PI * 2;
      mesh.rotation.y = prevRotY[i] + dRot * alpha;
    }

    const bPos = state.ball.pos;
    const bPrev = state.ball.prevPos;
    const bx = bPrev[0] + (bPos[0] - bPrev[0]) * alpha;
    const by = bPrev[1] + (bPos[1] - bPrev[1]) * alpha;
    const bz = bPrev[2] + (bPos[2] - bPrev[2]) * alpha;
    ballMesh.position.set(bx, by + ballRadius * (ballScale - 1), bz);
  }

  function dispose() {
    for (let i = 0; i < count; i++) {
      playerMeshes[i].dispose();
    }
    ballMesh.dispose();
    matTeamA.dispose();
    matTeamB.dispose();
    matGK.dispose();
    matBall.dispose();
  }

  return {
    update,
    setBallScale,
    getBallScale: () => ballScale,
    getShadowCasters: () => [...playerMeshes, ballMesh],
    dispose,
  };
}
