// @ts-check
import { createRng } from './rng.js';
import { createEventQueue } from './events.js';
import { getFormationPositions, ROLES } from './formations.js';

export { ROLES };

/** @readonly */
export const PHASES = Object.freeze({
  PRE_MATCH: 'PRE_MATCH',
  KICKOFF: 'KICKOFF',
  OPEN_PLAY: 'OPEN_PLAY',
  OUT_OF_BOUNDS: 'OUT_OF_BOUNDS',
  THROW_IN: 'THROW_IN',
  GOAL_KICK: 'GOAL_KICK',
  CORNER: 'CORNER',
  FREE_KICK: 'FREE_KICK',
  PENALTY: 'PENALTY',
  GOAL_SCORED: 'GOAL_SCORED',
  HALF_TIME: 'HALF_TIME',
  FULL_TIME: 'FULL_TIME',
});

/** @readonly */
export const LOCO_STATES = Object.freeze({
  IDLE: 0,
  WALK: 1,
  JOG: 2,
  SPRINT: 3,
  TURN: 4,
  JOCKEY: 5,
});

/** @readonly */
export const ACTION_STATES = Object.freeze({
  NONE: 0,
  CHARGING: 1,
  WINDUP: 2,
  FOLLOW: 3,
});

/** @readonly */
export const PASS_TYPES = Object.freeze({
  NONE: 0,
  GROUND: 1,
  DRIVEN: 2,
  LOFT: 3,
  CROSS: 4,
  THROUGH: 5,
  THROUGH_LOFT: 6,
});

/** @readonly */
export const SHOT_TYPES = Object.freeze({
  NONE: 0,
  NORMAL: 1,
  POWER: 2,
  FINESSE: 3,
  DIP: 4,
  CHIP: 5,
  LOW: 6,
  VOLLEY: 7,
  HEADER_SHOT: 8,
  HEADER_PASS: 9,
  CLEARANCE: 10,
  HEADER_CLEAR: 11,
});

/** @readonly */
export const ACTION_CLIPS = Object.freeze({
  NONE: 0,
  PASS_SHORT: 1,
  PASS_LOFT: 2,
  SHOT: 3,
  VOLLEY: 4,
  HEADER: 5,
  TRAP_GROUND: 6,
  TRAP_THIGH: 7,
  TRAP_CHEST: 8,
  TACKLE_STAND: 9,
  THROW: 10,
});

/** @readonly */
export const RESTART_KINDS = Object.freeze({
  NONE: 0,
  KICKOFF: 1,
  THROW_IN: 2,
  GOAL_KICK: 3,
  CORNER: 4,
  FREE_KICK: 5,
  PENALTY: 6,
});

/** @readonly */
export const STOP_REASONS = Object.freeze({
  NONE: 0,
  OUT_TOUCH: 1,
  OUT_GOAL_LINE: 2,
  FOUL: 3,
  OFFSIDE: 4,
  GOAL: 5,
  HALF_TIME: 6,
  FULL_TIME: 7,
  ADVANTAGE_RECALL: 8,
});

/** @readonly */
export const BANNERS = Object.freeze({
  NONE: 0,
  GOAL: 1,
  OFFSIDE: 2,
  FOUL: 3,
  YELLOW: 4,
  RED: 5,
  THROW_IN: 6,
  GOAL_KICK: 7,
  CORNER: 8,
  FREE_KICK: 9,
  PENALTY: 10,
  HALF_TIME: 11,
  FULL_TIME: 12,
  ADVANTAGE: 13,
});

/** @readonly */
export const TACKLE_STATES = Object.freeze({
  NONE: 0,
  WINDUP: 1,
  ACTIVE: 2,
  RECOVER: 3,
  SLIDE: 4,
  GETUP: 5,
  FALL: 6,
});

/** @readonly */
export const TACKLE_OUTCOMES = Object.freeze({
  MISS: 0,
  WON_LOOSE: 1,
  WON_KEEP: 2,
  FOUL: 3,
});

