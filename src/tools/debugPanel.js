// @ts-check
import GUI from 'lil-gui';
import { EVENT_TYPES } from '../sim/events.js';
import {
  LOCO_STATES,
  ACTION_STATES,
  PASS_TYPES,
  SHOT_TYPES,
  TACKLE_STATES,
  GK_STATES,
} from '../sim/state.js';
import { computeStaminaMult, computeVSprintMax, strideLengthAt, cyclesPerSecondAt } from '../sim/locomotion.js';
import { computeTouchInterval } from '../sim/dribbleMath.js';
import { computeCharge } from '../sim/passMath.js';
import { getLastKickTelemetry } from '../sim/passing.js';
import { getLastShotTelemetry } from '../sim/shooting.js';
import ballPresets from '../config/ballPresets.json' with { type: 'json' };

const LOCO_STATE_NAMES = ['IDLE', 'WALK', 'JOG', 'SPRINT', 'TURN', 'JOCKEY'];
const TOUCH_TYPE_NAMES = ['DRIBBLE', 'TURN', 'KNOCKON', 'TRAP', 'DEFLECT', 'HOLD'];
const TRAP_TYPE_NAMES = ['GROUND', 'THIGH', 'CHEST', 'POOR'];
const ACTION_STATE_NAMES = ['NONE', 'CHARGING', 'WINDUP', 'FOLLOW'];
const PASS_TYPE_NAMES = ['NONE', 'GROUND', 'DRIVEN', 'LOFT', 'CROSS', 'THROUGH', 'THROUGH_LOFT'];
const SHOT_TYPE_NAMES = ['NONE', 'NORMAL', 'POWER', 'FINESSE', 'DIP', 'CHIP', 'LOW', 'VOLLEY', 'HDR_SHOT', 'HDR_PASS', 'CLEAR', 'HDR_CLR'];
const TACKLE_STATE_NAMES = ['NONE', 'WINDUP', 'ACTIVE', 'RECOVER', 'SLIDE', 'GETUP', 'FALL'];
const GK_STATE_NAMES = ['NONE', 'SET', 'RUSH', 'CLOSE_DOWN', 'REACT', 'DIVE', 'RECOVER', 'HOLD', 'DISTRIBUTE', 'CLEAR', 'PENALTY_SET'];

/**
 * @typedef {Object} KickParams
 * @property {number} speed
 * @property {number} elevation
 * @property {number} azimuth
 * @property {number} backspin
 * @property {number} curve
 * @property {'A' | 'B'} team
 */

/**
 * @typedef {Object} LabMetrics
 * @property {number} flightTime
 * @property {number} forwardDist
 * @property {number} maxHeight
 * @property {number | null} timeAt30m
 * @property {number | null} devAt30m
 */

/**
 * @typedef {Object} DebugPanelOptions
 * @property {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @property {{ jogSpeed: number, accel0: number, turnPenalty180: number }} livePlayerCfg
 * @property {number} seed
 * @property {Array<{ id: string, label: string }>} scenarios
 * @property {number} initialBallScale
 * @property {import('../camera/cameraRig.js').CameraMode} initialCameraMode
 * @property {import('../camera/cameraRig.js').FollowMode} initialFollowMode
 * @property {import('../render/quality.js').QualityTier} initialQualityTier
 * @property {KickParams} kickParams
 * @property {{ autoResetSec: number, timeScale: number }} labOptions
 * @property {{ infiniteStamina: boolean }} locoOptions
 * @property {(mode: import('../camera/cameraRig.js').CameraMode) => void} onCameraModeChange
 * @property {(follow: import('../camera/cameraRig.js').FollowMode) => void} onFollowModeChange
 * @property {(enabled: boolean) => void} onCameraDebugDrawChange
 * @property {(tier: import('../render/quality.js').QualityTier) => void} onQualityTierChange
 * @property {(scale: number) => void} onBallScaleChange
 * @property {(scenarioIndex: number) => void} onLoadScenario
 * @property {(preset: { name: string, speed: number, el: number, az?: number, backspin: number, curve: number, startY?: number, startX?: number, startZ?: number, aimPoint?: 'postLeft' | 'postRight' | 'topCorner' }) => void} onApplyPreset
 * @property {() => void} onKick
 * @property {() => void} onResetBall
 * @property {() => void} onResetScore
 * @property {(toggles: { trail?: boolean, bounces?: boolean, aim?: boolean, vectors?: boolean }) => void} onLabVisualToggle
 * @property {(toggles: { course?: boolean, trail?: boolean }) => void} onLocoVisualToggle
 * @property {(playerIdx: number) => void} onSelectControlledPlayer
 * @property {(stat: number) => void} onSpeedStatChange
 * @property {() => void} onResetStamina
 * @property {(scriptId: number) => string} onRunLocoScript
 * @property {(mode: 'Characters' | 'Capsules') => void} onViewModeChange
 * @property {(tau: number) => void} onBlendTauChange
 * @property {(mult: number) => void} onPitchLeanMultChange
 * @property {(mult: number) => void} onRollLeanMultChange
 * @property {(enabled: boolean) => void} onLookAtEnabledChange
 * @property {(deg: number) => void} onLookAtMaxYawChange
 * @property {(deg: number) => void} onLookAtMaxPitchChange
 * @property {(all22: boolean) => void} onAnimateAll22Change
 * @property {() => string} onMeasureClips
 * @property {any} [liveSimTuning]
 * @property {() => void} [onForceTackle]
 * @property {() => void} [onForceSlide]
 * @property {(v: boolean) => void} [onDefendVisToggle]
 * @property {(v: boolean) => void} [onGkVisToggle]
 * @property {() => string} [onFireGkShots]
 * @property {() => string} [onRunPenaltySeries]
 * @property {() => void} [onResetDiscipline]
 * @property {(v: boolean) => void} [onMatchVisToggle]
 * @property {(v: boolean) => void} [onMatchEnabledChange]
 * @property {(sec: number) => void} [onJumpClock]
 * @property {() => void} [onSkipCelebration]
 * @property {() => void} [onAutoExecuteRestart]
 * @property {() => void} [onRestartMatch]
 * @property {() => void} onApplyMeasuredAnchors
 * @property {() => void} onCopyMeasuredJson
 * @property {(show: boolean) => void} onShowFootstepEventsChange
 * @property {(type: 'A' | 'B' | 'none') => void} onPossessionPreset
 * @property {(where: 'ownBox' | 'halfway' | 'oppBox' | 'corner') => void} onTeleportBall
 * @property {() => void} onSaveSnapshot
 * @property {() => void} onLoadSnapshot
 * @property {(enabled: boolean) => void} onBallControlEnabledChange
 * @property {(stat: number) => void} onControlStatChange
 * @property {(offset: number) => void} onTouchPhaseOffsetChange
 * @property {(mult: number) => void} onTouchDistMultChange
 * @property {(enabled: boolean) => void} onDribbleNoiseToggle
 * @property {(enabled: boolean) => void} onDribbleGuidanceToggle
 * @property {() => void} onGiveBall
 * @property {() => void} onReleaseBall
 * @property {(kind: 'ground' | 'thigh' | 'chest' | 'high' | 'fast' | 'poor') => void} onServe
 * @property {(v: boolean) => void} onPossMarkersToggle
 * @property {(v: boolean) => void} onPossLineToggle
 * @property {(lvl: 'high' | 'medium' | 'low' | 'manual') => void} onAssistLevelChange
 * @property {(mode: 'loft' | 'ground') => void} onThroughHoldModeChange
 * @property {(sec: number) => void} onChargeSecondsChange
 * @property {(sec: number) => void} onTapMaxSecondsChange
 * @property {(stat: number) => void} onPassStatChange
 * @property {(mult: number) => void} onPassErrorMultChange
 * @property {(v: boolean) => void} onReceiverLockChange
 * @property {(v: boolean) => void} onLaneAvoidChange
 * @property {(v: boolean) => void} onAutoSwitchChange
 * @property {(vis: { rings?: boolean, lines?: boolean, landing?: boolean }) => void} onPassVisToggle
 * @property {(preset: string) => void} onExecutePassPreset
 * @property {() => void} onClearPassActions
 * @property {(flags: { diagonal?: boolean, touchline?: boolean }) => void} onRunnerToggle
 * @property {(kind: 'ground14' | 'chest') => void} onOneTouchFeed
 * @property {(stat: number) => void} onShootStatChange
 * @property {(mult: number) => void} onShotErrorMultChange
 * @property {(v: boolean) => void} onAimLockChange
 * @property {(v: boolean) => void} onKnuckleChange
 * @property {(vis: { showAim?: boolean, showGrid?: boolean }) => void} onShotVisToggle
 * @property {(dist: number) => void} onShotDistanceChange
 * @property {(preset: string) => void} onExecuteShotPreset
 * @property {(kind: 'cross' | 'bounce' | 'waist' | 'knee') => void} onShotServe
 * @property {() => string} onFireShotBatch
 * @property {(v: boolean) => void} onActionForceProcedural
 * @property {(v: boolean) => void} onActionTailToggle
 * @property {(v: boolean) => void} onActionStripRootY
 * @property {(v: number) => void} onActionSpeedRatioWarn
 * @property {(key: string) => void} onActionPreviewClip
 * @property {(scale: number) => void} onActionPreviewScale
 * @property {(v: boolean) => void} onActionPreviewPauseAtContact
 * @property {() => string} onMeasureActionClips
 * @property {() => string} onApplyActionMarkers
 * @property {() => string} onCopyActionJson
 * @property {() => void} onAllPlayersKick
 */

