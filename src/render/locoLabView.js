// @ts-check
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

const TRAIL_CAPACITY = 300;

/**
 * Locomotion Lab visual aids:
 * - 300-point controlled-player ground trail colored by speed (blue slow -> red sprint)
 * - Locomotion course near center: cones every 5 m up to 40 m, start line, gates at 10/20/30 m
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createLocoLabView(scene, tuning) {
  const elev = tuning.pitch.lineElevation + 0.015;

  // Trail ring buffer
  /** @type {Vector3[]} */
  const trailPoints = new Array(TRAIL_CAPACITY);
  /** @type {Color4[]} */
  const trailColors = new Array(TRAIL_CAPACITY);
  for (let i = 0; i < TRAIL_CAPACITY; i++) {
    trailPoints[i] = new Vector3(0, -10, 0);
    trailColors[i] = new Color4(0.2, 0.5, 1.0, 1.0);
  }
  const trailMesh = CreateLines(
    'locoLabTrail',
    { points: trailPoints, colors: trailColors, updatable: true },
    scene
  );
  let trailCount = 0;
  let showTrail = true;

  // Locomotion course static meshes (merged)
  const coneMat = new StandardMaterial('locoCourseConeMat', scene);
  coneMat.diffuseColor = new Color3(0.98, 0.52, 0.08);
  coneMat.emissiveColor = new Color3(0.2, 0.08, 0.01);

  /** @type {Mesh[]} */
  const courseMeshes = [];
  for (let x = 0; x <= 40; x += 5) {
    for (const zSide of [-2.2, 2.2]) {
      const cone = CreateCylinder(
        `locoCone_${x}_${zSide}`,
        { height: 0.55, diameterTop: 0.04, diameterBottom: 0.36, tessellation: 10 },
        scene
      );
      cone.position.set(x, 0.275, zSide);
      courseMeshes.push(cone);
    }
  }
  const mergedCones = Mesh.MergeMeshes(courseMeshes, true, true);
  if (mergedCones) {
    mergedCones.name = 'locoCourseCones';
    mergedCones.material = coneMat;
  }

  const gateMat = new StandardMaterial('locoCourseGateMat', scene);
  gateMat.diffuseColor = new Color3(0.2, 0.9, 0.95);
  gateMat.emissiveColor = new Color3(0.05, 0.3, 0.35);

  /** @type {Mesh[]} */
  const gateMeshes = [];
  for (const gx of [0, 10, 20, 30]) {
    const bar = CreateGround(`locoGate_${gx}`, { width: 0.14, height: 4.4 }, scene);
    bar.position.set(gx, elev, 0);
    gateMeshes.push(bar);
  }
  const mergedGates = Mesh.MergeMeshes(gateMeshes, true, true);
  if (mergedGates) {
    mergedGates.name = 'locoCourseGates';
    mergedGates.material = gateMat;
  }

  let showCourse = true;

  function clearTrail() {
    trailCount = 0;
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      trailPoints[i].set(0, -10, 0);
    }
    CreateLines('locoLabTrail', { points: trailPoints, colors: trailColors, instance: trailMesh });
  }

  /**
   * Update controlled player trail once per render frame (zero allocation).
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   */
  function update(state, alpha) {
    let ctrlIdx = -1;
    for (let i = 0; i < state.players.count; i++) {
      if (state.players.controlledBy[i] === 0) {
        ctrlIdx = i;
        break;
      }
    }

    trailMesh.isVisible = showTrail && trailCount > 1;
    if (ctrlIdx < 0) return;

    const spd = state.players.speed[ctrlIdx];
    if (spd < 0.05) return;

    const b = ctrlIdx * 3;
    const x = state.players.prevPos[b] + (state.players.pos[b] - state.players.prevPos[b]) * alpha;
    const z =
      state.players.prevPos[b + 2] + (state.players.pos[b + 2] - state.players.prevPos[b + 2]) * alpha;

    const t = Math.min(1, spd / tuning.player.sprintSpeedAtStat10);
    if (trailCount < TRAIL_CAPACITY) {
      trailPoints[trailCount].set(x, elev, z);
      trailColors[trailCount].set(t, 0.25, 1 - t, 1);
      for (let i = trailCount + 1; i < TRAIL_CAPACITY; i++) {
        trailPoints[i].set(x, elev, z);
        trailColors[i].set(t, 0.25, 1 - t, 1);
      }
      trailCount++;
    } else {
      for (let i = 0; i < TRAIL_CAPACITY - 1; i++) {
        trailPoints[i].copyFrom(trailPoints[i + 1]);
        trailColors[i].copyFrom(trailColors[i + 1]);
      }
      trailPoints[TRAIL_CAPACITY - 1].set(x, elev, z);
      trailColors[TRAIL_CAPACITY - 1].set(t, 0.25, 1 - t, 1);
    }
    if (showTrail) {
      CreateLines('locoLabTrail', {
        points: trailPoints,
        colors: trailColors,
        instance: trailMesh,
      });
    }
  }

  return {
    update,
    clearTrail,
    setShowTrail(/** @type {boolean} */ v) {
      showTrail = v;
      trailMesh.isVisible = v && trailCount > 1;
    },
    setShowCourse(/** @type {boolean} */ v) {
      showCourse = v;
      if (mergedCones) mergedCones.isVisible = v;
      if (mergedGates) mergedGates.isVisible = v;
    },
    getShowCourse: () => showCourse,
    getShowTrail: () => showTrail,
  };
}
