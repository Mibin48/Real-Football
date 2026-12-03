// @ts-check
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { EVENT_TYPES, TOUCH_TYPES } from '../sim/events.js';
import { evaluateTouchDistance } from '../sim/dribbleMath.js';

const FLASH_POOL_SIZE = 12;
const FLASH_LIFE_S = 0.45;

/**
 * Render possessor highlight ring, touch flashes, carry point marker, and possessor-ball line.
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createPossessionView(scene, tuning) {
  const possRingMat = new StandardMaterial('possRingMat', scene);
  possRingMat.diffuseColor = new Color3(0.2, 0.9, 1.0);
  possRingMat.emissiveColor = new Color3(0.1, 0.6, 0.8);
  possRingMat.alpha = 0.8;
  const possRing = CreateDisc('possessorRing', { radius: 0.85, tessellation: 24 }, scene);
  possRing.rotation.x = Math.PI / 2;
  possRing.material = possRingMat;
  possRing.position.y = 0.02;
  possRing.isVisible = false;

  const carryMat = new StandardMaterial('carryPointMat', scene);
  carryMat.diffuseColor = new Color3(0.95, 0.95, 0.3);
  carryMat.emissiveColor = new Color3(0.7, 0.7, 0.1);
  const carryMarker = CreateSphere('carryMarker', { diameter: 0.16, segments: 8 }, scene);
  carryMarker.material = carryMat;
  carryMarker.isVisible = false;

  const linkPts = [new Vector3(0, 0.1, 0), new Vector3(0, 0.1, 1)];
  const linkLine = CreateLines('possBallLink', { points: linkPts, updatable: true }, scene);
  linkLine.color = new Color3(0.2, 0.95, 1.0);
  linkLine.isVisible = false;

  // Color materials for touch flashes
  /** @type {Record<number, Color3>} */
  const flashColors = {
    [TOUCH_TYPES.DRIBBLE]: new Color3(1, 1, 1),
    [TOUCH_TYPES.TURN]: new Color3(1, 0.9, 0.2),
    [TOUCH_TYPES.TRAP]: new Color3(0.2, 1, 0.4),
    [TOUCH_TYPES.KNOCKON]: new Color3(1, 0.2, 0.2),
    [TOUCH_TYPES.DEFLECT]: new Color3(1, 0.55, 0.15),
    [TOUCH_TYPES.HOLD]: new Color3(0.3, 0.9, 1),
  };

  /** @type {Array<{ mesh: import('@babylonjs/core/Meshes/mesh.js').Mesh, mat: StandardMaterial, timer: number }>} */
  const flashes = new Array(FLASH_POOL_SIZE);
  for (let i = 0; i < FLASH_POOL_SIZE; i++) {
    const mat = new StandardMaterial(`touchFlashMat_${i}`, scene);
    mat.diffuseColor = new Color3(1, 1, 1);
    mat.emissiveColor = new Color3(0.8, 0.8, 0.8);
    mat.alpha = 0.85;
    const mesh = CreateDisc(`touchFlash_${i}`, { radius: 0.28, tessellation: 16 }, scene);
    mesh.rotation.x = Math.PI / 2;
    mesh.material = mat;
    mesh.isVisible = false;
    flashes[i] = { mesh, mat, timer: 0 };
  }
  let nextFlash = 0;

  let markersVisible = true;
  let lineVisible = true;

  /**
   * Spawn a touch flash from a drained BALL_TOUCH event.
   * @param {import('../sim/events.js').SimEventSlot} slot
   * @param {import('../sim/state.js').MatchState} state
   */
  function onSimEvent(slot, state) {
    if (!markersVisible || slot.type !== EVENT_TYPES.BALL_TOUCH) return;
    const f = flashes[nextFlash];
    nextFlash = (nextFlash + 1) % FLASH_POOL_SIZE;
    f.timer = FLASH_LIFE_S;
    f.mesh.position.set(state.ball.pos[0], 0.03, state.ball.pos[2]);
    const col = flashColors[slot.b] ?? flashColors[TOUCH_TYPES.DRIBBLE];
    f.mat.diffuseColor.copyFrom(col);
    f.mat.emissiveColor.copyFrom(col);
    f.mat.alpha = 0.85;
    f.mesh.scaling.setAll(1);
    f.mesh.isVisible = true;
  }

  /**
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   * @param {number} renderDt
   */
  function update(state, alpha, renderDt) {
    const dt = Math.max(0, renderDt);
    for (let i = 0; i < FLASH_POOL_SIZE; i++) {
      const f = flashes[i];
      if (f.timer > 0) {
        f.timer -= dt;
        if (f.timer <= 0 || !markersVisible) {
          f.timer = 0;
          f.mesh.isVisible = false;
        } else {
          const frac = f.timer / FLASH_LIFE_S;
          f.mat.alpha = 0.85 * frac;
          f.mesh.scaling.setAll(1 + (1 - frac) * 0.7);
        }
      }
    }

    const poss = state.ball.possessor;
    if (!markersVisible || poss < 0 || poss >= state.players.count) {
      possRing.isVisible = false;
      carryMarker.isVisible = false;
      linkLine.isVisible = false;
      return;
    }

    const i3 = poss * 3;
    const p = state.players;
    const px = p.prevPos[i3] + (p.pos[i3] - p.prevPos[i3]) * alpha;
    const pz = p.prevPos[i3 + 2] + (p.pos[i3 + 2] - p.prevPos[i3 + 2]) * alpha;

    possRing.isVisible = true;
    possRing.position.set(px, 0.02, pz);

    const bx = state.ball.prevPos[0] + (state.ball.pos[0] - state.ball.prevPos[0]) * alpha;
    const bz = state.ball.prevPos[2] + (state.ball.pos[2] - state.ball.prevPos[2]) * alpha;

    const D = evaluateTouchDistance(p.speed[poss], tuning.ballControl.touchDistanceAnchors);
    const hx = Math.sin(p.heading[poss]);
    const hz = Math.cos(p.heading[poss]);
    carryMarker.isVisible = true;
    carryMarker.position.set(px + hx * D, 0.08, pz + hz * D);

    if (lineVisible) {
      linkPts[0].set(px, 0.1, pz);
      linkPts[1].set(bx, 0.1, bz);
      CreateLines('possBallLink', { points: linkPts, instance: linkLine });
      linkLine.isVisible = true;
    } else {
      linkLine.isVisible = false;
    }
  }

  return {
    onSimEvent,
    update,
    setMarkersVisible: (/** @type {boolean} */ v) => {
      markersVisible = v;
      if (!v) {
        possRing.isVisible = false;
        carryMarker.isVisible = false;
        linkLine.isVisible = false;
      }
    },
    setLineVisible: (/** @type {boolean} */ v) => {
      lineVisible = v;
    },
    dispose() {
      possRing.dispose();
      possRingMat.dispose();
      carryMarker.dispose();
      carryMat.dispose();
      linkLine.dispose();
      for (let i = 0; i < FLASH_POOL_SIZE; i++) {
        flashes[i].mesh.dispose();
        flashes[i].mat.dispose();
      }
    },
  };
}