/**
 * Create top-left monospace HUD and lil-gui debug panel.
 * Must be created/destroyed from main.js only.
 * @param {DebugPanelOptions} options
 */
export function createDebugPanel(options) {
  const {
  tuning,
  livePlayerCfg,
  seed,
  scenarios,
  initialBallScale,
  initialCameraMode,
  initialFollowMode,
  initialQualityTier,
  kickParams,
  labOptions,
  locoOptions,
  onCameraModeChange,
  onFollowModeChange,
  onCameraDebugDrawChange,
  onQualityTierChange,
  onBallScaleChange,
  onLoadScenario,
  onApplyPreset,
  onKick,
  onResetBall,
  onResetScore,
  onLabVisualToggle,
  onLocoVisualToggle,
  onSelectControlledPlayer,
  onSpeedStatChange,
  onResetStamina,
  onRunLocoScript,
  onViewModeChange,
  onBlendTauChange,
  onPitchLeanMultChange,
  onRollLeanMultChange,
  onLookAtEnabledChange,
  onLookAtMaxYawChange,
  onLookAtMaxPitchChange,
  onAnimateAll22Change,
  onMeasureClips,
  onApplyMeasuredAnchors,
  onCopyMeasuredJson,
  onShowFootstepEventsChange,
  onPossessionPreset,
  onTeleportBall,
  onSaveSnapshot,
  onLoadSnapshot,
  onBallControlEnabledChange,
  onControlStatChange,
  onTouchPhaseOffsetChange,
  onTouchDistMultChange,
  onDribbleNoiseToggle,
  onDribbleGuidanceToggle,
  onGiveBall,
  onReleaseBall,
  onServe,
  onPossMarkersToggle,
  onPossLineToggle,
  onAssistLevelChange,
  onThroughHoldModeChange,
  onChargeSecondsChange,
  onTapMaxSecondsChange,
  onPassStatChange,
  onPassErrorMultChange,
  onReceiverLockChange,
  onLaneAvoidChange,
  onAutoSwitchChange,
  onPassVisToggle,
  onExecutePassPreset,
  onClearPassActions,
  onRunnerToggle,
  onOneTouchFeed,
  onShootStatChange,
  onShotErrorMultChange,
  onAimLockChange,
  onKnuckleChange,
  onShotVisToggle,
  onShotDistanceChange,
  onExecuteShotPreset,
  onShotServe,
  onFireShotBatch,
  onActionForceProcedural,
  onActionTailToggle,
  onActionStripRootY,
  onActionSpeedRatioWarn,
  onActionPreviewClip,
  onActionPreviewScale,
  onActionPreviewPauseAtContact,
  onMeasureActionClips,
  onApplyActionMarkers,
  onCopyActionJson,
  onAllPlayersKick,
  } = options;
  const hudEl = document.createElement('div');
  hudEl.id = 'debug-hud';
  hudEl.style.position = 'fixed';
  hudEl.style.top = '10px';
  hudEl.style.left = '10px';
  hudEl.style.padding = '8px 12px';
  hudEl.style.background = 'rgba(0, 0, 0, 0.65)';
  hudEl.style.color = '#e6edf3';
  hudEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  hudEl.style.fontSize = '12px';
  hudEl.style.lineHeight = '1.45';
  hudEl.style.borderRadius = '6px';
  hudEl.style.pointerEvents = 'none';
  hudEl.style.whiteSpace = 'pre';
  hudEl.style.zIndex = '500';
  hudEl.style.display = tuning.debug.showHud ? 'block' : 'none';
  document.body.appendChild(hudEl);

  const gui = new GUI({ title: 'Phase 4 — Animation & Lab' });

  // Animation folder
  const animFolder = gui.addFolder('Animation (G: View)');
  const animGuiState = {
    viewMode: /** @type {'Characters' | 'Capsules'} */ ('Characters'),
    blendTau: tuning.anim.blendSmoothTau,
    pitchLeanMult: 1.0,
    rollLeanMult: 1.0,
    lookAtEnabled: true,
    lookAtMaxYawDeg: tuning.anim.lookAtMaxYawDeg,
    lookAtMaxPitchDeg: tuning.anim.lookAtMaxPitchDeg,
    animateAll22: true,
    showFootsteps: true,
    measureSummary: '—',
  };
  const cViewMode = animFolder
    .add(animGuiState, 'viewMode', ['Characters', 'Capsules'])
    .name('View mode (G)')
    .onChange((/** @type {'Characters' | 'Capsules'} */ v) => onViewModeChange(v));
  animFolder
    .add(animGuiState, 'blendTau', 0.01, 0.25, 0.01)
    .name('Blend tau (s)')
    .onChange((/** @type {number} */ v) => onBlendTauChange(v));
  animFolder
    .add(animGuiState, 'pitchLeanMult', 0, 2.5, 0.1)
    .name('Lean pitch mult')
    .onChange((/** @type {number} */ v) => onPitchLeanMultChange(v));
  animFolder
    .add(animGuiState, 'rollLeanMult', 0, 2.5, 0.1)
    .name('Lean roll mult')
    .onChange((/** @type {number} */ v) => onRollLeanMultChange(v));
  animFolder
    .add(animGuiState, 'lookAtEnabled')
    .name('Look-at ball')
    .onChange((/** @type {boolean} */ v) => onLookAtEnabledChange(v));
  animFolder
    .add(animGuiState, 'lookAtMaxYawDeg', 10, 60, 1)
    .name('LookAt max yaw')
    .onChange((/** @type {number} */ v) => onLookAtMaxYawChange(v));
  animFolder
    .add(animGuiState, 'lookAtMaxPitchDeg', 5, 35, 1)
    .name('LookAt max pitch')
    .onChange((/** @type {number} */ v) => onLookAtMaxPitchChange(v));
  animFolder
    .add(animGuiState, 'animateAll22')
    .name('Animate all 22')
    .onChange((/** @type {boolean} */ v) => onAnimateAll22Change(v));
  animFolder
    .add(animGuiState, 'showFootsteps')
    .name('Show footstep events')
    .onChange((/** @type {boolean} */ v) => onShowFootstepEventsChange(v));
  const cMeasureSummary = animFolder.add(animGuiState, 'measureSummary').name('Measured').disable();
  animFolder
    .add(
      {
        fn: () => {
          animGuiState.measureSummary = onMeasureClips();
          cMeasureSummary.updateDisplay();
        },
      },
      'fn'
    )
    .name('Measure clips');
  animFolder.add({ fn: () => onApplyMeasuredAnchors() }, 'fn').name('Apply anchors live');
  animFolder.add({ fn: () => onCopyMeasuredJson() }, 'fn').name('Copy JSON');

  // Locomotion folder
  const locoFolder = gui.addFolder('Locomotion (WASD / Shift / Z / Q / Tab)');
  const locoState = {
    controlledIdx: 9,
    speedStat: tuning.player.defaultSpeedStat,
    showCourse: true,
    showLocoTrail: true,
    scriptResult: '—',
  };
  /** @type {Record<string, number>} */
  const playerOpts = {};
  for (let i = 0; i < 22; i++) {
    playerOpts[`${i < 11 ? 'A' : 'B'} #${i}`] = i;
  }
  const cCtrlPlayer = locoFolder
    .add(locoState, 'controlledIdx', playerOpts)
    .name('Controlled (Tab)')
    .onChange((/** @type {number} */ v) => onSelectControlledPlayer(Number(v)));
  locoFolder
    .add(locoState, 'speedStat', 0.5, 1.0, 0.05)
    .name('speedStat')
    .onChange((/** @type {number} */ v) => onSpeedStatChange(v));
  locoFolder.add(locoOptions, 'infiniteStamina').name('Infinite stamina');
  locoFolder.add({ fn: () => onResetStamina() }, 'fn').name('Reset stamina');
  locoFolder.add(livePlayerCfg, 'jogSpeed', 3.0, 7.0, 0.1).name('jogSpeed');
  locoFolder.add(livePlayerCfg, 'accel0', 4.0, 14.0, 0.5).name('accel0');
  locoFolder.add(livePlayerCfg, 'turnPenalty180', 0.2, 0.9, 0.05).name('turnPenalty180');
  locoFolder
    .add(locoState, 'showCourse')
    .name('Show course')
    .onChange((/** @type {boolean} */ v) => onLocoVisualToggle({ course: v }));
  locoFolder
    .add(locoState, 'showLocoTrail')
    .name('Show loco trail')
    .onChange((/** @type {boolean} */ v) => onLocoVisualToggle({ trail: v }));

  const scriptsFolder = locoFolder.addFolder('Scripted Tests');
  const scriptResultCtrl = scriptsFolder.add(locoState, 'scriptResult').name('Result').disable();
  const scriptNames = [
    '1. Sprint from rest',
    '2. Jog from rest',
    '3. Stop from sprint',
    '4. 180 reversal',
    '5. 90 cut',
    '6. Stamina drain',
    '7. Jockey strafe',
  ];
  for (let i = 0; i < scriptNames.length; i++) {
    const id = i + 1;
    scriptsFolder
      .add(
        {
          fn: () => {
            locoState.scriptResult = onRunLocoScript(id);
            scriptResultCtrl.updateDisplay();
          },
        },
        'fn'
      )
      .name(scriptNames[i]);
  }

  // Camera & Quality
  const camFolder = gui.addFolder('Camera & Quality');
  const camState = {
    mode: initialCameraMode,
    followMode: initialFollowMode,
    debugDraw: false,
    quality: initialQualityTier,
  };
  const camModeController = camFolder
    .add(camState, 'mode', ['broadcast', 'dls', 'debugOrbit'])
    .name('Camera mode (C)')
    .onChange((/** @type {import('../camera/cameraRig.js').CameraMode} */ val) => {
      onCameraModeChange(val);
    });
  const followModeController = camFolder
    .add(camState, 'followMode', ['controlled', 'ball'])
    .name('Follow mode (V)')
    .onChange((/** @type {import('../camera/cameraRig.js').FollowMode} */ val) => {
      onFollowModeChange(val);
    });
  camFolder
    .add(camState, 'debugDraw')
    .name('Camera debug draw')
    .onChange((/** @type {boolean} */ val) => onCameraDebugDrawChange(val));
  camFolder
    .add(camState, 'quality', ['low', 'medium', 'high'])
    .name('Quality tier')
    .onChange((/** @type {import('../render/quality.js').QualityTier} */ val) => {
      onQualityTierChange(val);
    });

  // Ball Lab Kick controls (Kick moved from K to B)
  const kickFolder = gui.addFolder('Ball Lab Kick (B / R)');
  const cSpeed = kickFolder.add(kickParams, 'speed', 1, 40, 0.5).name('Speed (m/s)');
  const cEl = kickFolder.add(kickParams, 'elevation', -10, 60, 0.5).name('Elevation (deg)');
  const cAz = kickFolder.add(kickParams, 'azimuth', -90, 90, 0.5).name('Azimuth (deg)');
  const cBack = kickFolder.add(kickParams, 'backspin', -80, 80, 1).name('Backspin (rad/s)');
  const cCurve = kickFolder.add(kickParams, 'curve', -100, 100, 1).name('Curve (rad/s)');
  kickFolder.add(kickParams, 'team', ['A', 'B']).name('Team');
  kickFolder.add({ fn: () => onKick() }, 'fn').name('Kick (B)');
  kickFolder.add({ fn: () => onResetBall() }, 'fn').name('Reset ball (R)');
  kickFolder.add({ fn: () => onResetScore() }, 'fn').name('Reset score');
  kickFolder.close();

  /** @type {Array<{ name: string, speed: number, el: number, az?: number, backspin: number, curve: number, startY?: number, startX?: number, startZ?: number, aimPoint?: 'postLeft' | 'postRight' | 'topCorner' }>} */
  const PRESETS = /** @type {any} */ (ballPresets);
  const presetsFolder = gui.addFolder('Kick Presets');
  for (let i = 0; i < PRESETS.length; i++) {
    const p = PRESETS[i];
    presetsFolder.add({ fn: () => onApplyPreset(p) }, 'fn').name(p.name);
  }
  presetsFolder.close();

  const labFolder = gui.addFolder('Lab Visuals & Timing');
  const labVis = { trail: true, bounces: true, aim: true, vectors: true, ballScale: initialBallScale };
  labFolder.add(labOptions, 'timeScale', 0.1, 1.0, 0.05).name('Time scale');
  labFolder.add(labOptions, 'autoResetSec', 0, 10, 0.5).name('Auto-reset (s)');
  labFolder.add(labVis, 'ballScale', 1, 4, 0.1).name('Ball scale').onChange((/** @type {number} */ v) => onBallScaleChange(v));
  labFolder.add(labVis, 'trail').name('Show ball trail').onChange((/** @type {boolean} */ v) => onLabVisualToggle({ trail: v }));
  labFolder.add(labVis, 'bounces').name('Show bounces').onChange((/** @type {boolean} */ v) => onLabVisualToggle({ bounces: v }));
  labFolder.add(labVis, 'aim').name('Show aim line').onChange((/** @type {boolean} */ v) => onLabVisualToggle({ aim: v }));
  labFolder.add(labVis, 'vectors').name('Show vel/spin').onChange((/** @type {boolean} */ v) => onLabVisualToggle({ vectors: v }));
  labFolder.close();

  const camAidsFolder = gui.addFolder('Camera Test Aids');
  camAidsFolder.add({ fn: () => onPossessionPreset('A') }, 'fn').name('Possession: A striker');
  camAidsFolder.add({ fn: () => onPossessionPreset('B') }, 'fn').name('Possession: B striker');
  camAidsFolder.add({ fn: () => onPossessionPreset('none') }, 'fn').name('Possession: none');
  camAidsFolder.add({ fn: () => onTeleportBall('ownBox') }, 'fn').name('Ball -> Own box');
  camAidsFolder.add({ fn: () => onTeleportBall('halfway') }, 'fn').name('Ball -> Halfway');
  camAidsFolder.add({ fn: () => onTeleportBall('oppBox') }, 'fn').name('Ball -> Opposition box');
  camAidsFolder.add({ fn: () => onTeleportBall('corner') }, 'fn').name('Ball -> Near corner flag');
  camAidsFolder.close();

  const scenarioFolder = gui.addFolder('Scenarios (1-8 / F1-F8)');
  /** @type {Record<string, number>} */
  const scenarioOptions = {};
  for (let i = 0; i < scenarios.length; i++) {
    scenarioOptions[scenarios[i].label] = i;
  }
  const scenarioState = {
    selectedIndex: 0,
    load() {
      onLoadScenario(Number(scenarioState.selectedIndex));
    },
  };
  const scenarioController = scenarioFolder
    .add(scenarioState, 'selectedIndex', scenarioOptions)
    .name('Scenario');
  scenarioFolder.add(scenarioState, 'load').name('Load');
  scenarioFolder.close();

  /** @type {Array<{ type: number, a: number }>} */
  const pendingEvents = [];
  const eventsFolder = gui.addFolder('Emit Test Event');
  eventsFolder.add({ fn: () => pendingEvents.push({ type: EVENT_TYPES.BALL_KICKED, a: 18.2 }) }, 'fn').name('BALL_KICKED');
  eventsFolder.add({ fn: () => pendingEvents.push({ type: EVENT_TYPES.POST_HIT, a: 12.5 }) }, 'fn').name('POST_HIT');
  eventsFolder.add({ fn: () => pendingEvents.push({ type: EVENT_TYPES.GOAL_SCORED, a: 1.0 }) }, 'fn').name('GOAL_SCORED');
  eventsFolder.add({ fn: () => pendingEvents.push({ type: EVENT_TYPES.WHISTLE, a: 0.0 }) }, 'fn').name('WHISTLE');
  eventsFolder.close();

  const snapFolder = gui.addFolder('Snapshots & Tools');
  snapFolder.add({ fn: () => onSaveSnapshot() }, 'fn').name('Save snapshot');
  snapFolder.add({ fn: () => onLoadSnapshot() }, 'fn').name('Load snapshot');
  const controlsState = {
    showHud: tuning.debug.showHud,
    blockMainThread2s() {
      const start = performance.now();
      while (performance.now() - start < 2000) {
        // Intentional 2000 ms busy-wait to test dt clamping
      }
    },
    copySeedUrl() {
      const url = new URL(window.location.href);
      url.searchParams.set('seed', String(seed));
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url.toString()).catch(() => {});
      }
    },
  };
  snapFolder
    .add(controlsState, 'showHud')
    .name('Show HUD')
    .onChange((/** @type {boolean} */ val) => {
      hudEl.style.display = val ? 'block' : 'none';
    });
  snapFolder.add(controlsState, 'blockMainThread2s').name('Block main thread 2 s');
  snapFolder.add(controlsState, 'copySeedUrl').name('Copy seed URL');
  snapFolder.close();

  const dribbleFolder = gui.addFolder('Dribbling & Traps');
  const dribbleGuiState = {
    enabled: tuning.ballControl.enabled,
    controlStat: tuning.ballControl.controlStatDefault,
    touchPhaseOffset: tuning.ballControl.touchPhaseOffset,
    touchDistMult: 1.0,
    noise: true,
    guidance: true,
    markers: true,
    line: true,
  };
  dribbleFolder
    .add(dribbleGuiState, 'enabled')
    .name('ballControl.enabled')
    .onChange((/** @type {boolean} */ v) => onBallControlEnabledChange(v));
  dribbleFolder
    .add(dribbleGuiState, 'controlStat', 0.1, 1.0, 0.05)
    .name('Control stat')
    .onChange((/** @type {number} */ v) => onControlStatChange(v));
  dribbleFolder
    .add(dribbleGuiState, 'touchPhaseOffset', -0.1, 0.3, 0.01)
    .name('Touch phase offset')
    .onChange((/** @type {number} */ v) => onTouchPhaseOffsetChange(v));
  dribbleFolder
    .add(dribbleGuiState, 'touchDistMult', 0.5, 2.0, 0.05)
    .name('Touch dist mult')
    .onChange((/** @type {number} */ v) => onTouchDistMultChange(v));
  dribbleFolder
    .add(dribbleGuiState, 'noise')
    .name('Dribble noise')
    .onChange((/** @type {boolean} */ v) => onDribbleNoiseToggle(v));
  dribbleFolder
    .add(dribbleGuiState, 'guidance')
    .name('Close guidance')
    .onChange((/** @type {boolean} */ v) => onDribbleGuidanceToggle(v));
  dribbleFolder.add({ fn: () => onGiveBall() }, 'fn').name('Give ball (H)');
  dribbleFolder.add({ fn: () => onReleaseBall() }, 'fn').name('Release ball');
  dribbleFolder.add({ fn: () => onServe('ground') }, 'fn').name('Serve: Ground 15m/s');
  dribbleFolder.add({ fn: () => onServe('thigh') }, 'fn').name('Serve: Thigh');
  dribbleFolder.add({ fn: () => onServe('chest') }, 'fn').name('Serve: Chest');
  dribbleFolder.add({ fn: () => onServe('high') }, 'fn').name('Serve: High (>1.75m)');
  dribbleFolder.add({ fn: () => onServe('fast') }, 'fn').name('Serve: Fast 25m/s');
  dribbleFolder.add({ fn: () => onServe('poor') }, 'fn').name('Serve: Poor trap');
  dribbleFolder
    .add(dribbleGuiState, 'markers')
    .name('Show poss markers')
    .onChange((/** @type {boolean} */ v) => onPossMarkersToggle(v));
  dribbleFolder
    .add(dribbleGuiState, 'line')
    .name('Show poss-ball line')
    .onChange((/** @type {boolean} */ v) => onPossLineToggle(v));
  dribbleFolder.close();

  const passFolder = gui.addFolder('Passing');
  const passGuiState = {
    assistLevel: tuning.passing.assistLevel,
    throughHoldMode: tuning.passing.throughHoldMode,
    chargeSeconds: tuning.passing.chargeSeconds,
    tapMaxSeconds: tuning.passing.tapMaxSeconds,
    passStat: tuning.passing.passStatDefault,
    errorMult: 1.0,
    receiverLock: true,
    laneAvoidance: true,
    autoSwitch: true,
    rings: true,
    lines: true,
    landing: true,
    diagRunner: false,
    touchRunner: false,
  };
  passFolder.add(passGuiState, 'assistLevel', ['high', 'medium', 'low', 'manual']).name('Assist level').onChange((/** @type {any} */ v) => onAssistLevelChange(v));
  passFolder.add(passGuiState, 'throughHoldMode', ['loft', 'ground']).name('Through hold mode').onChange((/** @type {any} */ v) => onThroughHoldModeChange(v));
  passFolder.add(passGuiState, 'chargeSeconds', 0.25, 1.5, 0.05).name('Charge seconds').onChange((/** @type {number} */ v) => onChargeSecondsChange(v));
  passFolder.add(passGuiState, 'tapMaxSeconds', 0.05, 0.3, 0.01).name('Tap max (s)').onChange((/** @type {number} */ v) => onTapMaxSecondsChange(v));
  passFolder.add(passGuiState, 'passStat', 0.1, 1.0, 0.05).name('Pass stat').onChange((/** @type {number} */ v) => onPassStatChange(v));
  passFolder.add(passGuiState, 'errorMult', 0, 2, 0.1).name('Error mult (0=off)').onChange((/** @type {number} */ v) => onPassErrorMultChange(v));
  passFolder.add(passGuiState, 'receiverLock').name('Receiver lock').onChange((/** @type {boolean} */ v) => onReceiverLockChange(v));
  passFolder.add(passGuiState, 'laneAvoidance').name('Lane avoidance').onChange((/** @type {boolean} */ v) => onLaneAvoidChange(v));
  passFolder.add(passGuiState, 'autoSwitch').name('Auto switch').onChange((/** @type {boolean} */ v) => onAutoSwitchChange(v));
  passFolder.add(passGuiState, 'rings').name('Show pass rings').onChange((/** @type {boolean} */ v) => onPassVisToggle({ rings: v }));
  passFolder.add(passGuiState, 'lines').name('Show lane line').onChange((/** @type {boolean} */ v) => onPassVisToggle({ lines: v }));
  passFolder.add(passGuiState, 'landing').name('Show landing').onChange((/** @type {boolean} */ v) => onPassVisToggle({ landing: v }));
  passFolder.add(passGuiState, 'diagRunner').name('Scripted runner (T2)').onChange((/** @type {boolean} */ v) => onRunnerToggle({ diagonal: v }));
  passFolder.add(passGuiState, 'touchRunner').name('Touchline runner').onChange((/** @type {boolean} */ v) => onRunnerToggle({ touchline: v }));
  passFolder.add({ fn: () => onOneTouchFeed('ground14') }, 'fn').name('Feed: Ground 14m/s');
  passFolder.add({ fn: () => onOneTouchFeed('chest') }, 'fn').name('Feed: Chest');
  passFolder.add({ fn: () => onExecutePassPreset('groundTap') }, 'fn').name('Exec: Ground tap');
  passFolder.add({ fn: () => onExecutePassPreset('groundHold') }, 'fn').name('Exec: Ground hold 0.5');
  passFolder.add({ fn: () => onExecutePassPreset('driven') }, 'fn').name('Exec: Driven 0.9');
  passFolder.add({ fn: () => onExecutePassPreset('throughTap') }, 'fn').name('Exec: Through tap');
  passFolder.add({ fn: () => onExecutePassPreset('throughLoft') }, 'fn').name('Exec: Through loft 0.6');
  passFolder.add({ fn: () => onExecutePassPreset('lobTap') }, 'fn').name('Exec: Lob tap');
  passFolder.add({ fn: () => onExecutePassPreset('lobHold') }, 'fn').name('Exec: Lob hold 0.6');
  passFolder.add({ fn: () => onExecutePassPreset('crossNear') }, 'fn').name('Exec: Cross near');
  passFolder.add({ fn: () => onExecutePassPreset('crossSpot') }, 'fn').name('Exec: Cross spot');
  passFolder.add({ fn: () => onExecutePassPreset('crossFar') }, 'fn').name('Exec: Cross far');
  passFolder.add({ fn: () => onClearPassActions() }, 'fn').name('Clear actions');
  passFolder.close();

  const shootFolder = gui.addFolder('Shooting');
  const shootGuiState = {
    shootStat: tuning.shooting.shootStatDefault,
    errorMult: 1.0,
    aimLock: true,
    knuckle: true,
    showAim: true,
    showGrid: false,
    distance: 20,
  };
  shootFolder.add(shootGuiState, 'shootStat', 0.2, 1.0, 0.05).name('shootStat').onChange(onShootStatChange);
  shootFolder.add(shootGuiState, 'errorMult', 0, 2.0, 0.1).name('Error mult (0=off)').onChange(onShotErrorMultChange);
  shootFolder.add(shootGuiState, 'aimLock').name('Aim lock').onChange(onAimLockChange);
  shootFolder.add(shootGuiState, 'knuckle').name('Knuckle').onChange(onKnuckleChange);
  shootFolder.add(shootGuiState, 'showAim').name('Show aim marker').onChange((/** @type {boolean} */ v) => onShotVisToggle({ showAim: v }));
  shootFolder.add(shootGuiState, 'showGrid').name('Show goal grid').onChange((/** @type {boolean} */ v) => onShotVisToggle({ showGrid: v }));
  shootFolder.add(shootGuiState, 'distance', 8, 35, 1).name('Distance (m)').onChange(onShotDistanceChange);
  shootFolder.add({ fn: () => onExecuteShotPreset('normalTap') }, 'fn').name('Shot: Normal tap');
  shootFolder.add({ fn: () => onExecuteShotPreset('power07') }, 'fn').name('Shot: Power c=0.7');
  shootFolder.add({ fn: () => onExecuteShotPreset('sweet080') }, 'fn').name('Shot: Sweet spot c=0.80');
  shootFolder.add({ fn: () => onExecuteShotPreset('finesse06') }, 'fn').name('Shot: Finesse c=0.6');
  shootFolder.add({ fn: () => onExecuteShotPreset('dip08') }, 'fn').name('Shot: Dip c=0.8');
  shootFolder.add({ fn: () => onExecuteShotPreset('low06') }, 'fn').name('Shot: Low driven c=0.6');
  shootFolder.add({ fn: () => onExecuteShotPreset('chip04') }, 'fn').name('Shot: Chip c=0.4');
  shootFolder.add({ fn: () => onExecuteShotPreset('volley') }, 'fn').name('Shot: Volley');
  shootFolder.add({ fn: () => onExecuteShotPreset('headerShot') }, 'fn').name('Shot: Header');
  shootFolder.add({ fn: () => onExecuteShotPreset('clearance') }, 'fn').name('Shot: Clearance');
  shootFolder.add({ fn: () => onShotServe('cross') }, 'fn').name('Serve: Cross (headerLab)');
  shootFolder.add({ fn: () => onShotServe('bounce') }, 'fn').name('Serve: Bouncing (volleyLab)');
  shootFolder.add({ fn: () => onShotServe('waist') }, 'fn').name('Serve: Waist-high');
  shootFolder.add({ fn: () => onShotServe('knee') }, 'fn').name('Serve: Knee-high');
  shootFolder.add({ fn: () => { locoState.scriptResult = onFireShotBatch(); } }, 'fn').name('Fire 20 shots (seeded)');
  shootFolder.close();

  const actAnimFolder = gui.addFolder('Action animation');
  const actGuiState = {
    proceduralFallback: false,
    tailEnabled: true,
    stripRootY: true,
    speedRatioWarn: tuning.anim?.actions?.speedRatioWarn ?? 2.5,
    previewClip: 'none',
    previewScale: 1.0,
    pauseAtContact: false,
  };
  actAnimFolder.add(actGuiState, 'proceduralFallback').name('Procedural fallback').onChange(onActionForceProcedural);
  actAnimFolder.add(actGuiState, 'tailEnabled').name('Tail enabled').onChange(onActionTailToggle);
  actAnimFolder.add(actGuiState, 'stripRootY').name('Strip root Y').onChange(onActionStripRootY);
  actAnimFolder.add(actGuiState, 'speedRatioWarn', 1.5, 4.0, 0.1).name('Speed warn limit').onChange(onActionSpeedRatioWarn);
  actAnimFolder.add(actGuiState, 'previewClip', ['none', 'passShort', 'passLoft', 'shot', 'volley', 'header', 'trapGround', 'trapChest']).name('Preview clip').onChange(onActionPreviewClip);
  actAnimFolder.add(actGuiState, 'previewScale', 0.1, 2.0, 0.05).name('Preview speed').onChange(onActionPreviewScale);
  actAnimFolder.add(actGuiState, 'pauseAtContact').name('Pause at contact').onChange(onActionPreviewPauseAtContact);
  actAnimFolder.add({ fn: () => { locoState.scriptResult = onMeasureActionClips(); } }, 'fn').name('Measure action clips');
  actAnimFolder.add({ fn: () => { locoState.scriptResult = onApplyActionMarkers(); } }, 'fn').name('Apply markers live');
  actAnimFolder.add({ fn: () => { locoState.scriptResult = onCopyActionJson(); } }, 'fn').name('Copy JSON');
  actAnimFolder.add({ fn: () => onAllPlayersKick() }, 'fn').name('All players kick');
  actAnimFolder.close();

  function syncKickDisplays() {
    cSpeed.updateDisplay();
    cEl.updateDisplay();
    cAz.updateDisplay();
    cBack.updateDisplay();
    cCurve.updateDisplay();
  }

  /** @param {number} index */
  function setSelectedScenarioIndex(index) {
    scenarioState.selectedIndex = index;
    scenarioController.updateDisplay();
  }

  /** @param {import('../camera/cameraRig.js').CameraMode} mode */
  function setCameraMode(mode) {
    camState.mode = mode;
    camModeController.updateDisplay();
  }

  /** @param {import('../camera/cameraRig.js').FollowMode} follow */
  function setFollowMode(follow) {
    camState.followMode = follow;
    followModeController.updateDisplay();
  }

  const defFolder = gui.addFolder('Defending (U / N / I / Space)');
  const defGui = {
    enabled: options.liveSimTuning?.defending?.enabled ?? true,
    autoSwitch: options.liveSimTuning?.defending?.autoSwitch?.enabled ?? true,
    showVisuals: true,
  };
  defFolder
    .add(defGui, 'enabled')
    .name('Defending enabled')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.defending) options.liveSimTuning.defending.enabled = v;
    });
  defFolder
    .add(defGui, 'autoSwitch')
    .name('Auto-switch')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.defending?.autoSwitch) options.liveSimTuning.defending.autoSwitch.enabled = v;
    });
  defFolder
    .add(defGui, 'showVisuals')
    .name('Show cones/hitboxes/fouls')
    .onChange((/** @type {boolean} */ v) => options.onDefendVisToggle?.(v));
  defFolder.add({ fn: () => options.onForceTackle?.() }, 'fn').name('Force standing tackle');
  defFolder.add({ fn: () => options.onForceSlide?.() }, 'fn').name('Force slide tackle');
  defFolder.add({ fn: () => options.onResetDiscipline?.() }, 'fn').name('Reset discipline');
  defFolder.close();

  const gkFolder = gui.addFolder('Goalkeeper');
  const gkGui = {
    enabled: options.liveSimTuning?.goalkeeper?.enabled ?? true,
    reflex: options.liveSimTuning?.goalkeeper?.stats?.reflex ?? 0.75,
    handling: options.liveSimTuning?.goalkeeper?.stats?.handling ?? 0.75,
    reach: options.liveSimTuning?.goalkeeper?.stats?.reach ?? 1.0,
    showVisuals: true,
    batchResult: '—',
  };
  gkFolder
    .add(gkGui, 'enabled')
    .name('GK brain enabled')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.goalkeeper) options.liveSimTuning.goalkeeper.enabled = v;
    });
  gkFolder
    .add(gkGui, 'reflex', 0, 1, 0.05)
    .name('GK reflex')
    .onChange((/** @type {number} */ v) => {
      if (options.liveSimTuning?.goalkeeper?.stats) options.liveSimTuning.goalkeeper.stats.reflex = v;
    });
  gkFolder
    .add(gkGui, 'handling', 0, 1, 0.05)
    .name('GK handling')
    .onChange((/** @type {number} */ v) => {
      if (options.liveSimTuning?.goalkeeper?.stats) options.liveSimTuning.goalkeeper.stats.handling = v;
    });
  gkFolder
    .add(gkGui, 'reach', 0.7, 1.3, 0.05)
    .name('GK reachMult')
    .onChange((/** @type {number} */ v) => {
      if (options.liveSimTuning?.goalkeeper?.stats) options.liveSimTuning.goalkeeper.stats.reach = v;
    });
  gkFolder
    .add(gkGui, 'showVisuals')
    .name('Show GK visuals')
    .onChange((/** @type {boolean} */ v) => options.onGkVisToggle?.(v));
  const gkResCtrl = gkFolder.add(gkGui, 'batchResult').name('Batch result').disable();
  gkFolder
    .add(
      {
        fn: () => {
          gkGui.batchResult = options.onFireGkShots?.() ?? '—';
          gkResCtrl.updateDisplay();
        },
      },
      'fn'
    )
    .name('Fire 50 shots at keeper');
  gkFolder
    .add(
      {
        fn: () => {
          gkGui.batchResult = options.onRunPenaltySeries?.() ?? '—';
          gkResCtrl.updateDisplay();
        },
      },
      'fn'
    )
    .name('Penalty series (50)');
  gkFolder.close();

  const matchFolder = gui.addFolder('Match Rules');
  const matchGui = {
    enabled: false,
    humanTeam: 'A',
    realMinutes: options.liveSimTuning?.match?.realMinutes ?? 8,
    offside: options.liveSimTuning?.match?.offside?.enabled ?? true,
    fouls: options.liveSimTuning?.match?.fouls?.enforce ?? true,
    advantage: options.liveSimTuning?.match?.advantage?.enabled ?? true,
    showVisuals: true,
  };
  matchFolder
    .add(matchGui, 'enabled')
    .name('Rules enabled')
    .onChange((/** @type {boolean} */ v) => {
      if (options.onMatchEnabledChange) options.onMatchEnabledChange(v);
    });
  matchFolder
    .add(matchGui, 'humanTeam', ['A', 'B'])
    .name('Human team')
    .onChange((/** @type {string} */ v) => {
      if (options.liveSimTuning?.match) options.liveSimTuning.match.humanTeam = v === 'A' ? 0 : 1;
    });
  matchFolder
    .add(matchGui, 'realMinutes', 2, 20, 1)
    .name('Real minutes')
    .onChange((/** @type {number} */ v) => {
      if (options.liveSimTuning?.match) options.liveSimTuning.match.realMinutes = v;
    });
  matchFolder
    .add(matchGui, 'offside')
    .name('Offside')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.match?.offside) options.liveSimTuning.match.offside.enabled = v;
    });
  matchFolder
    .add(matchGui, 'fouls')
    .name('Enforce fouls')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.match?.fouls) options.liveSimTuning.match.fouls.enforce = v;
    });
  matchFolder
    .add(matchGui, 'advantage')
    .name('Advantage')
    .onChange((/** @type {boolean} */ v) => {
      if (options.liveSimTuning?.match?.advantage) options.liveSimTuning.match.advantage.enabled = v;
    });
  matchFolder
    .add(matchGui, 'showVisuals')
    .name('Show match visuals')
    .onChange((/** @type {boolean} */ v) => options.onMatchVisToggle?.(v));
  matchFolder.add({ fn: () => options.onJumpClock?.(2690) }, 'fn').name('Jump to 44:50');
  matchFolder.add({ fn: () => options.onJumpClock?.(5390) }, 'fn').name('Jump to 89:50');
  matchFolder.add({ fn: () => options.onSkipCelebration?.() }, 'fn').name('Skip celebration');
  matchFolder.add({ fn: () => options.onAutoExecuteRestart?.() }, 'fn').name('Auto-execute restart');
  matchFolder.add({ fn: () => options.onRestartMatch?.() }, 'fn').name('Restart match');
  matchFolder.close();

  /** @param {number} idx */
  function setControlledPlayerIndex(idx) {
    locoState.controlledIdx = idx;
    cCtrlPlayer.updateDisplay();
  }

  /** @param {'Characters' | 'Capsules'} mode */
  function setViewMode(mode) {
    animGuiState.viewMode = mode;
    cViewMode.updateDisplay();
  }

  /**
   * Update HUD text once per render frame.
   * @param {number} fps
   * @param {import('../core/loop.js').LoopStats} stats
   * @param {boolean} paused
   * @param {import('../sim/state.js').MatchState} state
   * @param {string} snapshotStatus
   * @param {{ mode: string, followMode: string, D: number, lookAhead: number }} camHud
   * @param {LabMetrics} metrics
   * @param {{ wIdle: number, wWalk: number, wJog: number, wSprint: number, leanPitch: number, leanRoll: number }} animStats
   * @param {{ skateL: number, skateR: number, skatePct: number }} skateStats
   * @param {number} frameMs
   * @param {{ sepNow: number, sepMean3s: number, sepMax3s: number, lastTouchType: number, lastTrapQ: number, lastTrapType: number }} dribbleStats
   * @param {{ phase: string, clipKind: number, clipTime: number, weight: number, speedRatio: number, speedWarn: boolean, kickFoot: number, reactType: number, reactTimer: number, clipName: string, contactMeanDist: number, contactMaxDist: number, contactMeanErr: number }} [actionStats]
   */
  function update(
    fps,
    stats,
    paused,
    state,
    snapshotStatus,
    camHud,
    metrics,
    animStats,
    skateStats,
    frameMs,
    dribbleStats,
    actionStats
  ) {
    if (hudEl.style.display === 'none') return;

    let ctrlIdx = -1;
    for (let i = 0; i < state.players.count; i++) {
      if (state.players.controlledBy[i] === 0) {
        ctrlIdx = i;
        break;
      }
    }

    let playerLine = 'Player: none';
    if (ctrlIdx >= 0) {
      const p = state.players;
      const spd = p.speed[ctrlIdx];
      const vMax = computeVSprintMax(p.speedStat[ctrlIdx], tuning.player);
      const stam = p.stamina[ctrlIdx];
      const sMult = computeStaminaMult(stam, tuning.player);
      const stName = LOCO_STATE_NAMES[p.locoState[ctrlIdx]] ?? String(p.locoState[ctrlIdx]);
      const sLen = strideLengthAt(spd, tuning);
      const cps = cyclesPerSecondAt(spd, tuning);
      const nSteps = spd >= tuning.ballControl.sprintTouchSpeedFraction * vMax ? 2 : 1;
      const tNext = spd >= tuning.ballControl.holdSpeedMax ? computeTouchInterval(spd, nSteps, tuning) - p.touchTimer[ctrlIdx] : 0;
      const touchName = dribbleStats.lastTouchType >= 0 ? (TOUCH_TYPE_NAMES[dribbleStats.lastTouchType] ?? '-') : '-';
      const trapName = dribbleStats.lastTrapType >= 0 ? (TRAP_TYPE_NAMES[dribbleStats.lastTrapType] ?? '-') : '-';
      playerLine =
        `Player #${ctrlIdx} (${p.team[ctrlIdx] === 0 ? 'A' : 'B'}): ${stName} | spd=${spd.toFixed(2)}/${vMax.toFixed(2)} | stam=${(stam * 100).toFixed(0)}% (x${sMult.toFixed(2)})\n` +
        `Stride: ph=${p.stridePhase[ctrlIdx].toFixed(2)} cps=${cps.toFixed(2)} len=${sLen.toFixed(2)}m | W:[I${animStats.wIdle.toFixed(2)} W${animStats.wWalk.toFixed(2)} J${animStats.wJog.toFixed(2)} S${animStats.wSprint.toFixed(2)}]\n` +
        `Lean: P=${(animStats.leanPitch * 57.3).toFixed(1)}d R=${(animStats.leanRoll * 57.3).toFixed(1)}d | Skate: L=${skateStats.skateL.toFixed(2)} R=${skateStats.skateR.toFixed(2)} (${skateStats.skatePct.toFixed(1)}%)\n` +
        `Poss: #${state.ball.possessor} (${state.ball.possessionTime.toFixed(2)}s) | Sep: ${dribbleStats.sepNow.toFixed(2)}m (3s avg ${dribbleStats.sepMean3s.toFixed(2)} max ${dribbleStats.sepMax3s.toFixed(2)}) | Touches: ${p.touchStepCounter[ctrlIdx]} next=${Math.max(0, tNext).toFixed(2)}s\n` +
        `Touch: ${touchName} | Trap: q=${dribbleStats.lastTrapQ.toFixed(2)} (${trapName}) | Ctrl=${p.controlStat[ctrlIdx].toFixed(2)} Lock=${p.possessionLockout[ctrlIdx].toFixed(2)}/${p.actionLock[ctrlIdx].toFixed(2)} Shield=${p.shieldSide[ctrlIdx]} KO=${p.knockOnTimer[ctrlIdx].toFixed(2)}/${p.knockOnCooldown[ctrlIdx].toFixed(2)}\n` +
        (() => {
          const tel = getLastKickTelemetry();
          const st = getLastShotTelemetry();
          const aName = ACTION_STATE_NAMES[p.actionState[ctrlIdx]] ?? 'NONE';
          const cVal = p.actionState[ctrlIdx] === ACTION_STATES.CHARGING ? computeCharge(p.chargeTime[ctrlIdx], tuning.passing) : p.queuedCharge[ctrlIdx];
          const pName = PASS_TYPE_NAMES[tel.passType] ?? 'NONE';
          const sName = SHOT_TYPE_NAMES[st.shotType] ?? 'NONE';
          const barFill = Math.round(cVal * 10);
          const sweetTag = st.sweetSpot ? ' [SWEET!]' : ' [SS:78-85%]';
          const bar = '[' + '#'.repeat(barFill) + '-'.repeat(10 - barFill) + ']';
          return (
            `Pass: ${aName}(${p.actionTimer[ctrlIdx].toFixed(2)}s) btn=${p.chargeButton[ctrlIdx]} c=${cVal.toFixed(2)} ${bar}${sweetTag} | Last=${pName} spd=${tel.speed.toFixed(1)} el=${tel.elevDeg.toFixed(1)}d\n` +
            `Shot: ${sName} tgt=(${st.targetY.toFixed(2)},${st.targetZ.toFixed(2)}) az=${st.azimuthDeg.toFixed(1)}d el=${st.elevationDeg.toFixed(1)}d sig=${st.sigmaDeg.toFixed(1)}d onTgt=${st.onTarget} spd=${st.ballSpeed.toFixed(1)} d=${st.distanceToGoal.toFixed(1)}m t=${st.flightTimeEst.toFixed(2)}s | Hdr=${st.headerEligible ? 'OK' : '-'} eta=${st.headerEta.toFixed(2)} jumpY=${p.jumpY[ctrlIdx].toFixed(2)}\n` +
            (actionStats
              ? `Action: ${actionStats.phase} kind=${actionStats.clipKind}(${actionStats.clipName || '-'}) t=${actionStats.clipTime.toFixed(2)}s w=${actionStats.weight.toFixed(2)} spdX=${actionStats.speedRatio.toFixed(2)}${actionStats.speedWarn ? '[WARN]' : ''} foot=${actionStats.kickFoot === 0 ? 'L' : 'R'} react=${actionStats.reactType}(${actionStats.reactTimer.toFixed(2)}s) | CMet: d=${actionStats.contactMeanDist.toFixed(2)}/${actionStats.contactMaxDist.toFixed(2)}m err=${actionStats.contactMeanErr.toFixed(2)}f`
              : '')
          );
        })();
    }

    const b = state.ball;
    const bSpeed = Math.hypot(b.vel[0], b.vel[1], b.vel[2]);
    const ballStateStr =
      b.goalLatched === 1 ? 'LATCHED' : b.sleeping === 1 ? 'SLEEP' : b.contact === 1 ? 'ROLL' : 'AIR';

    const pl = state.players;
    const disc = state.discipline;
    const defLine =
      ctrlIdx >= 0
        ? `Def: ${TACKLE_STATE_NAMES[pl.tackleState[ctrlIdx]] ?? 'NONE'}(${pl.tackleTimer[ctrlIdx].toFixed(2)}s) slideCD=${pl.slideCooldown[ctrlIdx].toFixed(2)} stretchCD=${pl.stretchCooldown[ctrlIdx].toFixed(2)} | Fouls A:${disc?.foulsA ?? 0} B:${disc?.foulsB ?? 0} lastSev=${(disc?.lastFoulSeverity ?? 0).toFixed(2)}`
        : '';
    const gkIdx = ctrlIdx >= 0 && pl.team[ctrlIdx] === 0 ? 11 : 0;
    const gkLine = `GK #${gkIdx}: ${GK_STATE_NAMES[pl.gkState[gkIdx]] ?? 'SET'} react=${pl.gkReact[gkIdx].toFixed(2)}s lock=${pl.gkLock[gkIdx].toFixed(2)}s hold=${pl.gkHoldTimer[gkIdx].toFixed(2)}s tgt=(${pl.gkTargetX[gkIdx].toFixed(1)},${pl.gkTargetZ[gkIdx].toFixed(1)})`;
    const m = state.match;
    let activeA = 0;
    let activeB = 0;
    for (let k = 0; k < 11; k++) if (pl.active[k] === 1) activeA++;
    for (let k = 11; k < 22; k++) if (pl.active[k] === 1) activeB++;
    const matchLine = m?.enabled
      ? `Match: H${m.half} flip=${m.flip} dead=${m.deadBall} live=${m.live} rst=${m.restartKind}(T${m.restartTeam} #${m.takerIndex} ${m.autoTimer.toFixed(1)}s) off=${m.offside.active} adv=${m.advantage.active}(${m.advantage.timer.toFixed(1)}s) ${activeA}v${activeB}`
      : 'Match: off (lab mode)';

    hudEl.textContent =
      `FPS: ${fps.toFixed(1)} (${frameMs.toFixed(2)}ms) | Phys: ${stats.physicsTicksPerSec.toFixed(1)}/s | Logic: ${stats.logicTicksPerSec.toFixed(1)}/s | Paused: ${paused}\n` +
      `Tick: ${state.meta.tick} | Phase: ${state.phase} | Score: A ${state.score.A} - ${state.score.B} B | Snap: ${snapshotStatus}\n` +
      `${playerLine}\n` +
      `${defLine}\n` +
      `${gkLine}\n` +
      `${matchLine}\n` +
      `Ball: ${ballStateStr} spd=${bSpeed.toFixed(1)} Fwd=${metrics.forwardDist.toFixed(1)}m | Cam: ${camHud.mode}/${camHud.followMode} D=${camHud.D.toFixed(1)}\n` +
      `Script: ${locoState.scriptResult}\n` +
      `Keys: WASD Move | J Pass | K Through | O Lob | L Shoot (+E/F/T/Y) | U Tackle/Jockey | N Poke | I Slide | Space/Tab Switch | Q Jockey | H Ball | R Reset | P Pause`;
  }

  function destroy() {
    gui.destroy();
    hudEl.remove();
  }

  return {
    update,
    syncKickDisplays,
    setSelectedScenarioIndex,
    setCameraMode,
    setFollowMode,
    setControlledPlayerIndex,
    setViewMode,
    popPendingEvents: () => pendingEvents.splice(0, pendingEvents.length),
    destroy,
  };
}
