// @ts-check
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { TACKLE_STATES } from '../sim/state.js';
import { EVENT_TYPES } from '../sim/events.js';

/**
 * Create debug visualizers for defending: tackle reach cone, slide capsule hitbox, foul X marker, card quad.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createDefendView(scene, tuning) {
  let visible = true;

  const coneMat = new StandardMaterial('defendConeMat', scene);
  coneMat.diffuseColor = new Color3(0.2, 0.9, 0.3);
  coneMat.emissiveColor = new Color3(0.1, 0.45, 0.15);
  coneMat.alpha = 0.28;
  coneMat.backFaceCulling = false;

  const coneMesh = MeshBuilder.CreateDisc(
    'defendCone',
    {
      radius: tuning.defending.stand.reach,
      arc: (tuning.defending.stand.coneDeg * 2) / 360,
      tessellation: 16,
    },
    scene
  );
  coneMesh.rotation.x = Math.PI / 2;
  coneMesh.material = coneMat;
  coneMesh.isVisible = false;

  const slideMat = new StandardMaterial('slideHitboxMat', scene);
  slideMat.diffuseColor = new Color3(0.2, 0.7, 1.0);
  slideMat.emissiveColor = new Color3(0.1, 0.35, 0.6);
  slideMat.alpha = 0.35;

  const slideBox = MeshBuilder.CreateCapsule(
    'slideHitbox',
    {
      radius: tuning.defending.slide.width * 0.5,
      height: tuning.defending.slide.length + tuning.defending.slide.width,
    },
    scene
  );
  slideBox.rotation.x = Math.PI / 2;
  slideBox.material = slideMat;
  slideBox.isVisible = false;

  const foulMat = new StandardMaterial('foulMarkerMat', scene);
  foulMat.diffuseColor = new Color3(0.95, 0.15, 0.15);
  foulMat.emissiveColor = new Color3(0.7, 0.05, 0.05);
  const foulMarker = MeshBuilder.CreateBox('foulMarker', { width: 0.9, height: 0.04, depth: 0.2 }, scene);
  const foulMarker2 = MeshBuilder.CreateBox('foulMarker2', { width: 0.9, height: 0.04, depth: 0.2 }, scene);
  foulMarker2.parent = foulMarker;
  foulMarker2.rotation.y = Math.PI / 2;
  foulMarker.rotation.y = Math.PI / 4;
  foulMarker.material = foulMat;
  foulMarker2.material = foulMat;
  foulMarker.isVisible = false;

  const cardMat = new StandardMaterial('cardQuadMat', scene);
  cardMat.emissiveColor = new Color3(0.95, 0.85, 0.1);
  const cardQuad = MeshBuilder.CreatePlane('cardQuad', { width: 0.25, height: 0.35 }, scene);
  cardQuad.material = cardMat;
  cardQuad.isVisible = false;

  let foulTimer = 0;
  let cardTimer = 0;
  let cardPlayer = -1;

  /**
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} renderDt
   */
  function update(state, renderDt) {
    if (!visible) {
      coneMesh.isVisible = false;
      slideBox.isVisible = false;
      foulMarker.isVisible = false;
      cardQuad.isVisible = false;
      return;
    }

    const p = state.players;
    const evItems = state.events.items;
    const evCount = state.events.count;
    for (let e = 0; e < evCount; e++) {
      const ev = evItems[e];
      if (ev.type === EVENT_TYPES.FOUL_CALLED) {
        foulTimer = 1.5;
        foulMarker.position.set(ev.c, 0.03, ev.d);
      } else if (ev.type === EVENT_TYPES.CARD) {
        cardTimer = 2.0;
        cardPlayer = ev.i;
        if (ev.a >= 2) {
          cardMat.emissiveColor.set(0.95, 0.12, 0.12);
        } else {
          cardMat.emissiveColor.set(0.95, 0.85, 0.1);
        }
      }
    }

    if (foulTimer > 0) {
      foulTimer = Math.max(0, foulTimer - renderDt);
      foulMarker.isVisible = foulTimer > 0;
    } else {
      foulMarker.isVisible = false;
    }

    if (cardTimer > 0 && cardPlayer >= 0) {
      cardTimer = Math.max(0, cardTimer - renderDt);
      cardQuad.isVisible = cardTimer > 0;
      cardQuad.position.set(p.pos[cardPlayer * 3], 2.2, p.pos[cardPlayer * 3 + 2]);
    } else {
      cardQuad.isVisible = false;
    }

    // Controlled defender cone & slide hitbox
    let ctrlIdx = -1;
    for (let i = 0; i < p.count; i++) {
      if (p.controlledBy[i] === 0) {
        ctrlIdx = i;
        break;
      }
    }
    if (ctrlIdx < 0) {
      coneMesh.isVisible = false;
      slideBox.isVisible = false;
      return;
    }

    const ts = p.tackleState[ctrlIdx];
    const showCone =
      state.inputs.jockey[0] === 1 ||
      ts === TACKLE_STATES.WINDUP ||
      ts === TACKLE_STATES.ACTIVE;
    if (showCone) {
      coneMesh.isVisible = true;
      coneMesh.position.set(p.pos[ctrlIdx * 3], 0.04, p.pos[ctrlIdx * 3 + 2]);
      coneMesh.rotation.y = p.rotY[ctrlIdx] - Math.PI / 2 + (tuning.defendingRad.standCone);
      if (ts === TACKLE_STATES.ACTIVE) {
        coneMat.diffuseColor.set(1.0, 0.55, 0.1);
        coneMat.emissiveColor.set(0.6, 0.25, 0.05);
      } else {
        coneMat.diffuseColor.set(0.2, 0.9, 0.3);
        coneMat.emissiveColor.set(0.1, 0.45, 0.15);
      }
    } else {
      coneMesh.isVisible = false;
    }

    if (ts === TACKLE_STATES.SLIDE) {
      slideBox.isVisible = true;
      const halfLen = tuning.defending.slide.length * 0.5;
      slideBox.position.set(
        p.pos[ctrlIdx * 3] + p.slideDirX[ctrlIdx] * halfLen,
        0.25,
        p.pos[ctrlIdx * 3 + 2] + p.slideDirZ[ctrlIdx] * halfLen
      );
      slideBox.rotation.y = Math.atan2(p.slideDirX[ctrlIdx], p.slideDirZ[ctrlIdx]);
    } else {
      slideBox.isVisible = false;
    }
  }

  return {
    update,
    setVisible: (/** @type {boolean} */ v) => { visible = v; },
    dispose() {
      coneMesh.dispose();
      slideBox.dispose();
      foulMarker.dispose();
      cardQuad.dispose();
      coneMat.dispose();
      slideMat.dispose();
      foulMat.dispose();
      cardMat.dispose();
    },
  };
}