/** @readonly */
export const GK_STATES = Object.freeze({
  NONE: 0,
  SET: 1,
  RUSH: 2,
  CLOSE_DOWN: 3,
  REACT: 4,
  DIVE: 5,
  RECOVER: 6,
  HOLD: 7,
  DISTRIBUTE: 8,
  CLEAR: 9,
  PENALTY_SET: 10,
});

/** @readonly */
export const GK_DIVES = Object.freeze({
  NONE: 0,
  LOW: 1,
  HIGH: 2,
  STEP: 3,
  REFLEX: 4,
});

/** @readonly */
export const SAVE_KINDS = Object.freeze({
  CATCH: 0,
  PARRY: 1,
  TIP: 2,
  PALM: 3,
  FUMBLE: 4,
});

/**
 * Pure mapping from PASS_TYPES to ACTION_CLIPS.
 * @param {number} passType
 * @returns {number}
 */
export function actionClipKindForPass(passType) {
  if (
    passType === PASS_TYPES.GROUND ||
    passType === PASS_TYPES.DRIVEN ||
    passType === PASS_TYPES.THROUGH
  ) {
    return ACTION_CLIPS.PASS_SHORT;
  }
  if (
    passType === PASS_TYPES.LOFT ||
    passType === PASS_TYPES.CROSS ||
    passType === PASS_TYPES.THROUGH_LOFT
  ) {
    return ACTION_CLIPS.PASS_LOFT;
  }
  return ACTION_CLIPS.NONE;
}

/**
 * Pure mapping from SHOT_TYPES to ACTION_CLIPS.
 * @param {number} shotType
 * @returns {number}
 */
export function actionClipKindForShot(shotType) {
  if (shotType === SHOT_TYPES.VOLLEY) return ACTION_CLIPS.VOLLEY;
  if (
    shotType === SHOT_TYPES.HEADER_SHOT ||
    shotType === SHOT_TYPES.HEADER_PASS ||
    shotType === SHOT_TYPES.HEADER_CLEAR
  ) {
    return ACTION_CLIPS.HEADER;
  }
  if (shotType !== SHOT_TYPES.NONE) return ACTION_CLIPS.SHOT;
  return ACTION_CLIPS.NONE;
}

/**
 * Unified pure mapping from action type + category flag to ACTION_CLIPS.
 * @param {number} actionType
 * @param {boolean} isShot
 * @returns {number}
 */
export function actionClipKindFor(actionType, isShot) {
  return isShot ? actionClipKindForShot(actionType) : actionClipKindForPass(actionType);
}

/**
 * Choose kicking foot (0 = left, 1 = right) from facing angle and ball bearing.
 * Right if Y-up cross(facing, bearing) <= 0 (ball on right side or tie); else left.
 * @param {number} rotY
 * @param {number} px
 * @param {number} pz
 * @param {number} bx
 * @param {number} bz
 * @returns {number}
 */
export function chooseKickFoot(rotY, px, pz, bx, bz) {
  const dx = bx - px;
  const dz = bz - pz;
  if (dx * dx + dz * dz < 1e-8) return 1;
  const fx = Math.sin(rotY);
  const fz = Math.cos(rotY);
  const crossY = fz * dx - fx * dz;
  return crossY <= 0 ? 1 : 0;
}

/** @readonly */
export const TASKS = Object.freeze({
  NONE: 0,
  RECEIVE: 1,
  SCRIPTED: 2,
});

/**
 * Facing convention: rotY = 0 faces +Z, heading theta gives (sin theta, cos theta).
 * Team A attacks +X -> rotY = +Math.PI / 2.
 * Team B attacks -X -> rotY = -Math.PI / 2.
 */
export const TEAM_A_FACING_Y = Math.PI / 2;
export const TEAM_B_FACING_Y = -Math.PI / 2;

/**
 * @typedef {ReturnType<typeof createMatchState>} MatchState
 */

