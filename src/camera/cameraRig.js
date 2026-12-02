// @ts-check
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import {
  stepSpring,
  stepSpringVec3,
  computeFocus,
  applyLeash,
  computeLookAhead,
  computeTargetDistance,
  clampTrackedBounds,
  cameraPositionFor,
} from './cameraMath.js';

/** @typedef {'broadcast' | 'dls' | 'debugOrbit'} CameraMode */

/**
 * Babylon camera rig: owns broadcast/DLS UniversalCamera and debugOrbit ArcRotateCamera.
 * Presentation only — reads sim state without mutating it. Zero per-frame allocations.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {HTMLCanvasElement} canvas
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} pitchGeo
 * @param {import('../sim/state.js').MatchState} initialState
 */
export function createCameraRig(scene, canvas, tuning, pitchGeo, initialState) {
  const camCfg = tuning.camera;

  const broadcastCam = new UniversalCamera(
    'broadcastCamera',
    new Vector3(0, 25, -38),
    scene
  );
  broadcastCam.minZ = 0.5;
  broadcastCam.maxZ = 500;

  const orbitCam = new ArcRotateCamera(
    'debugOrbitCamera',
    -Math.PI / 2,
    Math.PI / 3,
    camCfg.baseDistance,
    Vector3.Zero(),
    scene
  );
  orbitCam.minZ = 0.5;
  orbitCam.maxZ = 500;
  orbitCam.lowerBetaLimit = 0.05;
  orbitCam.upperBetaLimit = Math.PI / 2 - 0.02;
  orbitCam.lowerRadiusLimit = 5;
  orbitCam.upperRadiusLimit = 220;

  /** @type {CameraMode} */
  let mode = /** @type {CameraMode} */ (camCfg.mode || 'broadcast');

  // Preallocated scratch objects (zero per-frame heap allocations)
  const interpPlayers = {
    count: initialState.players.count,
    pos: new Float64Array(initialState.players.count * 3),
  };
  const ballPos = { x: 0, y: 0, z: 0 };
  const ballVel = { x: 0, z: 0 };
  const focusOut = { x: 0, y: 0, z: 0 };
  const tracked = { x: 0, y: 0, z: 0 };
  const leashOut = { x: 0, y: 0, z: 0 };
  const clampedOut = { x: 0, y: 0, z: 0 };
  const desiredCamPos = { x: 0, y: 0, z: 0 };
  const lookAtVec = new Vector3(0, 0, 0);

  const springLookX = { x: 0, v: 0 };
  const springLookZ = { x: 0, v: 0 };
  const springD = { x: camCfg.baseDistance, v: 0 };
  const springCamX = { x: 0, v: 0 };
  const springCamY = { x: 20, v: 0 };
  const springCamZ = { x: -30, v: 0 };
  const blendState = { b: 0 };
  const lookAheadCtx = {
    ballPos,
    ballVel,
    lastTouchTeam: -1,
    possessorSpeedAlongAttack: 0,
  };

  let lastLookAhead = 0;
  let lastCamSpeed = 0;

  // Optional debug visual aids (off by default)
  let debugDrawEnabled = false;
  const dbgMatFocus = new StandardMaterial('camDbgFocusMat', scene);
  dbgMatFocus.emissiveColor = new Color3(1, 0.2, 0.2);
  const dbgMatTracked = new StandardMaterial('camDbgTrackedMat', scene);
  dbgMatTracked.emissiveColor = new Color3(0.2, 1, 0.2);
  const dbgMatLook = new StandardMaterial('camDbgLookMat', scene);
  dbgMatLook.emissiveColor = new Color3(0.2, 0.6, 1);

  const dbgFocusSphere = CreateSphere('camDbgFocus', { diameter: 0.6, segments: 8 }, scene);
  dbgFocusSphere.material = dbgMatFocus;
  const dbgTrackedSphere = CreateSphere('camDbgTracked', { diameter: 0.6, segments: 8 }, scene);
  dbgTrackedSphere.material = dbgMatTracked;
  const dbgLookSphere = CreateSphere('camDbgLook', { diameter: 0.6, segments: 8 }, scene);
  dbgLookSphere.material = dbgMatLook;

  /** @type {Vector3[]} */
  const deadCirclePts = [];
  const deadSegs = 32;
  for (let i = 0; i <= deadSegs; i++) {
    const a = (i / deadSegs) * Math.PI * 2;
    deadCirclePts.push(
      new Vector3(Math.cos(a) * camCfg.deadRadius, 0.05, Math.sin(a) * camCfg.deadRadius)
    );
  }
  const dbgDeadCircle = CreateLines('camDbgDeadZone', { points: deadCirclePts }, scene);
  dbgDeadCircle.color = new Color3(0.2, 1, 0.2);

  function syncDebugVisibility() {
    dbgFocusSphere.isVisible = debugDrawEnabled;
    dbgTrackedSphere.isVisible = debugDrawEnabled;
    dbgLookSphere.isVisible = debugDrawEnabled;
    dbgDeadCircle.isVisible = debugDrawEnabled;
  }
  syncDebugVisibility();

  /**
   * @param {CameraMode} targetMode
   */
  function getPreset(targetMode) {
    if (targetMode === 'dls') {
      return camCfg.presets.dls;
    }
    return camCfg.presets.broadcast;
  }

  /**
   * @param {CameraMode} nextMode
   */
  function setMode(nextMode) {
    mode = nextMode;
    orbitCam.detachControl();
    broadcastCam.detachControl();

    if (mode === 'debugOrbit') {
      orbitCam.setPosition(
        new Vector3(broadcastCam.position.x, broadcastCam.position.y, broadcastCam.position.z)
      );
      orbitCam.setTarget(lookAtVec);
      scene.activeCamera = orbitCam;
      orbitCam.attachControl(canvas, true);
    } else {
      const preset = getPreset(mode);
      broadcastCam.fov = (preset.fovDeg * Math.PI) / 180;
      scene.activeCamera = broadcastCam;
    }
  }

  function cycleMode() {
    if (mode === 'broadcast') setMode('dls');
    else if (mode === 'dls') setMode('debugOrbit');
    else setMode('broadcast');
  }

  /**
   * Interpolate ball and player positions into preallocated scratch buffers.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   */
  function sampleInterpolatedState(state, alpha) {
    const bPos = state.ball.pos;
    const bPrev = state.ball.prevPos;
    ballPos.x = bPrev[0] + (bPos[0] - bPrev[0]) * alpha;
    ballPos.y = bPrev[1] + (bPos[1] - bPrev[1]) * alpha;
    ballPos.z = bPrev[2] + (bPos[2] - bPrev[2]) * alpha;

    ballVel.x = state.ball.vel[0];
    ballVel.z = state.ball.vel[2];

    const pPos = state.players.pos;
    const pPrev = state.players.prevPos;
    const len = interpPlayers.count * 3;
    for (let i = 0; i < len; i++) {
      interpPlayers.pos[i] = pPrev[i] + (pPos[i] - pPrev[i]) * alpha;
    }
  }

  /**
   * Immediately snap all camera springs and tracked state to current matchState (no fly-across).
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} [alpha=0]
   */
  function snapToState(state, alpha = 0) {
    sampleInterpolatedState(state, alpha);
    computeFocus(
      ballPos,
      interpPlayers,
      state.ball.lastTouchPlayer,
      pitchGeo,
      camCfg,
      focusOut
    );
    clampTrackedBounds(focusOut, pitchGeo, camCfg, clampedOut);
    tracked.x = clampedOut.x;
    tracked.y = 0;
    tracked.z = clampedOut.z;

    blendState.b =
      state.ball.lastTouchTeam === 0
        ? 1
        : state.ball.lastTouchTeam === 1
          ? -1
          : 0;
    lookAheadCtx.lastTouchTeam = state.ball.lastTouchTeam;
    lookAheadCtx.possessorSpeedAlongAttack = 0;
    lastLookAhead = computeLookAhead(lookAheadCtx, blendState, 0, pitchGeo, camCfg);

    springLookX.x = tracked.x + lastLookAhead;
    springLookX.v = 0;
    springLookZ.x = tracked.z;
    springLookZ.v = 0;

    const preset = getPreset(mode === 'debugOrbit' ? 'broadcast' : mode);
    const activeCfg = {
      ...camCfg,
      baseDistance: preset.baseDistance,
    };
    const ballSpeed = Math.hypot(state.ball.vel[0], state.ball.vel[2]);
    springD.x = computeTargetDistance(ballPos, ballSpeed, interpPlayers, pitchGeo, activeCfg);
    springD.v = 0;

    cameraPositionFor(tracked, springD.x, preset.pitchDeg, desiredCamPos);
    springCamX.x = desiredCamPos.x;
    springCamX.v = 0;
    springCamY.x = desiredCamPos.y;
    springCamY.v = 0;
    springCamZ.x = desiredCamPos.z;
    springCamZ.v = 0;

    broadcastCam.position.set(springCamX.x, springCamY.x, springCamZ.x);
    lookAtVec.set(springLookX.x, 0, springLookZ.x);
    broadcastCam.setTarget(lookAtVec);
    lastCamSpeed = 0;
  }

  /**
   * Update camera rig once per render frame.
   * @param {import('../sim/state.js').MatchState} state
   * @param {number} alpha
   * @param {number} rawDt
   * @param {boolean} isPaused
   */
  function update(state, alpha, rawDt, isPaused) {
    const dt = isPaused ? 0 : Math.min(Math.max(rawDt, 0), tuning.loop.maxFrameDt);
    sampleInterpolatedState(state, alpha);

    computeFocus(
      ballPos,
      interpPlayers,
      state.ball.lastTouchPlayer,
      pitchGeo,
      camCfg,
      focusOut
    );
    applyLeash(tracked, focusOut, camCfg.deadRadius, leashOut);
    clampTrackedBounds(leashOut, pitchGeo, camCfg, clampedOut);
    tracked.x = clampedOut.x;
    tracked.y = 0;
    tracked.z = clampedOut.z;

    lookAheadCtx.lastTouchTeam = state.ball.lastTouchTeam;
    if (state.ball.lastTouchPlayer >= 0 && state.ball.lastTouchPlayer < state.players.count) {
      const side = state.ball.lastTouchTeam === 0 ? 'A' : 'B';
      const dir = pitchGeo.getAttackDirection(side);
      const pvX = state.players.vel[state.ball.lastTouchPlayer * 3];
      lookAheadCtx.possessorSpeedAlongAttack = pvX * dir;
    } else {
      lookAheadCtx.possessorSpeedAlongAttack = 0;
    }

    lastLookAhead = computeLookAhead(lookAheadCtx, blendState, dt, pitchGeo, camCfg);
    const targetLookX = tracked.x + lastLookAhead;
    const targetLookZ = tracked.z;

    stepSpring(springLookX, targetLookX, camCfg.omegaLook, dt, 0);
    stepSpring(springLookZ, targetLookZ, camCfg.omegaLook, dt, 0);

    const preset = getPreset(mode === 'debugOrbit' ? 'broadcast' : mode);
    const targetD = computeTargetDistance(
      ballPos,
      Math.hypot(state.ball.vel[0], state.ball.vel[2]),
      interpPlayers,
      pitchGeo,
      {
        ...camCfg,
        baseDistance: preset.baseDistance,
      }
    );
    stepSpring(springD, targetD, camCfg.omegaZoom, dt, 0);

    cameraPositionFor(tracked, springD.x, preset.pitchDeg, desiredCamPos);
    stepSpringVec3(
      springCamX,
      springCamY,
      springCamZ,
      desiredCamPos.x,
      desiredCamPos.y,
      desiredCamPos.z,
      camCfg.omegaPosX,
      camCfg.omegaPosYZ,
      dt,
      camCfg.maxSpeed
    );

    lastCamSpeed = Math.hypot(springCamX.v, springCamY.v, springCamZ.v);

    if (mode !== 'debugOrbit') {
      broadcastCam.position.set(springCamX.x, springCamY.x, springCamZ.x);
      lookAtVec.set(springLookX.x, 0, springLookZ.x);
      broadcastCam.setTarget(lookAtVec);
    }

    if (debugDrawEnabled) {
      dbgFocusSphere.position.set(focusOut.x, 0.35, focusOut.z);
      dbgTrackedSphere.position.set(tracked.x, 0.35, tracked.z);
      dbgLookSphere.position.set(springLookX.x, 0.35, springLookZ.x);
      dbgDeadCircle.position.set(tracked.x, 0, tracked.z);
    }
  }

  // Initialize active camera & snap
  setMode(mode);
  snapToState(initialState, 0);

  return {
    update,
    snapToState,
    setMode,
    cycleMode,
    getMode: () => mode,
    setDebugDraw(/** @type {boolean} */ enabled) {
      debugDrawEnabled = enabled;
      syncDebugVisibility();
    },
    getDebugDraw: () => debugDrawEnabled,
    getHudStats() {
      return {
        mode,
        D: springD.x,
        lookAhead: lastLookAhead,
        trackedX: tracked.x,
        trackedZ: tracked.z,
        focusX: focusOut.x,
        focusZ: focusOut.z,
        camSpeed: lastCamSpeed,
      };
    },
  };
}
