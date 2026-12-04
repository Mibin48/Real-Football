// @ts-check
import { loadTuning } from './config/loadTuning.js';
import { createLoop } from './core/loop.js';
import { createPitchGeometry } from './sim/PitchGeometry.js';
import {
  createMatchState,
  ROLES,
  resetBall,
  clearInputs,
  syncPrevTransforms,
} from './sim/state.js';
import { physicsStep, logicStep } from './sim/step.js';
import { applyKick } from './sim/ballActions.js';
import { emit, EVENT_TYPES } from './sim/events.js';
import { serializeState, deserializeState } from './sim/serialize.js';
import { SCENARIOS } from './sim/scenarios.js';
import { createDeviceInput } from './input/devices.js';
import { createGameScene } from './render/scene.js';
import { buildPitchView } from './render/pitchView.js';
import { buildStadiumView } from './render/stadiumView.js';
import { rebuildStrideTable } from './sim/locomotion.js';
import { createPlayersView } from './render/playersView.js';
import { createCharacterView } from './render/characterView.js';
import { createBallView } from './render/ballView.js';
import { createBallLabView } from './render/ballLabView.js';
import { createLocoLabView } from './render/locoLabView.js';
import { createPossessionView } from './render/possessionView.js';
import { createPassView } from './render/passView.js';
import { createShotView } from './render/shotView.js';
import { serve } from './tools/serve.js';
import {
  requestAction,
  setPassingDebugFlags,
  BTN_PASS,
  BTN_THROUGH,
  BTN_LOB,
  BTN_SHOOT,
} from './sim/passing.js';
import { setShootingDebugFlags } from './sim/shooting.js';
import { FINESSE, CHIP, LOW, DIP, SWITCH } from './input/inputMapping.js';
import { requestTackle, requestSlide } from './sim/defending.js';
import { createDefendView } from './render/defendView.js';
import { createGkView } from './render/gkView.js';
import { createBodyPoseView } from './render/bodyPose.js';
import { createMatchView } from './render/matchView.js';
import { createScoreboard } from './ui/scoreboard.js';
import { executeRestartFor } from './sim/restartAI.js';
import { setupKickoff } from './sim/restarts.js';
import { runGkShotBatch, runPenaltySeries } from './tools/gkScripts.js';
import { applyRunnerLabIntents } from './tools/passScripts.js';
import { runShotBatch } from './tools/shotScripts.js';
import { createEventLog } from './render/eventLog.js';
import { createQualityManager } from './render/quality.js';
import { createCameraRig } from './camera/cameraRig.js';
import { createSkateMeter } from './tools/skateMeter.js';
import { createContactMeter } from './tools/contactMeter.js';
import { runClipMeasureTool } from './tools/clipMeasureTool.js';
import { runActionMeasureTool } from './tools/actionMeasureTool.js';
import { createDebugPanel } from './tools/debugPanel.js';
import {
  runSprintFromRest,
  runJogFromRest,
  runStopFromSprint,
  runReversal180,
  runCut90,
  runStaminaDrain,
  runJockeyStrafe,
  sampleLiveScript,
} from './tools/locoScripts.js';

/**
 * @param {number} defaultSeed
 * @returns {number}
 */
function resolveSeed(defaultSeed) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('seed');
  if (raw !== null && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return defaultSeed;
}

/**
 * @param {import('./sim/state.js').MatchState} state
 * @param {number} teamId
 * @param {number} roleId
 * @returns {number}
 */
function findPlayerByRole(state, teamId, roleId) {
  for (let i = 0; i < state.players.count; i++) {
    if (state.players.team[i] === teamId && state.players.role[i] === roleId) {
      return i;
    }
  }
  return -1;
}

/**
 * @param {import('./sim/state.js').MatchState} state
 * @returns {number}
 */
function findControlledIndex(state) {
  for (let i = 0; i < state.players.count; i++) {
    if (state.players.controlledBy[i] === 0) return i;
  }
  return -1;
}

const tuning = loadTuning();
const seed = resolveSeed(tuning.rng.defaultSeed);
const pitchGeo = createPitchGeometry(tuning.pitch);

// Mutable live copy for lab sliders (loadTuning output stays deep-frozen)
const liveSimTuning = {
  ...tuning,
  player: {
    ...tuning.player,
  },
  ballControl: {
    ...tuning.ballControl,
  },
  ballControlRad: {
    ...tuning.ballControlRad,
  },
  passing: {
    ...tuning.passing,
    assistLevels: { ...tuning.passing.assistLevels },
    lead: { ...tuning.passing.lead },
    corridor: { ...tuning.passing.corridor },
    cross: { ...tuning.passing.cross },
    receiver: { ...tuning.passing.receiver },
  },
  passingRad: {
    ...tuning.passingRad,
    assistCones: { ...tuning.passingRad.assistCones },
  },
  shooting: {
    ...tuning.shooting,
    speeds: { ...tuning.shooting.speeds },
    aimHeight: { ...tuning.shooting.aimHeight },
    baseElevDeg: { ...tuning.shooting.baseElevDeg },
    knuckle: { ...tuning.shooting.knuckle },
    volley: { ...tuning.shooting.volley },
    clearance: { ...tuning.shooting.clearance },
    header: { ...tuning.shooting.header },
  },
  shootingRad: {
    ...tuning.shootingRad,
    baseElev: { ...tuning.shootingRad.baseElev },
  },
  defending: {
    ...tuning.defending,
    stand: { ...tuning.defending.stand },
    poke: { ...tuning.defending.poke },
    slide: { ...tuning.defending.slide },
    stretch: { ...tuning.defending.stretch },
    autoSwitch: { ...tuning.defending.autoSwitch },
  },
  goalkeeper: {
    ...tuning.goalkeeper,
    stats: { ...tuning.goalkeeper.stats },
    position: { ...tuning.goalkeeper.position },
    rush: { ...tuning.goalkeeper.rush },
    react: { ...tuning.goalkeeper.react },
    dive: { ...tuning.goalkeeper.dive },
    catch: { ...tuning.goalkeeper.catch },
    parry: { ...tuning.goalkeeper.parry },
    tipOver: { ...tuning.goalkeeper.tipOver },
    palm: { ...tuning.goalkeeper.palm },
    fumble: { ...tuning.goalkeeper.fumble },
    reflex: { ...tuning.goalkeeper.reflex },
    distribution: { ...tuning.goalkeeper.distribution },
    penalty: { ...tuning.goalkeeper.penalty },
  },
  match: {
    ...tuning.match,
    stoppage: { ...tuning.match.stoppage },
    kickoff: { ...tuning.match.kickoff },
    throwIn: { ...tuning.match.throwIn },
    goalKick: { ...tuning.match.goalKick },
    corner: { ...tuning.match.corner },
    freeKick: { ...tuning.match.freeKick },
    penalty: { ...tuning.match.penalty },
    advantage: { ...tuning.match.advantage },
    offside: { ...tuning.match.offside },
    fouls: { ...tuning.match.fouls },
    restartAI: { ...tuning.match.restartAI },
  },
};