/**
 * Create the full JSON-serializable match state (typed arrays + plain objects).
 * @param {number} seed
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function createMatchState(seed, tuning, geometry) {
  const playerCount = 22;
  const inputSlots = 4;
  const team = new Uint8Array(playerCount);
  const role = new Uint8Array(playerCount);
  const pos = new Float64Array(playerCount * 3);
  const prevPos = new Float64Array(playerCount * 3);
  const vel = new Float64Array(playerCount * 3);
  const rotY = new Float64Array(playerCount);
  const prevRotY = new Float64Array(playerCount);
  const animState = new Uint8Array(playerCount);
  const animTime = new Float32Array(playerCount);
  const stamina = new Float32Array(playerCount);
  const controlledBy = new Int8Array(playerCount);
  const task = new Uint8Array(playerCount);
  const locoState = new Uint8Array(playerCount);
  const turnTimer = new Float32Array(playerCount);
  const turnDuration = new Float32Array(playerCount);
  const turnTargetSpeed = new Float32Array(playerCount);
  const speedStat = new Float32Array(playerCount);
  const heading = new Float64Array(playerCount);
  const speed = new Float32Array(playerCount);
  const stridePhase = new Float32Array(playerCount);
  const prevStridePhase = new Float32Array(playerCount);
  const footContact = new Uint8Array(playerCount);
  const accelLong = new Float32Array(playerCount);
  const headingRate = new Float32Array(playerCount);
  const touchStepCounter = new Uint8Array(playerCount);
  const touchTimer = new Float32Array(playerCount);
  const possessionLockout = new Float32Array(playerCount);
  const actionLock = new Float32Array(playerCount);
  const knockOnTimer = new Float32Array(playerCount);
  const knockOnCooldown = new Float32Array(playerCount);
  const deflectCooldown = new Float32Array(playerCount);
  const controlStat = new Float32Array(playerCount);
  const shieldSide = new Float32Array(playerCount);
  const prevTouchPhaseIndex = new Int16Array(playerCount);
  const actionState = new Uint8Array(playerCount);
  const actionType = new Uint8Array(playerCount);
  const actionTimer = new Float32Array(playerCount);
  const chargeTime = new Float32Array(playerCount);
  const chargeButton = new Uint8Array(playerCount);
  const queuedType = new Uint8Array(playerCount);
  const shootStat = new Float32Array(playerCount);
  const shotType = new Uint8Array(playerCount);
  const shotModifier = new Uint8Array(playerCount);
  const jumpY = new Float32Array(playerCount);
  const jumpVy = new Float32Array(playerCount);
  const jumpState = new Uint8Array(playerCount);
  const aerialTarget = new Int8Array(playerCount);
  const headerTimer = new Float32Array(playerCount);
  const shotLockout = new Float32Array(playerCount);
  const sweetSpot = new Uint8Array(playerCount);
  const actionDuration = new Float32Array(playerCount);
  const kickFoot = new Uint8Array(playerCount);
  const actionClipKind = new Uint8Array(playerCount);
  const reactType = new Uint8Array(playerCount);
  const reactTimer = new Float32Array(playerCount);
  const reactDuration = new Float32Array(playerCount);
  const jumpVy0 = new Float32Array(playerCount);
  const queuedTimer = new Float32Array(playerCount);
  const queuedCharge = new Float32Array(playerCount);
  const queuedButton = new Uint8Array(playerCount);
  const coyoteTimer = new Float32Array(playerCount);
  const pendingReceiver = new Int8Array(playerCount);
  const oneTouch = new Uint8Array(playerCount);
  const intentX = new Float32Array(playerCount);
  const intentZ = new Float32Array(playerCount);
  const intentSprint = new Uint8Array(playerCount);
  const passStat = new Float32Array(playerCount);
  const assistTarget = new Int8Array(playerCount);
  const assistScore = new Float32Array(playerCount);
  const receiveTimer = new Float32Array(playerCount);
  const laneAvoidTimer = new Float32Array(playerCount);
  const tackleState = new Uint8Array(playerCount);
  const tackleTimer = new Float32Array(playerCount);
  const tackleType = new Uint8Array(playerCount);
  const tackleTarget = new Int8Array(playerCount);
  const slideSpeed = new Float32Array(playerCount);
  const slideDirX = new Float32Array(playerCount);
  const slideDirZ = new Float32Array(playerCount);
  const slideTime = new Float32Array(playerCount);
  const slideFirstContact = new Uint8Array(playerCount);
  const slideCooldown = new Float32Array(playerCount);
  const fallTimer = new Float32Array(playerCount);
  const blowByTimer = new Float32Array(playerCount);
  const stretchTimer = new Float32Array(playerCount);
  const stretchCooldown = new Float32Array(playerCount);
  const speedCap = new Float32Array(playerCount);
  const tackleStat = new Float32Array(playerCount);
  const dribbleStat = new Float32Array(playerCount);
  const strengthStat = new Float32Array(playerCount);
  const gkState = new Uint8Array(playerCount);
  const gkTimer = new Float32Array(playerCount);
  const gkLock = new Float32Array(playerCount);
  const gkReact = new Float32Array(playerCount);
  const gkDiveDirX = new Float32Array(playerCount);
  const gkDiveDirZ = new Float32Array(playerCount);
  const gkDiveTime = new Float32Array(playerCount);
  const gkDiveSpeed = new Float32Array(playerCount);
  const gkHandsY = new Float32Array(playerCount);
  const gkDiveKind = new Uint8Array(playerCount);
  const gkTargetX = new Float32Array(playerCount);
  const gkTargetZ = new Float32Array(playerCount);
  const gkPlannedSave = new Uint8Array(playerCount);
  const gkHoldTimer = new Float32Array(playerCount);
  const gkPenaltySide = new Int8Array(playerCount);
  const gkReflex = new Float32Array(playerCount);
  const gkHandling = new Float32Array(playerCount);
  const gkReachMult = new Float32Array(playerCount);
  const active = new Uint8Array(playerCount);
  const fouledTick = new Int32Array(playerCount);
  const restartRole = new Uint8Array(playerCount);

  for (let i = 0; i < 11; i++) {
    team[i] = 0;
    rotY[i] = TEAM_A_FACING_Y;
    heading[i] = TEAM_A_FACING_Y;
  }
  for (let i = 11; i < playerCount; i++) {
    team[i] = 1;
    rotY[i] = TEAM_B_FACING_Y;
    heading[i] = TEAM_B_FACING_Y;
  }
  stamina.fill(1.0);
  speedStat.fill(tuning.player.defaultSpeedStat);
  controlStat.fill(tuning.ballControl.controlStatDefault);
  passStat.fill(tuning.passing.passStatDefault);
  pendingReceiver.fill(-1);
  assistTarget.fill(-1);
  controlledBy.fill(-1);

  getFormationPositions('4-4-2', 'A', geometry, pos, role, 0);
  getFormationPositions('4-4-2', 'B', geometry, pos, role, 11);

  // Assign slot 0 to first striker (ROLES.ST) of team A via role lookup
  for (let i = 0; i < playerCount; i++) {
    if (team[i] === 0 && role[i] === ROLES.ST) {
      controlledBy[i] = 0;
      break;
    }
  }

  prevPos.set(pos);
  prevRotY.set(rotY);

  const ballRadius = tuning.ball.radius;
  const ballPos = new Float64Array([0, ballRadius, 0]);
  const ballPrevPos = new Float64Array([0, ballRadius, 0]);

  shootStat.fill(tuning.shooting.shootStatDefault);
  aerialTarget.fill(-1);
  tackleTarget.fill(-1);
  tackleStat.fill(tuning.defending.tackleStatDefault);
  dribbleStat.fill(tuning.defending.dribbleStatDefault);
  strengthStat.fill(tuning.defending.strengthStatDefault);
  gkPenaltySide.fill(2);
  gkReflex.fill(tuning.goalkeeper.stats.reflex);
  gkHandling.fill(tuning.goalkeeper.stats.handling);
  gkReachMult.fill(tuning.goalkeeper.stats.reach);
  gkState[0] = GK_STATES.SET;
  gkState[11] = GK_STATES.SET;
  active.fill(1);
  fouledTick.fill(-1);
  const lastSwitchTick = new Int32Array(inputSlots);
  lastSwitchTick.fill(-10000);
  return {
    meta: {
      seed,
      tick: 0,
      logicTick: 0,
      simTime: 0,
    },
    rng: createRng(seed),
    phase: /** @type {string} */ (PHASES.PRE_MATCH),
    clock: {
      gameSeconds: 0,
      half: 1,
      stoppageSeconds: 0,
      running: false,
    },
    score: { A: 0, B: 0 },
    ball: {
      pos: ballPos,
      vel: new Float64Array(3),
      angVel: new Float64Array(3),
      quat: new Float64Array([0, 0, 0, 1]),
      prevPos: ballPrevPos,
      prevQuat: new Float64Array([0, 0, 0, 1]),
      lastTouchTeam: -1,
      lastTouchPlayer: -1,
      lastTouchTick: -1,
      possessor: -1,
      possessionTime: 0,
      releaseTimer: 0,
      intendedReceiver: -1,
      passerTeam: -1,
      passFlightTimer: 0,
      passType: 0,
      knuckleAmp: 0,
      knuckleFreq: 0,
      knucklePhase: 0,
      flightTime: 0,
      lastShotTeam: -1,
      goalLatched: 0,
      contact: 1,
      bounceCooldown: 0,
      sleeping: 1,
      bounceCount: 0,
      lastGoalSide: 0,
      netStretch: 0,
    },
    players: {
      count: playerCount,
      team,
      role,
      pos,
      prevPos,
      vel,
      rotY,
      prevRotY,
      animState,
      animTime,
      stamina,
      controlledBy,
      task,
      locoState,
      turnTimer,
      turnDuration,
      turnTargetSpeed,
      speedStat,
      heading,
      speed,
      stridePhase,
      prevStridePhase,
      footContact,
      accelLong,
      headingRate,
      touchStepCounter,
      touchTimer,
      possessionLockout,
      actionLock,
      knockOnTimer,
      knockOnCooldown,
      deflectCooldown,
      controlStat,
      shieldSide,
      prevTouchPhaseIndex,
      actionState,
      actionType,
      actionTimer,
      chargeTime,
      chargeButton,
      queuedType,
      queuedTimer,
      queuedCharge,
      queuedButton,
      coyoteTimer,
      pendingReceiver,
      oneTouch,
      intentX,
      intentZ,
      intentSprint,
      passStat,
      assistTarget,
      assistScore,
      receiveTimer,
      laneAvoidTimer,
      shootStat,
      shotType,
      shotModifier,
      jumpY,
      jumpVy,
      jumpState,
      aerialTarget,
      headerTimer,
      shotLockout,
      sweetSpot,
      actionDuration,
      kickFoot,
      actionClipKind,
      reactType,
      reactTimer,
      reactDuration,
      jumpVy0,
      tackleState,
      tackleTimer,
      tackleType,
      tackleTarget,
      slideSpeed,
      slideDirX,
      slideDirZ,
      slideTime,
      slideFirstContact,
      slideCooldown,
      fallTimer,
      blowByTimer,
      stretchTimer,
      stretchCooldown,
      speedCap,
      tackleStat,
      dribbleStat,
      strengthStat,
      gkState,
      gkTimer,
      gkLock,
      gkReact,
      gkDiveDirX,
      gkDiveDirZ,
      gkDiveTime,
      gkDiveSpeed,
      gkHandsY,
      gkDiveKind,
      gkTargetX,
      gkTargetZ,
      gkPlannedSave,
      gkHoldTimer,
      gkPenaltySide,
      gkReflex,
      gkHandling,
      gkReachMult,
      active,
      fouledTick,
      restartRole,
    },
    match: {
      enabled: 0,
      flip: 0,
      phaseSeconds: 0,
      stopReason: /** @type {number} */ (STOP_REASONS.NONE),
      restartKind: /** @type {number} */ (RESTART_KINDS.NONE),
      restartTeam: 0,
      restartX: 0,
      restartZ: 0,
      takerIndex: -1,
      freezeTimer: 0,
      celebrateTimer: 0,
      autoTimer: 0,
      restartAITimer: 0,
      deadBall: 0,
      live: 0,
      indirect: 0,
      indirectTouches: 0,
      kickoffTeam: 0,
      half: 1,
      halfEnded: 0,
      clockRunning: 0,
      clockAccum: 0,
      stoppageAccum: 0,
      stoppageAdded: 0,
      noThreatTimer: 0,
      timeScale: 1,
      humanTeam: tuning.match?.humanTeam ?? 0,
      advantage: {
        active: 0,
        team: 0,
        timer: 0,
        fouler: -1,
        victim: -1,
        severity: 0,
        x: 0,
        z: 0,
        card: 0,
        shotOffTarget: 0,
      },
      pendingFoul: {
        has: 0,
        fouler: -1,
        victim: -1,
        severity: 0,
        x: 0,
        z: 0,
        tick: -1,
        card: 0,
      },
      offside: {
        active: 0,
        team: 0,
        tick: -1,
        kicker: -1,
        ballU: 0,
        secondLastU: 0,
        mask: new Uint8Array(playerCount),
        uAtKick: new Float32Array(playerCount),
        exempt: 0,
      },
      lastOut: { x: 0, z: 0, kind: /** @type {number} */ (RESTART_KINDS.NONE) },
      goalLog: new Int16Array(32),
      goalCount: 0,
      banner: /** @type {number} */ (BANNERS.NONE),
      bannerTimer: 0,
    },
    discipline: {
      yellow: new Uint8Array(playerCount),
      red: new Uint8Array(playerCount),
      foulsA: 0,
      foulsB: 0,
      lastFoulTick: -1,
      lastFoulSeverity: 0,
    },
    inputs: {
      moveX: new Float32Array(inputSlots),
      moveY: new Float32Array(inputSlots),
      sprint: new Uint8Array(inputSlots),
      jockey: new Uint8Array(inputSlots),
      held: new Uint16Array(inputSlots),
      pressed: new Uint16Array(inputSlots),
      released: new Uint16Array(inputSlots),
      dirX: new Float32Array(inputSlots),
      dirZ: new Float32Array(inputSlots),
      jockeyTargetX: new Float32Array(inputSlots),
      jockeyTargetZ: new Float32Array(inputSlots),
      jockeyHasTarget: new Uint8Array(inputSlots),
      lastSwitchTick,
    },
    events: createEventQueue(tuning.events.capacity),
    scenario: { id: '' },
  };
}

