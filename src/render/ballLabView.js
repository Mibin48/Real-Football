// @ts-check
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { EVENT_TYPES } from '../sim/events.js';

const TRAIL_CAPACITY = 600;
const BOUNCE_POOL_SIZE = 32;

/**
 * Visual aids for the Ball Lab:
 * (a) 600-point speed-colored trajectory trail
 * (b) 32-disc bounce marker pool driven by eventLog fan-out
 * (c) Aim line along kick azimuth with 10/20/30 m distance rings
 * (d) Velocity and spin arrows at the ball
 * Zero per-frame heap allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
export function createBallLabView(scene, tuning) {
  const elev = tuning.pitch.lineElevation + 0.01;

  // (a) Trajectory trail (preallocated 600 points + colors)
  /** @type {Vector3[]} */
  const trailPoints = new Array(TRAIL_CAPACITY);
  /** @type {Color4[]} */
  const trailColors = new Array(TRAIL_CAPACITY);
  for (let i = 0; i < TRAIL_CAPACITY; i++) {
    trailPoints[i] = new Vector3(0, tuning.ball.radius, 0);
    trailColors[i] = new Color4(0.2, 0.9, 1.0, 1.0);
  }
  const trailMesh = CreateLines(
    'ballLabTrail',
    { points: trailPoints, colors: trailColors, updatable: true },
    scene
  );
  let trailCount = 0;
  let showTrail = true;

  // (b) Bounce markers pool (32 discs)
  const bounceMat = new StandardMaterial('ballLabBounceMat', scene);
  bounceMat.diffuseColor = new Color3(1.0, 0.45, 0.1);
  bounceMat.emissiveColor = new Color3(0.4, 0.15, 0.02);
  /** @type {import('@babylonjs/core/Meshes/mesh.js').Mesh[]} */
  const bounceDiscs = new Array(BOUNCE_POOL_SIZE);
  for (let i = 0; i < BOUNCE_POOL_SIZE; i++) {
    const disc = CreateDisc(
      `bounceMarker_${i}`,
      { radius: 0.25, tessellation: 16 },
      scene
    );
    disc.rotation.x = Math.PI / 2;
    disc.material = bounceMat;
    disc.isVisible = false;
    bounceDiscs[i] = disc;
  }
  let bounceCursor = 0;
  let showBounces = true;

  // (c) Aim line + 10/20/30m distance rings
  /** @type {Vector3[]} */
  const aimPoints = [new Vector3(0, elev, 0), new Vector3(35, elev, 0)];
  const aimMesh = CreateLines(
    'ballLabAimLine',
    { points: aimPoints, updatable: true },
    scene
  );
  aimMesh.color = new Color3(1.0, 0.92, 0.2);

  const ringRadii = [10, 20, 30];
  const ringSegs = 32;
  /** @type {import('@babylonjs/core/Meshes/linesMesh.js').LinesMesh[]} */
  const aimRings = [];
  for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
    const rad = ringRadii[rIdx];
    /** @type {Vector3[]} */
    const pts = [];
    for (let s = 0; s <= ringSegs; s++) {
      const a = (s / ringSegs) * Math.PI * 2;
      pts.push(new Vector3(Math.cos(a) * rad, elev, Math.sin(a) * rad));
    }
    const ring = CreateLines(`aimRing_${rad}`, { points: pts }, scene);
    ring.color = new Color3(0.95, 0.85, 0.25);
    aimRings.push(ring);
  }
  let showAim = true;

  // (d) Velocity and spin arrows
  const velPoints = [new Vector3(0, 0, 0), new Vector3(0, 0, 0)];
  const velArrow = CreateLines(
    'ballVelArrow',
    { points: velPoints, updatable: true },
    scene
  );
  velArrow.color = new Color3(0.2, 1.0, 0.4);

  const spinPoints = [new Vector3(0, 0, 0), new Vector3(0, 0, 0)];
  const spinArrow = CreateLines(
    'ballSpinArrow',
    { points: spinPoints, updatable: true },
    scene
  );
  spinArrow.color = new Color3(1.0, 0.2, 0.85);
  let showVectors = true;

  function clearTrailAndBounces() {
    trailCount = 0;
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      trailPoints[i].set(0, -10, 0);
    }
    CreateLines('ballLabTrail', { points: trailPoints, colors: trailColors, instance: trailMesh });
    for (let i = 0; i < BOUNCE_POOL_SIZE; i++) {
      bounceDiscs[i].isVisible = false;
    }
    bounceCursor = 0;
  }

  /**
   * Handle sim event fanned out from eventLog.js (no second drainEvents call).
   * @param {import('../sim/events.js').SimEventSlot} slot
   */
  function onSimEvent(slot) {
    if (slot.type === EVENT_TYPES.BALL_KICKED) {
      clearTrailAndBounces();
    } else if (slot.type === EVENT_TYPES.BALL_BOUNCED) {
      const disc = bounceDiscs[bounceCursor];
      disc.position.set(slot.c, elev, slot.d);
      disc.isVisible = showBounces;
      bounceCursor = (bounceCursor + 1) % BOUNCE_POOL_SIZE;
    }
  }

  /**
   * Update trail, aim line/rings, and velocity/spin arrows (zero allocation).
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} azimuthDeg
   * @param {number} alpha
   */
  function update(state, azimuthDeg, alpha) {
    const b = state.ball;
    const bx = b.prevPos[0] + (b.pos[0] - b.prevPos[0]) * alpha;
    const by = b.prevPos[1] + (b.pos[1] - b.prevPos[1]) * alpha;
    const bz = b.prevPos[2] + (b.pos[2] - b.prevPos[2]) * alpha;
    const speed = Math.hypot(b.vel[0], b.vel[1], b.vel[2]);

    // (a) Update trail when ball is moving
    trailMesh.isVisible = showTrail && trailCount > 1;
    if (b.sleeping === 0 && speed > 0.05) {
      if (trailCount < TRAIL_CAPACITY) {
        trailPoints[trailCount].set(bx, by, bz);
        const t = Math.min(1, speed / 35);
        trailColors[trailCount].set(t, 1 - t * 0.5, 1 - t, 1);
        for (let i = trailCount + 1; i < TRAIL_CAPACITY; i++) {
          trailPoints[i].set(bx, by, bz);
          trailColors[i].set(t, 1 - t * 0.5, 1 - t, 1);
        }
        trailCount++;
      } else {
        for (let i = 0; i < TRAIL_CAPACITY - 1; i++) {
          trailPoints[i].copyFrom(trailPoints[i + 1]);
          trailColors[i].copyFrom(trailColors[i + 1]);
        }
        const t = Math.min(1, speed / 35);
        trailPoints[TRAIL_CAPACITY - 1].set(bx, by, bz);
        trailColors[TRAIL_CAPACITY - 1].set(t, 1 - t * 0.5, 1 - t, 1);
      }
      if (showTrail) {
        CreateLines('ballLabTrail', {
          points: trailPoints,
          colors: trailColors,
          instance: trailMesh,
        });
      }
    }

    // (c) Aim line & rings
    aimMesh.isVisible = showAim;
    for (let i = 0; i < aimRings.length; i++) {
      aimRings[i].isVisible = showAim;
      aimRings[i].position.set(bx, 0, bz);
    }
    if (showAim) {
      const azRad = (azimuthDeg * Math.PI) / 180;
      aimPoints[0].set(bx, elev, bz);
      aimPoints[1].set(bx + Math.cos(azRad) * 35, elev, bz + Math.sin(azRad) * 35);
      CreateLines('ballLabAimLine', { points: aimPoints, instance: aimMesh });
    }

    // (d) Velocity & spin arrows
    velArrow.isVisible = showVectors && speed > 0.1;
    spinArrow.isVisible = showVectors && Math.hypot(b.angVel[0], b.angVel[1], b.angVel[2]) > 0.1;
    if (velArrow.isVisible) {
      velPoints[0].set(bx, by, bz);
      velPoints[1].set(bx + b.vel[0] * 0.12, by + b.vel[1] * 0.12, bz + b.vel[2] * 0.12);
      CreateLines('ballVelArrow', { points: velPoints, instance: velArrow });
    }
    if (spinArrow.isVisible) {
      spinPoints[0].set(bx, by, bz);
      spinPoints[1].set(
        bx + b.angVel[0] * 0.04,
        by + b.angVel[1] * 0.04,
        bz + b.angVel[2] * 0.04
      );
      CreateLines('ballSpinArrow', { points: spinPoints, instance: spinArrow });
    }
  }

  return {
    onSimEvent,
    update,
    clearTrailAndBounces,
    setShowTrail(/** @type {boolean} */ v) {
      showTrail = v;
      trailMesh.isVisible = v && trailCount > 1;
    },
    setShowBounces(/** @type {boolean} */ v) {
      showBounces = v;
      if (!v) {
        for (let i = 0; i < BOUNCE_POOL_SIZE; i++) {
          bounceDiscs[i].isVisible = false;
        }
      }
    },
    setShowAim(/** @type {boolean} */ v) {
      showAim = v;
    },
    setShowVectors(/** @type {boolean} */ v) {
      showVectors = v;
    },
  };
}