let matchState = createMatchState(seed, tuning, pitchGeo);

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('renderCanvas'));
const pausedOverlay = /** @type {HTMLDivElement} */ (document.getElementById('paused-overlay'));

const gameScene = createGameScene(canvas);
buildPitchView(gameScene.scene, pitchGeo);
const stadiumView = buildStadiumView(gameScene.scene, pitchGeo);
const playersView = createPlayersView(gameScene.scene, matchState);
const ballView = createBallView(gameScene.scene, tuning);
const ballLabView = createBallLabView(gameScene.scene, tuning);
const locoLabView = createLocoLabView(gameScene.scene, tuning);
const possessionView = createPossessionView(gameScene.scene, liveSimTuning);
const passView = createPassView(gameScene.scene, liveSimTuning);
const shotView = createShotView(gameScene.scene, pitchGeo);
const defendView = createDefendView(gameScene.scene, liveSimTuning);
const gkView = createGkView(gameScene.scene, liveSimTuning, pitchGeo);
const matchView = createMatchView(gameScene.scene, pitchGeo);
const scoreboard = createScoreboard();
const eventLog = createEventLog();

const qualityManager = createQualityManager({
  engine: gameScene.engine,
  dirLight: gameScene.dirLight,
  tuning,
  shadowCasters: [...playersView.getShadowCasters(), ballView.getMesh()],
  stadiumView,
});

const cameraRig = createCameraRig(gameScene.scene, canvas, tuning, pitchGeo, matchState);
const deviceInput = createDeviceInput({
  ...tuning.input,
  knockOnDoubleTapSeconds: tuning.ballControl.knockOnDoubleTapSeconds,
});
const skateMeter = createSkateMeter();
const contactMeter = createContactMeter();

const dribbleHudStats = {
  sepNow: 0,
  sepMean3s: 0,
  sepMax3s: 0,
  lastTouchType: -1,
  lastTrapQ: 0,
  lastTrapType: -1,
};
const SEP_WIN = 180;
const sepHistory = new Float32Array(SEP_WIN);
let sepHistHead = 0;
let sepHistCount = 0;

const runnerFlags = { diagonal: false, touchline: false };

/** @param {import('./sim/events.js').SimEventSlot} slot */
function onSimEventFanout(slot) {
  ballLabView.onSimEvent(slot);
  possessionView.onSimEvent(slot, matchState);
  passView.onSimEvent(slot, matchState);
  if (slot.type === EVENT_TYPES.BALL_TOUCH) {
    dribbleHudStats.lastTouchType = slot.b;
  } else if (slot.type === EVENT_TYPES.TRAP) {
    dribbleHudStats.lastTrapQ = slot.a;
    dribbleHudStats.lastTrapType = slot.j;
  } else if (slot.type === EVENT_TYPES.PHASE_CHANGED || slot.type === EVENT_TYPES.HALF_ENDED) {
    cameraRig.snapToState(matchState, 0);
  }
  const cv = characterView;
  if (cv) {
    contactMeter.onSimEvent(slot, matchState, {
      getPlayerPose: (i) => cv.getActionLayer().getPlayerPose(i),
      getBoneWorldPos: (i, boneKey) => cv.getBoneWorldPos(i, boneKey),
    });
  }
}

/** @type {Awaited<ReturnType<typeof createCharacterView>> | null} */
let characterView = null;
/** @type {ReturnType<typeof createBodyPoseView> | null} */
let bodyPoseView = null;
/** @type {'Characters' | 'Capsules'} */
let viewMode = 'Characters';
/** @type {ReturnType<typeof runClipMeasureTool> | null} */
let lastMeasuredReport = null;
/** @type {ReturnType<typeof runActionMeasureTool> | null} */
let lastActionMeasureReport = null;

const defaultAnimStats = { wIdle: 1, wWalk: 0, wJog: 0, wSprint: 0, leanPitch: 0, leanRoll: 0 };

createCharacterView(gameScene.scene, tuning, matchState)
  .then((cv) => {
    characterView = cv;
    bodyPoseView = createBodyPoseView(cv.getInstances(), cv.getBaseInnerY());
    playersView.setCapsulesVisible(viewMode !== 'Characters');
    cv.setVisible(viewMode === 'Characters');
  })
  .catch((err) => {
    console.warn('Character load failed, falling back to capsules:', err);
    viewMode = 'Capsules';
    playersView.setCapsulesVisible(true);
    debugPanel.setViewMode('Capsules');
  });

/** @type {import('./tools/debugPanel.js').KickParams} */
const kickParams = {
  speed: 22,
  elevation: 11,
  azimuth: 0,
  backspin: -10,
  curve: 70,
  team: 'A',
};

const labOptions = {
  autoResetSec: 3,
  timeScale: 1.0,
};

const locoOptions = {
  infiniteStamina: false,
};

const labMetrics = {
  active: false,
  startTime: 0,
  startX: 0,
  startZ: 0,
  aimDirX: 1,
  aimDirZ: 0,
  flightTime: 0,
  forwardDist: 0,
  maxHeight: 0,
  /** @type {number | null} */
  timeAt30m: null,
  /** @type {number | null} */
  devAt30m: null,
  sleepTimer: 0,
};

/** @type {Array<() => void>} */
const queuedSimActions = [];
/** @type {string | null} */
let savedSnapshotJson = null;
let snapshotStatus = 'none';
let latestSample = deviceInput.sample(0, 0);
let isFirstSubstepOfFrame = true;
/** @type {{ id: number, elapsed: number } | null} */
let activeLiveScript = null;

/** @param {number} azDeg */
function beginKickMeasurement(azDeg) {
  const azRad = (azDeg * Math.PI) / 180;
  labMetrics.active = true;
  labMetrics.startTime = matchState.meta.simTime;
  labMetrics.startX = matchState.ball.pos[0];
  labMetrics.startZ = matchState.ball.pos[2];
  labMetrics.aimDirX = Math.cos(azRad);
  labMetrics.aimDirZ = Math.sin(azRad);
  labMetrics.flightTime = 0;
  labMetrics.forwardDist = 0;
  labMetrics.maxHeight = matchState.ball.pos[1];
  labMetrics.timeAt30m = null;
  labMetrics.devAt30m = null;
  labMetrics.sleepTimer = 0;
}

function queueCurrentKick() {
  const teamId = kickParams.team === 'A' ? 0 : 1;
  const playerIdx = findPlayerByRole(matchState, teamId, ROLES.ST);
  const { speed, elevation, azimuth, backspin, curve } = kickParams;
  queuedSimActions.push(() => {
    beginKickMeasurement(azimuth);
    applyKick(matchState, speed, elevation, azimuth, backspin, curve, teamId, playerIdx, tuning);
  });
}

function queueResetBall() {
  queuedSimActions.push(() => {
    resetBall(matchState, tuning, 0, 0);
    matchState.phase = 'KICKOFF';
    labMetrics.active = false;
    labMetrics.flightTime = 0;
    labMetrics.forwardDist = 0;
    labMetrics.maxHeight = tuning.ball.radius;
    labMetrics.timeAt30m = null;
    labMetrics.devAt30m = null;
    labMetrics.sleepTimer = 0;
    ballLabView.clearTrailAndBounces();
  });
}

