// @ts-check
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { ROLES } from '../sim/state.js';

const PLAYER_HEIGHT = 1.8;
const PLAYER_RADIUS = 0.3;
const PLAYER_HALF_HEIGHT = PLAYER_HEIGHT / 2;

/**
 * Render 22 player capsules with facing indicators (3 shared materials),
 * plus controlled-player ground ring highlight, velocity-heading arrow, and body-facing arrow.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/state.js').MatchState} initialState
 */
export function createPlayersView(scene, initialState) {
  const matTeamA = new StandardMaterial('teamAMat', scene);
  matTeamA.diffuseColor = new Color3(0.85, 0.18, 0.18);

  const matTeamB = new StandardMaterial('teamBMat', scene);
  matTeamB.diffuseColor = new Color3(0.18, 0.42, 0.9);

  const matGK = new StandardMaterial('gkMat', scene);
  matGK.diffuseColor = new Color3(0.95, 0.8, 0.15);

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

  // Controlled-player bright ground ring highlight
  const ringMat = new StandardMaterial('ctrlRingMat', scene);
  ringMat.diffuseColor = new Color3(0.15, 1.0, 0.45);
  ringMat.emissiveColor = new Color3(0.1, 0.75, 0.3);
  ringMat.alpha = 0.75;
  const ctrlRing = CreateDisc(
    'controlledRing',
    { radius: 0.72, tessellation: 24 },
    scene
  );
  ctrlRing.rotation.x = Math.PI / 2;
  ctrlRing.material = ringMat;
  ctrlRing.position.y = 0.025;
  ctrlRing.isVisible = false;

  // Controlled-player velocity-heading arrow & thinner body-facing arrow
  const velArrowPts = [new Vector3(0, 0.12, 0), new Vector3(0, 0.12, 1)];
  const velArrow = CreateLines(
    'ctrlVelArrow',
    { points: velArrowPts, updatable: true },
    scene
  );
  velArrow.color = new Color3(0.2, 1.0, 0.4);
  velArrow.isVisible = false;

  const faceArrowPts = [new Vector3(0, 0.16, 0), new Vector3(0, 0.16, 1)];
  const faceArrow = CreateLines(
    'ctrlFaceArrow',
    { points: faceArrowPts, updatable: true },
    scene
  );
  faceArrow.color = new Color3(1.0, 0.85, 0.2);
  faceArrow.isVisible = false;

  /**
   * Interpolate player capsules and controlled-player indicators from prev -> current state.
   * Zero per-frame heap allocations.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   */
  function update(state, alpha) {
    const pos = state.players.pos;
    const prevPos = state.players.prevPos;
    const rotY = state.players.rotY;
    const prevRotY = state.players.prevRotY;

    let ctrlIdx = -1;
    let ctrlX = 0;
    let ctrlZ = 0;
    let ctrlRot = 0;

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
      const interpRot = prevRotY[i] + dRot * alpha;
      mesh.rotation.y = interpRot;

      if (state.players.controlledBy[i] === 0) {
        ctrlIdx = i;
        ctrlX = x;
        ctrlZ = z;
        ctrlRot = interpRot;
      }
    }

    if (ctrlIdx >= 0) {
      ctrlRing.isVisible = true;
      ctrlRing.position.x = ctrlX;
      ctrlRing.position.z = ctrlZ;

      const spd = state.players.speed[ctrlIdx];
      velArrow.isVisible = spd > 0.1;
      if (velArrow.isVisible) {
        const len = Math.max(0.6, spd * 0.28);
        const h = state.players.heading[ctrlIdx];
        velArrowPts[0].set(ctrlX, 0.12, ctrlZ);
        velArrowPts[1].set(ctrlX + Math.sin(h) * len, 0.12, ctrlZ + Math.cos(h) * len);
        CreateLines('ctrlVelArrow', { points: velArrowPts, instance: velArrow });
      }

      faceArrow.isVisible = true;
      faceArrowPts[0].set(ctrlX, 0.16, ctrlZ);
      faceArrowPts[1].set(
        ctrlX + Math.sin(ctrlRot) * 1.1,
        0.16,
        ctrlZ + Math.cos(ctrlRot) * 1.1
      );
      CreateLines('ctrlFaceArrow', { points: faceArrowPts, instance: faceArrow });
    } else {
      ctrlRing.isVisible = false;
      velArrow.isVisible = false;
      faceArrow.isVisible = false;
    }
  }

  function dispose() {
    for (let i = 0; i < count; i++) {
      playerMeshes[i].dispose();
    }
    ctrlRing.dispose();
    velArrow.dispose();
    faceArrow.dispose();
    ringMat.dispose();
    matTeamA.dispose();
    matTeamB.dispose();
    matGK.dispose();
  }

  return {
    update,
    setCapsulesVisible(/** @type {boolean} */ visible) {
      for (let i = 0; i < count; i++) {
        playerMeshes[i].setEnabled(visible);
      }
    },
    getShadowCasters: () => playerMeshes,
    dispose,
  };
}