/**
 * Reset all 4 input slots to zero (zero allocation).
 * @param {MatchState} state
 */
export function clearInputs(state) {
  const inp = state.inputs;
  inp.moveX.fill(0);
  inp.moveY.fill(0);
  inp.sprint.fill(0);
  inp.jockey.fill(0);
  inp.held.fill(0);
  inp.pressed.fill(0);
  inp.released.fill(0);
  inp.dirX.fill(0);
  inp.dirZ.fill(0);
  inp.jockeyTargetX.fill(0);
  inp.jockeyTargetZ.fill(0);
  inp.jockeyHasTarget.fill(0);
  inp.lastSwitchTick.fill(-10000);
}

/**
 * Reset player locomotion arrays and inputs (used by scenarios).
 * @param {MatchState} state
 */
export function resetPlayersLocomotion(state) {
  const p = state.players;
  p.heading.set(p.rotY);
  p.speed.fill(0);
  p.locoState.fill(LOCO_STATES.IDLE);
  p.animState.fill(LOCO_STATES.IDLE);
  p.stamina.fill(1.0);
  p.turnTimer.fill(0);
  p.turnDuration.fill(0);
  p.turnTargetSpeed.fill(0);
  p.stridePhase.fill(0);
  p.prevStridePhase.fill(0);
  p.footContact.fill(0);
  p.accelLong.fill(0);
  p.headingRate.fill(0);
  p.touchStepCounter.fill(0);
  p.touchTimer.fill(0);
  p.possessionLockout.fill(0);
  p.actionLock.fill(0);
  p.knockOnTimer.fill(0);
  p.knockOnCooldown.fill(0);
  p.deflectCooldown.fill(0);
  p.shieldSide.fill(0);
  p.prevTouchPhaseIndex.fill(0);
  p.task.fill(TASKS.NONE);
  p.actionState.fill(ACTION_STATES.NONE);
  p.actionType.fill(PASS_TYPES.NONE);
  p.actionTimer.fill(0);
  p.chargeTime.fill(0);
  p.chargeButton.fill(0);
  p.queuedType.fill(0);
  p.queuedTimer.fill(0);
  p.queuedCharge.fill(0);
  p.queuedButton.fill(0);
  p.coyoteTimer.fill(0);
  p.pendingReceiver.fill(-1);
  p.oneTouch.fill(0);
  p.intentX.fill(0);
  p.intentZ.fill(0);
  p.intentSprint.fill(0);
  p.assistTarget.fill(-1);
  p.assistScore.fill(0);
  p.receiveTimer.fill(0);
  p.laneAvoidTimer.fill(0);
  p.shotType.fill(0);
  p.shotModifier.fill(0);
  p.jumpY.fill(0);
  p.jumpVy.fill(0);
  p.jumpState.fill(0);
  p.aerialTarget.fill(-1);
  p.headerTimer.fill(0);
  p.shotLockout.fill(0);
  p.sweetSpot.fill(0);
  p.actionDuration.fill(0);
  p.kickFoot.fill(0);
  p.actionClipKind.fill(0);
  p.reactType.fill(0);
  p.reactTimer.fill(0);
  p.reactDuration.fill(0);
  p.jumpVy0.fill(0);
  p.tackleState.fill(0);
  p.tackleTimer.fill(0);
  p.tackleType.fill(0);
  p.tackleTarget.fill(-1);
  p.slideSpeed.fill(0);
  p.slideDirX.fill(0);
  p.slideDirZ.fill(0);
  p.slideTime.fill(0);
  p.slideFirstContact.fill(0);
  p.slideCooldown.fill(0);
  p.fallTimer.fill(0);
  p.blowByTimer.fill(0);
  p.stretchTimer.fill(0);
  p.stretchCooldown.fill(0);
  p.speedCap.fill(0);
  p.gkState.fill(0);
  p.gkState[0] = GK_STATES.SET;
  p.gkState[11] = GK_STATES.SET;
  p.gkTimer.fill(0);
  p.gkLock.fill(0);
  p.gkReact.fill(0);
  p.gkDiveDirX.fill(0);
  p.gkDiveDirZ.fill(0);
  p.gkDiveTime.fill(0);
  p.gkDiveSpeed.fill(0);
  p.gkHandsY.fill(0);
  p.gkDiveKind.fill(0);
  p.gkTargetX.fill(0);
  p.gkTargetZ.fill(0);
  p.gkPlannedSave.fill(0);
  p.gkHoldTimer.fill(0);
  p.gkPenaltySide.fill(2);
  p.active.fill(1);
  p.fouledTick.fill(-1);
  p.restartRole.fill(0);
  if (state.match) {
    const m = state.match;
    m.enabled = 0;
    m.flip = 0;
    m.phaseSeconds = 0;
    m.stopReason = STOP_REASONS.NONE;
    m.restartKind = RESTART_KINDS.NONE;
    m.restartTeam = 0;
    m.restartX = 0;
    m.restartZ = 0;
    m.takerIndex = -1;
    m.freezeTimer = 0;
    m.celebrateTimer = 0;
    m.autoTimer = 0;
    m.restartAITimer = 0;
    m.deadBall = 0;
    m.live = 0;
    m.indirect = 0;
    m.indirectTouches = 0;
    m.kickoffTeam = 0;
    m.half = 1;
    m.halfEnded = 0;
    m.clockRunning = 0;
    m.clockAccum = 0;
    m.stoppageAccum = 0;
    m.stoppageAdded = 0;
    m.noThreatTimer = 0;
    m.timeScale = 1;
    m.advantage.active = 0;
    m.advantage.team = 0;
    m.advantage.timer = 0;
    m.advantage.fouler = -1;
    m.advantage.victim = -1;
    m.advantage.severity = 0;
    m.advantage.x = 0;
    m.advantage.z = 0;
    m.advantage.card = 0;
    m.advantage.shotOffTarget = 0;
    m.pendingFoul.has = 0;
    m.pendingFoul.fouler = -1;
    m.pendingFoul.victim = -1;
    m.pendingFoul.severity = 0;
    m.pendingFoul.x = 0;
    m.pendingFoul.z = 0;
    m.pendingFoul.tick = -1;
    m.pendingFoul.card = 0;
    m.offside.active = 0;
    m.offside.team = 0;
    m.offside.tick = -1;
    m.offside.kicker = -1;
    m.offside.ballU = 0;
    m.offside.secondLastU = 0;
    m.offside.mask.fill(0);
    m.offside.uAtKick.fill(0);
    m.offside.exempt = 0;
    m.lastOut.x = 0;
    m.lastOut.z = 0;
    m.lastOut.kind = RESTART_KINDS.NONE;
    m.goalLog.fill(0);
    m.goalCount = 0;
    m.banner = BANNERS.NONE;
    m.bannerTimer = 0;
  }
  if (state.discipline) {
    state.discipline.yellow.fill(0);
    state.discipline.red.fill(0);
    state.discipline.foulsA = 0;
    state.discipline.foulsB = 0;
    state.discipline.lastFoulTick = -1;
    state.discipline.lastFoulSeverity = 0;
  }
  clearInputs(state);
}