/**
 * Switch slot-0 controlled player to `newIdx`, zeroing old slot inputs and emitting PLAYER_SWITCHED.
 * @param {number} newIdx
 */
function switchControlledPlayer(newIdx) {
  queuedSimActions.push(() => {
    const oldIdx = findControlledIndex(matchState);
    if (oldIdx >= 0) {
      matchState.players.controlledBy[oldIdx] = -1;
    }
    clearInputs(matchState);
    matchState.players.controlledBy[newIdx] = 0;
    emit(matchState, EVENT_TYPES.PLAYER_SWITCHED, 0, 0, 0, 0, oldIdx, newIdx);
    locoLabView.clearTrail();
    debugPanel.setControlledPlayerIndex(newIdx);
  });
}

/**
 * Cycle controlled player through outfield players on `teamId` (0 = A, 1 = B).
 * @param {0 | 1} teamId
 */
function cycleControlledPlayer(teamId) {
  const curIdx = findControlledIndex(matchState);
  const start = teamId === 0 ? 1 : 12; // exclude GKs 0 and 11
  const end = teamId === 0 ? 10 : 21;
  let nextIdx = start;
  if (curIdx >= start && curIdx < end) {
    nextIdx = curIdx + 1;
  }
  switchControlledPlayer(nextIdx);
}

let pendingGuiPressed = 0;

const loop = createLoop({
  physicsHz: tuning.loop.physicsHz,
  logicHz: tuning.loop.logicHz,
  maxFrameDt: tuning.loop.maxFrameDt,
  maxSubstepsPerFrame: tuning.loop.maxSubstepsPerFrame,
  onPhysicsStep(dt) {
    const pendingEvents = debugPanel.popPendingEvents();
    for (let i = 0; i < pendingEvents.length; i++) {
      emit(matchState, pendingEvents[i].type, pendingEvents[i].a);
    }
    while (queuedSimActions.length > 0) {
      const fn = queuedSimActions.shift();
      if (fn) fn();
    }

    // Feed normalized world-space input into slot 0 (or live scripted test if active)
    const inp = matchState.inputs;
    const manualActive =
      Math.hypot(latestSample.worldX, latestSample.worldZ) >= tuning.player.inputDeadzone ||
      latestSample.jockey === 1;
    if (manualActive) {
      activeLiveScript = null;
    }

    const ctrlIdx = findControlledIndex(matchState);
    if (activeLiveScript && ctrlIdx >= 0) {
      const keepGoing = sampleLiveScript(
        activeLiveScript.id,
        activeLiveScript.elapsed,
        matchState,
        ctrlIdx
      );
      activeLiveScript.elapsed += dt;
      if (!keepGoing) {
        activeLiveScript = null;
      }
    } else {
      inp.moveX[0] = latestSample.worldX;
      inp.moveY[0] = latestSample.worldZ;
      inp.dirX[0] = latestSample.worldX;
      inp.dirZ[0] = latestSample.worldZ;
      inp.sprint[0] = latestSample.sprint;
      inp.jockey[0] = latestSample.jockey;
      inp.held[0] = latestSample.held;
      if (isFirstSubstepOfFrame) {
        inp.pressed[0] = deviceInput.consume() | pendingGuiPressed;
        inp.released[0] = deviceInput.consumeReleased();
        pendingGuiPressed = 0;
        isFirstSubstepOfFrame = false;
      } else {
        inp.pressed[0] = pendingGuiPressed;
        inp.released[0] = 0;
        pendingGuiPressed = 0;
      }
      if ((inp.pressed[0] & SWITCH) !== 0) {
        inp.lastSwitchTick[0] = matchState.meta.tick;
        cycleControlledPlayer(0);
      }
      if (inp.jockey[0] === 1) {
        inp.jockeyTargetX[0] = matchState.ball.pos[0];
        inp.jockeyTargetZ[0] = matchState.ball.pos[2];
        inp.jockeyHasTarget[0] = 1;
      } else {
        inp.jockeyHasTarget[0] = 0;
      }
    }

    if (locoOptions.infiniteStamina) {
      if (ctrlIdx >= 0) {
        matchState.players.stamina[ctrlIdx] = 1.0;
      }
    }

    if (matchState.scenario.id === 'runnerLab') {
      applyRunnerLabIntents(matchState, runnerFlags.diagonal, runnerFlags.touchline);
    } else if (matchState.scenario.id === 'tackleLab' || matchState.scenario.id === 'slideLab') {
      matchState.players.intentX[9] = 1;
      matchState.players.intentZ[9] = 0;
      matchState.players.intentSprint[9] = 0;
    }

    physicsStep(matchState, dt, liveSimTuning, pitchGeo);

    const b = matchState.ball;
    if (labMetrics.active) {
      if (b.sleeping === 0) {
        labMetrics.flightTime = matchState.meta.simTime - labMetrics.startTime;
      }
      const dx = b.pos[0] - labMetrics.startX;
      const dz = b.pos[2] - labMetrics.startZ;
      const fwd = dx * labMetrics.aimDirX + dz * labMetrics.aimDirZ;
      labMetrics.forwardDist = fwd;
      if (b.pos[1] > labMetrics.maxHeight) {
        labMetrics.maxHeight = b.pos[1];
      }
      if (labMetrics.timeAt30m === null && fwd >= 30) {
        labMetrics.timeAt30m = labMetrics.flightTime;
        labMetrics.devAt30m = -dx * labMetrics.aimDirZ + dz * labMetrics.aimDirX;
      }
      if (b.sleeping === 1 && labOptions.autoResetSec > 0) {
        labMetrics.sleepTimer += dt;
        if (labMetrics.sleepTimer >= labOptions.autoResetSec) {
          resetBall(matchState, tuning, 0, 0);
          matchState.phase = 'KICKOFF';
          labMetrics.active = false;
          labMetrics.sleepTimer = 0;
        }
      }
    }
  },
  onLogicStep(dt) {
    logicStep(matchState, dt, liveSimTuning, pitchGeo);
  },
  onRender(alpha) {
    const rawDt = (gameScene.engine.getDeltaTime() / 1000) * labOptions.timeScale;
    const frameMs = gameScene.engine.getDeltaTime();
    playersView.update(matchState, alpha);
    if (characterView) {
      characterView.update(matchState, alpha, rawDt, loop.isPaused());
      const ctrlIdx = findControlledIndex(matchState);
      if (ctrlIdx >= 0 && !loop.isPaused()) {
        skateMeter.update(
          ctrlIdx,
          matchState.players.speed[ctrlIdx],
          rawDt,
          characterView.getFootWorldPositions,
          characterView.getStandingFootRestHeight()
        );
      }
    }
    const ctrlIdxHud = findControlledIndex(matchState);
    const ctrlSpd = ctrlIdxHud >= 0 ? matchState.players.speed[ctrlIdxHud] : 0;
    if (ctrlIdxHud >= 0) {
      const dx = matchState.ball.pos[0] - matchState.players.pos[ctrlIdxHud * 3];
      const dz = matchState.ball.pos[2] - matchState.players.pos[ctrlIdxHud * 3 + 2];
      const sep = Math.hypot(dx, dz);
      dribbleHudStats.sepNow = sep;
      if (!loop.isPaused()) {
        sepHistory[sepHistHead] = sep;
        sepHistHead = (sepHistHead + 1) % SEP_WIN;
        if (sepHistCount < SEP_WIN) sepHistCount++;
      }
      let sum = 0;
      let mx = 0;
      for (let k = 0; k < sepHistCount; k++) {
        const v = sepHistory[k];
        sum += v;
        if (v > mx) mx = v;
      }
      dribbleHudStats.sepMean3s = sepHistCount > 0 ? sum / sepHistCount : sep;
      dribbleHudStats.sepMax3s = sepHistCount > 0 ? mx : sep;
    }
    const animStats = characterView ? characterView.getAnimController().getHudStats() : defaultAnimStats;
    const skateStats = skateMeter.getStats(ctrlSpd);
    const actHud = characterView ? characterView.getActionLayer().getHudStats() : null;
    const cmStats = contactMeter.getStats();
    const actionHudStats = actHud
      ? {
          ...actHud,
          contactMeanDist: cmStats.meanDist,
          contactMaxDist: cmStats.maxDist,
          contactMeanErr: cmStats.meanAbsFrameErr,
        }
      : undefined;

    ballView.update(matchState, alpha);
    eventLog.update(matchState, onSimEventFanout);
    ballLabView.update(matchState, kickParams.azimuth, alpha);
    locoLabView.update(matchState, alpha);
    possessionView.update(matchState, alpha, rawDt);
    passView.update(matchState, alpha, rawDt);
    shotView.update(matchState);
    defendView.update(matchState, rawDt);
    gkView.update(matchState);
    matchView.update(matchState);
    scoreboard.update(matchState);
    if (bodyPoseView) bodyPoseView.update(matchState);
    cameraRig.update(matchState, alpha, rawDt, loop.isPaused());
    debugPanel.update(
      gameScene.engine.getFps(),
      loop.stats,
      loop.isPaused(),
      matchState,
      snapshotStatus,
      cameraRig.getHudStats(),
      labMetrics,
      animStats,
      skateStats,
      frameMs,
      dribbleHudStats,
      actionHudStats
    );
    gameScene.scene.render();
  },
});

/** @param {number} index */
function loadScenarioByIndex(index) {
  const scenario = SCENARIOS[index];
  if (!scenario) return;
  scenario.apply(matchState, pitchGeo, tuning);
  loop.resetAccumulator();
  labMetrics.active = false;
  ballLabView.clearTrailAndBounces();
  locoLabView.clearTrail();
  debugPanel.setSelectedScenarioIndex(index);
  playersView.update(matchState, 0);
  ballView.update(matchState, 0);
  possessionView.update(matchState, 0, 0);
  cameraRig.snapToState(matchState, 0);
  eventLog.update(matchState, onSimEventFanout);
}

const debugPanel = createDebugPanel({
  tuning,
  livePlayerCfg: liveSimTuning.player,
  seed,
  scenarios: SCENARIOS,
  initialBallScale: ballView.getBallScale(),
  initialCameraMode: cameraRig.getMode(),
  initialFollowMode: cameraRig.getFollowMode(),
  initialQualityTier: qualityManager.getTier(),
  kickParams,
  labOptions,
  locoOptions,
  onCameraModeChange: (mode) => cameraRig.setMode(mode),
  onFollowModeChange: (follow) => cameraRig.setFollowMode(follow),
  onCameraDebugDrawChange: (enabled) => cameraRig.setDebugDraw(enabled),
  onQualityTierChange: (tier) => qualityManager.applyTier(tier),
  onBallScaleChange: (scale) => ballView.setBallScale(scale),
  onLoadScenario: loadScenarioByIndex,
  onApplyPreset: (preset) => {
    queuedSimActions.push(() => {
      const startX =
        preset.startX ??
        (preset.aimPoint
          ? pitchGeo.halfLength - (preset.aimPoint === 'topCorner' ? 22 : 20)
          : 0);
      const startZ = preset.startZ ?? 0;
      resetBall(matchState, tuning, startX, startZ);
      if (preset.startY !== undefined) {
        matchState.ball.pos[1] = preset.startY;
        matchState.ball.prevPos[1] = preset.startY;
      }
      let el = preset.el;
      let az = preset.az ?? 0;
      if (preset.aimPoint) {
        const goalX = pitchGeo.getGoalCenter('B').x;
        let targetZ = 0;
        let targetY = tuning.ball.radius;
        if (preset.aimPoint === 'postLeft') {
          targetZ = -pitchGeo.halfGoalWidth;
          targetY = pitchGeo.goalHeight * 0.5;
        } else if (preset.aimPoint === 'postRight') {
          targetZ = pitchGeo.halfGoalWidth;
          targetY = pitchGeo.goalHeight * 0.5;
        } else if (preset.aimPoint === 'topCorner') {
          targetZ = pitchGeo.halfGoalWidth - 0.35;
          targetY = pitchGeo.goalHeight - 0.35;
        }
        const dx = goalX - startX;
        const dy = targetY - matchState.ball.pos[1];
        const dz = targetZ - startZ;
        az = (Math.atan2(dz, dx) * 180) / Math.PI;
        el = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
      }
      kickParams.speed = preset.speed;
      kickParams.elevation = el;
      kickParams.azimuth = az;
      kickParams.backspin = preset.backspin;
      kickParams.curve = preset.curve;
      debugPanel.syncKickDisplays();
      const teamId = kickParams.team === 'A' ? 0 : 1;
      const playerIdx = findPlayerByRole(matchState, teamId, ROLES.ST);
      beginKickMeasurement(az);
      applyKick(matchState, preset.speed, el, az, preset.backspin, preset.curve, teamId, playerIdx, tuning);
      cameraRig.snapToState(matchState, 0);
    });
  },
  onKick: queueCurrentKick,
  onResetBall: queueResetBall,
  onResetScore: () => {
    queuedSimActions.push(() => {
      matchState.score.A = 0;
      matchState.score.B = 0;
    });
  },
  onLabVisualToggle: (toggles) => {
    if (toggles.trail !== undefined) ballLabView.setShowTrail(toggles.trail);
    if (toggles.bounces !== undefined) ballLabView.setShowBounces(toggles.bounces);
    if (toggles.aim !== undefined) ballLabView.setShowAim(toggles.aim);
    if (toggles.vectors !== undefined) ballLabView.setShowVectors(toggles.vectors);
  },
  onLocoVisualToggle: (toggles) => {
    if (toggles.course !== undefined) locoLabView.setShowCourse(toggles.course);
    if (toggles.trail !== undefined) locoLabView.setShowTrail(toggles.trail);
  },
  onSelectControlledPlayer: switchControlledPlayer,
  onSpeedStatChange: (stat) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) matchState.players.speedStat[idx] = stat;
    });
  },
  onResetStamina: () => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) matchState.players.stamina[idx] = 1.0;
    });
  },
  onViewModeChange: (mode) => {
    viewMode = mode;
    const useChars = mode === 'Characters' && characterView !== null;
    playersView.setCapsulesVisible(!useChars);
    if (characterView) characterView.setVisible(useChars);
  },
  onBlendTauChange: (tau) => {
    if (characterView) characterView.getAnimController().setBlendTau(tau);
  },
  onPitchLeanMultChange: (mult) => {
    if (characterView) characterView.getAnimController().setPitchMult(mult);
  },
  onRollLeanMultChange: (mult) => {
    if (characterView) characterView.getAnimController().setRollMult(mult);
  },
  onLookAtEnabledChange: (en) => {
    if (characterView) characterView.getAnimController().setLookAtEnabled(en);
  },
  onLookAtMaxYawChange: (deg) => {
    if (characterView) characterView.getAnimController().setLookAtMaxYawDeg(deg);
  },
  onLookAtMaxPitchChange: (deg) => {
    if (characterView) characterView.getAnimController().setLookAtMaxPitchDeg(deg);
  },
  onAnimateAll22Change: (all22) => {
    if (characterView) characterView.getAnimController().setAnimateAll22(all22);
  },
  onShowFootstepEventsChange: (show) => {
    eventLog.setShowFootsteps(show);
  },
  onMeasureClips: () => {
    if (!characterView) return 'No character loaded';
    const { container, charCfg } = characterView.getMeasureContext();
    lastMeasuredReport = runClipMeasureTool(gameScene.scene, container, charCfg, liveSimTuning);
    console.log('Measured Clips JSON:', JSON.stringify(lastMeasuredReport, null, 2));
    return `W=${lastMeasuredReport.clips.walk?.nominalSpeed ?? '?'} J=${lastMeasuredReport.clips.jog?.nominalSpeed ?? '?'} S=${lastMeasuredReport.clips.sprint?.nominalSpeed ?? '?'}`;
  },
  onApplyMeasuredAnchors: () => {
    if (!lastMeasuredReport) return;
    liveSimTuning.player.strideAnchors = lastMeasuredReport.strideAnchors;
    liveSimTuning.player.jockeyStrideForward = lastMeasuredReport.jockeyStrides.jockeyStrideForward;
    liveSimTuning.player.jockeyStrideLateral = lastMeasuredReport.jockeyStrides.jockeyStrideLateral;
    liveSimTuning.player.jockeyStrideBackward = lastMeasuredReport.jockeyStrides.jockeyStrideBackward;
    rebuildStrideTable(liveSimTuning);
  },
  onCopyMeasuredJson: () => {
    if (!lastMeasuredReport) return;
    const text = JSON.stringify(lastMeasuredReport, null, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  },
  onRunLocoScript: (scriptId) => {
    // Queue live replay on the locomotion course starting at (0, 0) facing +X
    queuedSimActions.push(() => {
      const ctrlIdx = findControlledIndex(matchState);
      if (ctrlIdx >= 0) {
        matchState.players.pos[ctrlIdx * 3] = 0;
        matchState.players.pos[ctrlIdx * 3 + 1] = 0;
        matchState.players.pos[ctrlIdx * 3 + 2] = 0;
        matchState.players.vel[ctrlIdx * 3] = 0;
        matchState.players.vel[ctrlIdx * 3 + 2] = 0;
        matchState.players.speed[ctrlIdx] = 0;
        matchState.players.rotY[ctrlIdx] = Math.PI / 2;
        matchState.players.heading[ctrlIdx] = Math.PI / 2;
        matchState.players.turnTimer[ctrlIdx] = 0;
        matchState.players.stamina[ctrlIdx] = 1.0;
        syncPrevTransforms(matchState);
        locoLabView.clearTrail();
        cameraRig.snapToState(matchState, 0);
      }
      activeLiveScript = { id: scriptId, elapsed: 0 };
    });

    if (scriptId === 1) {
      const r = runSprintFromRest(liveSimTuning, pitchGeo);
      return `Sprint: 5.15@${r.timeTo515.toFixed(2)}s 90%@${r.timeTo90Pct.toFixed(2)}s top=${r.topSpeed.toFixed(2)}`;
    }
    if (scriptId === 2) {
      const r = runJogFromRest(liveSimTuning, pitchGeo);
      return `Jog: 99%@${r.timeTo99Pct.toFixed(2)}s spd=${r.finalSpeed.toFixed(2)}`;
    }
    if (scriptId === 3) {
      const r = runStopFromSprint(liveSimTuning, pitchGeo);
      return `Stop: ${r.stopTime.toFixed(2)}s`;
    }
    if (scriptId === 4) {
      const r = runReversal180(liveSimTuning, pitchGeo);
      return `180 rev: min=${r.minSpeed.toFixed(2)} h15@${r.timeWithin15Deg.toFixed(2)}s 5m/s@${r.timeBackTo5.toFixed(2)}s`;
    }
    if (scriptId === 5) {
      const r = runCut90(liveSimTuning, pitchGeo);
      return `90 cut: ${r.minSpeed.toFixed(2)}/${r.entrySpeed.toFixed(2)} (${(r.ratio * 100).toFixed(0)}%)`;
    }
    if (scriptId === 6) {
      const r = runStaminaDrain(liveSimTuning, pitchGeo);
      return `Drain: ${r.drainSeconds.toFixed(2)}s`;
    }
    const r = runJockeyStrafe(liveSimTuning, pitchGeo);
    return `Jockey: F=${r.forwardSpeed.toFixed(2)} L=${r.lateralSpeed.toFixed(2)} B=${r.backwardSpeed.toFixed(2)}`;
  },
  onPossessionPreset: (who) => {
    queuedSimActions.push(() => {
      if (who === 'A') {
        matchState.ball.lastTouchTeam = 0;
        matchState.ball.lastTouchPlayer = findPlayerByRole(matchState, 0, ROLES.ST);
      } else if (who === 'B') {
        matchState.ball.lastTouchTeam = 1;
        matchState.ball.lastTouchPlayer = findPlayerByRole(matchState, 1, ROLES.ST);
      } else {
        matchState.ball.lastTouchTeam = -1;
        matchState.ball.lastTouchPlayer = -1;
      }
    });
  },
  onTeleportBall: (where) => {
    queuedSimActions.push(() => {
      let x = 0;
      let z = 0;
      if (where === 'ownBox') {
        const spot = pitchGeo.getPenaltySpot('A');
        x = spot.x;
        z = spot.z;
      } else if (where === 'oppBox') {
        const spot = pitchGeo.getPenaltySpot('B');
        x = spot.x;
        z = spot.z;
      } else if (where === 'corner') {
        const corner = pitchGeo.getCornerArc('B', 'top');
        x = corner.x;
        z = corner.z;
      }
      resetBall(matchState, tuning, x, z);
      syncPrevTransforms(matchState);
    });
  },
  onSaveSnapshot: () => {
    savedSnapshotJson = JSON.stringify(serializeState(matchState));
    snapshotStatus = `saved @ tick ${matchState.meta.tick}`;
  },
  onLoadSnapshot: () => {
    if (!savedSnapshotJson) return;
    matchState = deserializeState(JSON.parse(savedSnapshotJson));
    loop.resetAccumulator();
    snapshotStatus = `loaded @ tick ${matchState.meta.tick}`;
    playersView.update(matchState, 0);
    ballView.update(matchState, 0);
    cameraRig.snapToState(matchState, 0);
    const idx = findControlledIndex(matchState);
    if (idx >= 0) debugPanel.setControlledPlayerIndex(idx);
  },
  onBallControlEnabledChange: (en) => {
    liveSimTuning.ballControl.enabled = en;
  },
  onControlStatChange: (stat) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) matchState.players.controlStat[idx] = stat;
    });
  },
  onTouchPhaseOffsetChange: (off) => {
    liveSimTuning.ballControl.touchPhaseOffset = off;
  },
  onTouchDistMultChange: (mult) => {
    liveSimTuning.ballControl.touchDistanceAnchors = tuning.ballControl.touchDistanceAnchors.map(
      ([s, d]) => [s, d * mult]
    );
  },
  onDribbleNoiseToggle: (en) => {
    if (en) {
      liveSimTuning.ballControl.noiseDirDegBase = tuning.ballControl.noiseDirDegBase;
      liveSimTuning.ballControl.noiseDirDegSprintExtra = tuning.ballControl.noiseDirDegSprintExtra;
      liveSimTuning.ballControl.noiseDirDegTurnExtra = tuning.ballControl.noiseDirDegTurnExtra;
      liveSimTuning.ballControl.noiseDistFrac = tuning.ballControl.noiseDistFrac;
      liveSimTuning.ballControlRad = { ...tuning.ballControlRad };
    } else {
      liveSimTuning.ballControl.noiseDirDegBase = 0;
      liveSimTuning.ballControl.noiseDirDegSprintExtra = 0;
      liveSimTuning.ballControl.noiseDirDegTurnExtra = 0;
      liveSimTuning.ballControl.noiseDistFrac = 0;
      liveSimTuning.ballControlRad = {
        ...liveSimTuning.ballControlRad,
        noiseDirBase: 0,
        noiseDirSprintExtra: 0,
        noiseDirTurnExtra: 0,
      };
    }
  },
  onDribbleGuidanceToggle: (en) => {
    liveSimTuning.ballControl.guidancePull = en ? tuning.ballControl.guidancePull : 0;
  },
  onGiveBall: () => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      const fx = Math.sin(matchState.players.rotY[idx]);
      const fz = Math.cos(matchState.players.rotY[idx]);
      const px = matchState.players.pos[idx * 3];
      const pz = matchState.players.pos[idx * 3 + 2];
      resetBall(
        matchState,
        liveSimTuning,
        px + fx * liveSimTuning.ballControl.holdDistance,
        pz + fz * liveSimTuning.ballControl.holdDistance
      );
      matchState.ball.possessor = idx;
      syncPrevTransforms(matchState);
    });
  },
  onReleaseBall: () => {
    queuedSimActions.push(() => {
      matchState.ball.possessor = -1;
      matchState.ball.possessionTime = 0;
      matchState.ball.releaseTimer = 0;
    });
  },
  onServe: (kind) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      if (kind === 'ground') serve(matchState, idx, 15, 0.15, 15, liveSimTuning);
      else if (kind === 'thigh') serve(matchState, idx, 15, 0.7, 15, liveSimTuning);
      else if (kind === 'chest') serve(matchState, idx, 15, 1.55, 15, liveSimTuning);
      else if (kind === 'high') serve(matchState, idx, 15, 2.2, 15, liveSimTuning);
      else if (kind === 'fast') serve(matchState, idx, 15, 0.15, 25, liveSimTuning);
      else if (kind === 'poor') {
        matchState.players.controlStat[idx] = 0.25;
        serve(matchState, idx, 15, 0.15, 25, liveSimTuning);
      }
    });
  },
  onPossMarkersToggle: (v) => possessionView.setMarkersVisible(v),
  onPossLineToggle: (v) => possessionView.setLineVisible(v),
  onAssistLevelChange: (lvl) => {
    liveSimTuning.passing.assistLevel = lvl;
  },
  onThroughHoldModeChange: (mode) => {
    liveSimTuning.passing.throughHoldMode = mode;
  },
  onChargeSecondsChange: (sec) => {
    liveSimTuning.passing.chargeSeconds = sec;
  },
  onTapMaxSecondsChange: (sec) => {
    liveSimTuning.passing.tapMaxSeconds = sec;
  },
  onPassStatChange: (stat) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) matchState.players.passStat[idx] = stat;
    });
  },
  onPassErrorMultChange: (mult) => {
    setPassingDebugFlags({ errorMult: mult });
  },
  onReceiverLockChange: (v) => {
    setPassingDebugFlags({ receiverLock: v });
  },
  onLaneAvoidChange: (v) => {
    setPassingDebugFlags({ laneAvoidance: v });
  },
  onAutoSwitchChange: (v) => {
    setPassingDebugFlags({ autoSwitch: v });
  },
  onPassVisToggle: (vis) => {
    if (vis.rings !== undefined) passView.setShowRings(vis.rings);
    if (vis.lines !== undefined) passView.setShowLines(vis.lines);
    if (vis.landing !== undefined) passView.setShowLanding(vis.landing);
  },
  onExecutePassPreset: (preset) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      if (preset === 'groundTap') requestAction(matchState, idx, BTN_PASS, 0.3, true, liveSimTuning, pitchGeo);
      else if (preset === 'groundHold') requestAction(matchState, idx, BTN_PASS, 0.5, false, liveSimTuning, pitchGeo);
      else if (preset === 'driven') requestAction(matchState, idx, BTN_PASS, 0.9, false, liveSimTuning, pitchGeo);
      else if (preset === 'throughTap') requestAction(matchState, idx, BTN_THROUGH, 0.3, true, liveSimTuning, pitchGeo);
      else if (preset === 'throughLoft') requestAction(matchState, idx, BTN_THROUGH, 0.6, false, liveSimTuning, pitchGeo);
      else if (preset === 'lobTap') requestAction(matchState, idx, BTN_LOB, 0.3, true, liveSimTuning, pitchGeo);
      else if (preset === 'lobHold') requestAction(matchState, idx, BTN_LOB, 0.6, false, liveSimTuning, pitchGeo);
      else if (preset === 'crossNear') requestAction(matchState, idx, BTN_LOB, 0.3, true, liveSimTuning, pitchGeo, 0, 1);
      else if (preset === 'crossSpot') requestAction(matchState, idx, BTN_LOB, 0.3, true, liveSimTuning, pitchGeo, 1, 0);
      else if (preset === 'crossFar') requestAction(matchState, idx, BTN_LOB, 0.3, true, liveSimTuning, pitchGeo, 0, -1);
    });
  },
  onClearPassActions: () => {
    queuedSimActions.push(() => {
      matchState.players.actionState.fill(0);
      matchState.players.actionTimer.fill(0);
      matchState.players.queuedButton.fill(0);
      matchState.players.queuedTimer.fill(0);
      matchState.players.intentX.fill(0);
      matchState.players.intentZ.fill(0);
      matchState.players.intentSprint.fill(0);
      matchState.ball.intendedReceiver = -1;
    });
  },
  onRunnerToggle: (flags) => {
    if (flags.diagonal !== undefined) runnerFlags.diagonal = flags.diagonal;
    if (flags.touchline !== undefined) runnerFlags.touchline = flags.touchline;
  },
  onOneTouchFeed: (kind) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      if (kind === 'ground14') serve(matchState, idx, 12, 0.15, 14, liveSimTuning);
      else if (kind === 'chest') serve(matchState, idx, 12, 1.5, 15, liveSimTuning);
    });
  },
  onShootStatChange: (stat) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) matchState.players.shootStat[idx] = stat;
    });
  },
  onShotErrorMultChange: (mult) => {
    setShootingDebugFlags({ errorMult: mult });
  },
  onAimLockChange: (v) => {
    setShootingDebugFlags({ aimLock: v });
  },
  onKnuckleChange: (v) => {
    setShootingDebugFlags({ knuckle: v });
  },
  onShotVisToggle: (vis) => {
    shotView.setOptions(vis);
  },
  onShotDistanceChange: (dist) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      const gx = pitchGeo.halfLength;
      const pz = matchState.players.pos[idx * 3 + 2];
      const px = gx - dist;
      matchState.players.pos[idx * 3] = px;
      const rot = Math.atan2(-pz, gx - px);
      matchState.players.rotY[idx] = rot;
      matchState.players.heading[idx] = rot;
      if (matchState.ball.possessor === idx) {
        matchState.ball.pos[0] = px + Math.sin(rot) * liveSimTuning.ballControl.holdDistance;
        matchState.ball.pos[2] = pz + Math.cos(rot) * liveSimTuning.ballControl.holdDistance;
      }
    });
  },
  onExecuteShotPreset: (preset) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      if (preset === 'normalTap') requestAction(matchState, idx, BTN_SHOOT, 0.5, true, liveSimTuning, pitchGeo, 1, 0, 0);
      else if (preset === 'power07') requestAction(matchState, idx, BTN_SHOOT, 0.7, false, liveSimTuning, pitchGeo, 1, 0, 0);
      else if (preset === 'sweet080') requestAction(matchState, idx, BTN_SHOOT, 0.80, false, liveSimTuning, pitchGeo, 1, 0, 0);
      else if (preset === 'finesse06') requestAction(matchState, idx, BTN_SHOOT, 0.6, false, liveSimTuning, pitchGeo, 1, 0, FINESSE);
      else if (preset === 'dip08') requestAction(matchState, idx, BTN_SHOOT, 0.8, false, liveSimTuning, pitchGeo, 1, 0, DIP);
      else if (preset === 'low06') requestAction(matchState, idx, BTN_SHOOT, 0.6, false, liveSimTuning, pitchGeo, 1, 0, LOW);
      else if (preset === 'chip04') requestAction(matchState, idx, BTN_SHOOT, 0.4, false, liveSimTuning, pitchGeo, 1, 0, CHIP);
      else if (preset === 'volley') requestAction(matchState, idx, BTN_SHOOT, 0.6, false, liveSimTuning, pitchGeo, 1, 0, 0);
      else if (preset === 'headerShot') {
        if (matchState.ball.possessor >= 0 || matchState.ball.contact === 1) {
          serve(matchState, idx, 8, 2.05, 12, liveSimTuning);
        }
        pendingGuiPressed |= 4;
      } else if (preset === 'clearance') {
        requestAction(matchState, idx, BTN_SHOOT, 0.5, true, liveSimTuning, pitchGeo, -1, 0, 0);
      }
    });
  },
  onShotServe: (kind) => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      if (kind === 'cross') serve(matchState, idx, 8, 2.05, 12, liveSimTuning);
      else if (kind === 'bounce') serve(matchState, idx, 10, 1.4, 12, liveSimTuning);
      else if (kind === 'waist') serve(matchState, idx, 10, 0.9, 13, liveSimTuning);
      else if (kind === 'knee') serve(matchState, idx, 10, 0.55, 13, liveSimTuning);
    });
  },
  onFireShotBatch: () => {
    const idx = findControlledIndex(matchState);
    const sx = idx >= 0 ? matchState.players.pos[idx * 3] : undefined;
    const sz = idx >= 0 ? matchState.players.pos[idx * 3 + 2] : undefined;
    const b = runShotBatch({
      tuning: liveSimTuning,
      geometry: pitchGeo,
      count: 20,
      dirX: 1,
      dirZ: 0.08,
      startX: sx,
      startZ: sz,
    });
    console.table([b]);
    return `Shots(20): onTgt=${b.onTargetPct.toFixed(0)}% goals=${b.goals} spd=${b.meanSpeed.toFixed(1)} tGoal=${b.meanTimeToGoal.toFixed(2)}s miss=${b.meanMissDist.toFixed(2)}m`;
  },
  onActionForceProcedural: (v) => {
    characterView?.getActionLayer().setForceProcedural(v);
  },
  onActionTailToggle: (v) => {
    characterView?.getActionLayer().setTailEnabled(v);
  },
  onActionStripRootY: (v) => {
    characterView?.getActionLayer().setStripRootY(v);
  },
  onActionSpeedRatioWarn: (v) => {
    characterView?.getActionLayer().setSpeedRatioWarn(v);
  },
  liveSimTuning,
  onForceTackle: () => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) requestTackle(matchState, idx, -1, false, liveSimTuning);
    });
  },
  onForceSlide: () => {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx >= 0) {
        requestSlide(
          matchState,
          idx,
          Math.sin(matchState.players.rotY[idx]),
          Math.cos(matchState.players.rotY[idx]),
          liveSimTuning
        );
      }
    });
  },
  onDefendVisToggle: (v) => defendView.setVisible(v),
  onGkVisToggle: (v) => gkView.setVisible(v),
  onFireGkShots: () => {
    const r = runGkShotBatch(liveSimTuning, pitchGeo, { shots: 50 });
    console.table([r]);
    return `GK(50): saves=${r.saves}/${r.onTarget} (${(r.saveRate * 100).toFixed(0)}%) C/P/T/Pm/F=${r.saveKinds.join('/')}`;
  },
  onRunPenaltySeries: () => {
    const r = runPenaltySeries(liveSimTuning, pitchGeo, 50);
    console.table([r]);
    return `Pen(50): saves=${r.saves} goals=${r.goals} (${(r.saveRate * 100).toFixed(0)}%)`;
  },
  onResetDiscipline: () => {
    queuedSimActions.push(() => {
      matchState.discipline.yellow.fill(0);
      matchState.discipline.red.fill(0);
      matchState.discipline.foulsA = 0;
      matchState.discipline.foulsB = 0;
      matchState.discipline.lastFoulTick = -1;
      matchState.discipline.lastFoulSeverity = 0;
    });
  },
  onMatchEnabledChange: (v) => {
    queuedSimActions.push(() => {
      matchState.match.enabled = v ? 1 : 0;
    });
  },
  onMatchVisToggle: (v) => matchView.setVisible(v),
  onJumpClock: (sec) => {
    queuedSimActions.push(() => {
      matchState.clock.gameSeconds = sec;
    });
  },
  onSkipCelebration: () => {
    queuedSimActions.push(() => {
      matchState.match.celebrateTimer = 0;
    });
  },
  onAutoExecuteRestart: () => {
    queuedSimActions.push(() => {
      if (matchState.match.takerIndex >= 0) {
        executeRestartFor(matchState, matchState.match.takerIndex, liveSimTuning, pitchGeo);
      }
    });
  },
  onRestartMatch: () => {
    queuedSimActions.push(() => {
      matchState.score.A = 0;
      matchState.score.B = 0;
      matchState.clock.gameSeconds = 0;
      matchState.match.flip = 0;
      matchState.match.half = 1;
      matchState.match.enabled = 1;
      setupKickoff(matchState, 0, liveSimTuning, pitchGeo);
    });
  },
  onActionPreviewClip: (key) => {
    characterView?.getActionLayer().setPreviewClip(key);
  },
  onActionPreviewScale: (scale) => {
    characterView?.getActionLayer().setPreviewTimeScale(scale);
  },
  onActionPreviewPauseAtContact: (v) => {
    characterView?.getActionLayer().setPreviewPauseAtContact(v);
  },
  onMeasureActionClips: () => {
    if (!characterView) return 'Character view not loaded';
    const ctx = characterView.getActionMeasureContext();
    lastActionMeasureReport = runActionMeasureTool(ctx.charCfg, ctx.instance0);
    return lastActionMeasureReport.summary;
  },
  onApplyActionMarkers: () => {
    if (!characterView) return 'Character view not loaded';
    if (!lastActionMeasureReport) {
      const ctx = characterView.getActionMeasureContext();
      lastActionMeasureReport = runActionMeasureTool(ctx.charCfg, ctx.instance0);
    }
    const { charCfg } = characterView.getActionMeasureContext();
    if (charCfg.actions && lastActionMeasureReport.suggested) {
      Object.assign(charCfg.actions, lastActionMeasureReport.suggested);
      return 'Applied action markers live';
    }
    return 'No action markers to apply';
  },
  onCopyActionJson: () => {
    if (!lastActionMeasureReport) return 'Run Measure action clips first';
    navigator.clipboard?.writeText(lastActionMeasureReport.json).catch(() => {});
    return 'Copied action JSON to clipboard';
  },
  onAllPlayersKick: () => {
    queuedSimActions.push(() => {
      for (let k = 1; k <= 6; k++) {
        matchState.players.actionState[k] = 2; // WINDUP
        matchState.players.actionTimer[k] = 0.25;
        matchState.players.actionDuration[k] = 0.25;
        matchState.players.actionClipKind[k] = k % 2 === 0 ? 3 : 1;
        matchState.players.kickFoot[k] = 1;
      }
    });
  },
});