/**
 * Reset the ball cleanly to rest on the pitch at (x, r, z).
 * @param {MatchState} state
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 * @param {number} [x=0]
 * @param {number} [z=0]
 */
export function resetBall(state, tuning, x = 0, z = 0) {
  const b = state.ball;
  const r = tuning.ball.radius;
  b.pos[0] = x;
  b.pos[1] = r;
  b.pos[2] = z;
  b.prevPos[0] = x;
  b.prevPos[1] = r;
  b.prevPos[2] = z;
  b.vel.fill(0);
  b.angVel.fill(0);
  b.quat[0] = 0;
  b.quat[1] = 0;
  b.quat[2] = 0;
  b.quat[3] = 1;
  b.prevQuat[0] = 0;
  b.prevQuat[1] = 0;
  b.prevQuat[2] = 0;
  b.prevQuat[3] = 1;
  b.goalLatched = 0;
  b.contact = 1;
  b.bounceCooldown = 0;
  b.sleeping = 1;
  b.bounceCount = 0;
  b.lastGoalSide = 0;
  b.netStretch = 0;
  b.lastTouchTeam = -1;
  b.lastTouchPlayer = -1;
  b.lastTouchTick = -1;
  b.possessor = -1;
  b.possessionTime = 0;
  b.releaseTimer = 0;
  b.intendedReceiver = -1;
  b.passerTeam = -1;
  b.passFlightTimer = 0;
  b.passType = 0;
  b.knuckleAmp = 0;
  b.knuckleFreq = 0;
  b.knucklePhase = 0;
  b.flightTime = 0;
  b.lastShotTeam = -1;
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerX(state, i) {
  return state.players.pos[i * 3];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerY(state, i) {
  return state.players.pos[i * 3 + 1];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @returns {number}
 */
export function getPlayerZ(state, i) {
  return state.players.pos[i * 3 + 2];
}

/**
 * @param {MatchState} state
 * @param {number} i
 * @param {number} x
 * @param {number} y
 * @param {number} z
 */
export function setPlayerPos(state, i, x, y, z) {
  const base = i * 3;
  state.players.pos[base] = x;
  state.players.pos[base + 1] = y;
  state.players.pos[base + 2] = z;
}

/**
 * Zero ball and player velocities in-place.
 * @param {MatchState} state
 */
export function zeroAllVelocities(state) {
  state.ball.vel.fill(0);
  state.ball.angVel.fill(0);
  state.players.vel.fill(0);
}

/**
 * Copy current transforms into prev transforms via typed-array .set() (zero allocation).
 * @param {MatchState} state
 */
export function syncPrevTransforms(state) {
  state.ball.prevPos.set(state.ball.pos);
  state.ball.prevQuat.set(state.ball.quat);
  state.players.prevPos.set(state.players.pos);
  state.players.prevRotY.set(state.players.rotY);
}