function showPauseOverlay() {
  loop.pause();
  deviceInput.clearAll();
  pausedOverlay.style.display = 'flex';
}

function resumeFromPause() {
  if (!loop.isPaused()) return;
  pausedOverlay.style.display = 'none';
  loop.resume();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) showPauseOverlay();
});

window.addEventListener('blur', () => {
  showPauseOverlay();
});

pausedOverlay.addEventListener('click', (event) => {
  if (event.target === pausedOverlay) resumeFromPause();
});

window.addEventListener('keydown', (event) => {
  if (
    loop.isPaused() &&
    (event.key === 'p' || event.key === 'P' || event.key === ' ' || event.key === 'Enter')
  ) {
    event.preventDefault();
    resumeFromPause();
    return;
  }

  if (!loop.isPaused() && (event.key === 'p' || event.key === 'P')) {
    event.preventDefault();
    showPauseOverlay();
    return;
  }

  if (event.code.startsWith('F') && event.code.length === 2) {
    const idx = Number.parseInt(event.code.slice(1), 10) - 1;
    if (idx >= 0 && idx < SCENARIOS.length) {
      event.preventDefault();
      loadScenarioByIndex(idx);
      return;
    }
  }

  const target = /** @type {HTMLElement | null} */ (event.target);
  const tag = target ? target.tagName : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    return;
  }

  if (event.key === 'Tab') {
    event.preventDefault();
    cycleControlledPlayer(event.shiftKey ? 1 : 0);
    return;
  }

  if (event.key === 'c' || event.key === 'C') {
    cameraRig.cycleMode();
    debugPanel.setCameraMode(cameraRig.getMode());
    return;
  }

  if (event.key === 'g' || event.key === 'G') {
    const next = viewMode === 'Characters' ? 'Capsules' : 'Characters';
    viewMode = next;
    const useChars = next === 'Characters' && characterView !== null;
    playersView.setCapsulesVisible(!useChars);
    if (characterView) characterView.setVisible(useChars);
    debugPanel.setViewMode(useChars ? 'Characters' : 'Capsules');
    return;
  }

  if (event.key === 'v' || event.key === 'V') {
    cameraRig.toggleFollowMode();
    debugPanel.setFollowMode(cameraRig.getFollowMode());
    return;
  }

  if (event.key === 'b' || event.key === 'B') {
    queueCurrentKick();
    return;
  }

  if (event.key === 'r' || event.key === 'R') {
    queueResetBall();
    return;
  }

  if (event.key === 'h' || event.key === 'H') {
    queuedSimActions.push(() => {
      const idx = findControlledIndex(matchState);
      if (idx < 0) return;
      const fx = Math.sin(matchState.players.rotY[idx]);
      const fz = Math.cos(matchState.players.rotY[idx]);
      const px = matchState.players.pos[idx * 3];
      const pz = matchState.players.pos[idx * 3 + 2];
      resetBall(
        matchState,
        liveSimTuning,
        px + fx * liveSimTuning.ballControl.holdDistance,
        pz + fz * liveSimTuning.ballControl.holdDistance
      );
      matchState.ball.possessor = idx;
      syncPrevTransforms(matchState);
    });
    return;
  }

  if (event.code.startsWith('Digit') && event.code.length === 6) {
    const idx = Number.parseInt(event.code.slice(5), 10) - 1;
    if (idx >= 0 && idx < SCENARIOS.length) {
      loadScenarioByIndex(idx);
    }
  }
});

gameScene.engine.runRenderLoop(() => {
  const timeMult = matchState.match.enabled === 1 ? matchState.match.timeScale : 1;
  const rawDtSeconds = (gameScene.engine.getDeltaTime() / 1000) * labOptions.timeScale * timeMult;
  if (!loop.isPaused()) {
    latestSample = deviceInput.sample(rawDtSeconds, cameraRig.getViewYaw());
    isFirstSubstepOfFrame = true;
  }
  loop.frame(rawDtSeconds);
});
