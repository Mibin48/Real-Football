// @ts-check
import defaultTuning from './tuning.json' with { type: 'json' };
import defaultAnim from './anim.json' with { type: 'json' };

/**
 * @typedef {typeof defaultTuning & {
 *   anim: typeof defaultAnim,
 *   playerRad: {
 *     bodyRateStationary: number,
 *     bodyRateSprint: number,
 *     velHeadingRateJog: number,
 *     velHeadingRateSprint: number,
 *     jockeyBodyRate: number,
 *   },
 *   ballControlRad: {
 *     facingCone: number,
 *     noiseDirBase: number,
 *     noiseDirSprintExtra: number,
 *     noiseDirTurnExtra: number,
 *     turnTouchAngle: number,
 *     poorTrapAngle: number,
 *   },
 *   passingRad: {
 *     stretchError: number,
 *     snapMax: number,
 *     errorBase: number,
 *     offAxisError: number,
 *     offAxisThreshold: number,
 *     offBalanceError: number,
 *     pressureError: number,
 *     oneTouchError: number,
 *     errorMax: number,
 *     neutralCone: number,
 *     gkMaxCone: number,
 *     drivenElev: number,
 *     loftElevBase: number,
 *     loftElevPerMeter: number,
 *     loftElevMax: number,
 *     crossElevMin: number,
 *     crossElevMax: number,
 *     assistCones: { high: number, medium: number, low: number, manual: number },
 *   },
 *   shootingRad: {
 *     aimCone: number,
 *     stretchError: number,
 *     errorBase: number,
 *     errorMax: number,
 *     volleyExtraError: number,
 *     clearanceElevMin: number,
 *     clearanceElevMax: number,
 *     headerElevMin: number,
 *     headerElevMax: number,
 *     headerClearElev: number,
 *     headerSwivelMax: number,
 *     headerHeightError: number,
 *     headerBaseError: number,
 *     baseElev: {
 *       normal: [number, number],
 *       power: [number, number],
 *       finesse: [number, number],
 *       dip: [number, number],
 *       low: [number, number],
 *       chip: [number, number],
 *     },
 *   },
 *   defendingRad: {
 *     standCone: number,
 *     slideSteer: number,
 *     slideKnockAngle: number,
 *     slideBehind: number,
 *     slideSide: number,
 *     slideSevAngleStart: number,
 *     slideSevAngleSpan: number,
 *   },
 *   goalkeeperRad: {
 *     nearPostAngle: number,
 *     parryAngleMin: number,
 *     parryAngleMax: number,
 *     parryJitter: number,
 *     puntElev: number,
 *     clearElev: number,
 *   },
 *   matchRad: {
 *     throwElev: number,
 *   }
 * }} TuningConfig
 */

const UNIT_INTERVAL_KEYS = new Set([
  'restitutionGround',
  'restitutionLow',
  'postRestitution',
  'postTangentialKeep',
  'insidePostRestitution',
  'muGrass',
  'defaultSpeedStat',
  'inputDeadzone',
  'walkBandMax',
  'sprintStickMin',
  'turnPenalty90',
  'turnPenalty180',
  'turnSlowFraction',
  'staminaSoftLow',
  'staminaMinMult',
  'separationFraction',
  'collisionSpeedLoss',
  'keyboardWalkScale',
  'gamepadDeadzone',
  'lookAtNeckShare',
  'lookAtHeadShare',
  'controlStatDefault',
  'sprintTouchSpeedFraction',
  'dribbleSpeedMult',
  'trapEffectiveness',
  'passSpeedFactor',
  'pressureFactor',
  'poorTrapQ',
  'deflectRestitution',
  'deflectCarry',
  'shieldCarryShrink',
  'turnTouchBallSpeedFraction',
  'noiseDistFrac',
  'tapCharge',
  'overchargeAt',
  'actionSpeedMult',
  'drivenMinCharge',
  'openMin',
  'wideFrac',
  'progressMin',
  'postZFrac',
  'zoneStickThreshold',
  'manualBreakout',
  'hysteresis',
  'passStatDefault',
  'lambdaGround',
  'lambdaThrough',
  'alpha',
  'overhitCharge',
  'shootStatDefault',
  'powerMinCharge',
  'oneTouchMinCharge',
  'aimLateralFrac',
  'aimLockFrac',
  'aimLockMaxCharge',
  'sweetSpotMin',
  'sweetSpotMax',
  'sweetSpotErrorMult',
  'powerAccuracyPenalty',
  'powerAccuracyChargeAbove',
  'incomingFactor',
  'tackleStatDefault',
  'dribbleStatDefault',
  'strengthStatDefault',
  'baseP',
  'kStat',
  'facing',
  'turning',
  'shielding',
  'sprinting',
  'angleBonus',
  'pMin',
  'pMax',
  'keepChance',
  'speedMult',
  'pPenalty',
  'simultaneousFoul',
  'sevSpeed',
  'sevAngle',
  'sevFirst',
  'yellow',
  'red',
  'deflectChance',
  'reflex',
  'handling',
  'nearPostBias',
  'hugNearPostFrac',
  'scoreThreshold',
  'lobScale',
  'deceptionMult',
  'deceptionKnuckle',
  'tolerance',
  'base',
  'perSpeed',
  'deceptionK',
  'handsMax',
  'handlingBonus',
  'zDeadband',
  'chance',
  'saveChance',
  'hardCornerSaveChance',
  'humanTeam',
  'goalSlowMoScale',
  'finalThirdFrac',
  'minPower',
  'maxSeverity',
  'penaltyCornerAccuracy',
  'cornerCrossCharge',
]);

const NON_NEGATIVE_KEYS = new Set([
  'msaaSamples',
  'insidePostBias',
  'postJitterDeg',
  'insidePostBiasDeg',
  'spinDecayAir',
  'magnusK',
  'noiseDirDegBase',
  'noiseDirDegSprintExtra',
  'noiseDirDegTurnExtra',
  'guidancePull',
  'controlRadiusSprintExtra',
  'releaseRadiusExtra',
  'coneDeg',
  'drivenElevDeg',
  'errorDegBase',
  'offAxisErrorDeg',
  'offBalanceErrorDeg',
  'pressureErrorDeg',
  'oneTouchErrorDeg',
  'loftBackspin',
  'sidespin',
  'manual',
  'victimBounceSpeed',
]);

/**
 * Deep-freeze an object in place.
 * @template T
 * @param {T} obj
 * @returns {Readonly<T>}
 */
function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const val = /** @type {Record<string, unknown>} */ (obj)[keys[i]];
    if (val !== null && typeof val === 'object') {
      deepFreeze(val);
    }
  }
  return Object.freeze(obj);
}

/**
 * Recursively validate tuning fields.
 * @param {unknown} node
 * @param {string} path
 */
function validateFields(node, path) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(`Invalid tuning section "${path}": expected a plain object`);
  }
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (node));
  for (let i = 0; i < entries.length; i++) {
    const [key, val] = entries[i];
    const fullPath = path ? `${path}.${key}` : key;
    if (key === 'strideAnchors') {
      if (!Array.isArray(val) || val.length === 0) {
        throw new Error(`Invalid tuning value for "${fullPath}": expected non-empty array`);
      }
      let prevSpd = -Infinity;
      for (let k = 0; k < val.length; k++) {
        const pair = val[k];
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          !Number.isFinite(pair[0]) ||
          !Number.isFinite(pair[1]) ||
          pair[0] <= 0 ||
          pair[1] <= 0
        ) {
          throw new Error(`Invalid strideAnchors entry at index ${k}`);
        }
        if (pair[0] <= prevSpd) {
          throw new Error(`strideAnchors speeds must be strictly increasing (index ${k})`);
        }
        prevSpd = pair[0];
      }
      continue;
    }
    if (key === 'touchDistanceAnchors') {
      if (!Array.isArray(val) || val.length === 0) {
        throw new Error(`Invalid tuning value for "${fullPath}": expected non-empty array`);
      }
      let prevSpd = -Infinity;
      for (let k = 0; k < val.length; k++) {
        const pair = val[k];
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          !Number.isFinite(pair[0]) ||
          !Number.isFinite(pair[1]) ||
          pair[0] < 0 ||
          pair[1] <= 0
        ) {
          throw new Error(`Invalid touchDistanceAnchors entry at index ${k}`);
        }
        if (pair[0] <= prevSpd) {
          throw new Error(`touchDistanceAnchors speeds must be strictly increasing (index ${k})`);
        }
        prevSpd = pair[0];
      }
      continue;
    }
    if (key === 'touchPhaseOffset') {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < -0.5 || val > 0.5) {
        throw new Error(`Invalid tuning value for "${fullPath}": expected number in [-0.5, 0.5], got ${val}`);
      }
      continue;
    }
    if (
      Array.isArray(val) &&
      (path === 'shooting.speeds' ||
        path === 'shooting.baseElevDeg' ||
        path === 'shootingRad.baseElev' ||
        path === 'anim.proceduralKick' ||
        key === 'finesseSpin' ||
        key === 'dipSpin' ||
        key === 'sideProbs')
    ) {
      if (val.length < 2 || val.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        throw new Error(`Invalid range array for "${fullPath}"`);
      }
      continue;
    }
    if (
      fullPath === 'shooting.header.elevMinDeg' ||
      fullPath === 'shootingRad.headerElevMin' ||
      path === 'anim.proceduralKick'
    ) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < -45 || val > 45) {
        throw new Error(`Invalid tuning value for "${fullPath}": expected number in [-45, 45], got ${val}`);
      }
      continue;
    }

    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid tuning value for "${fullPath}": expected a finite number, got ${val}`);
      }
      if (UNIT_INTERVAL_KEYS.has(key)) {
        if (val < 0 || val > 1) {
          throw new Error(
            `Invalid tuning value for "${fullPath}": expected number in [0, 1], got ${val}`
          );
        }
      } else if (NON_NEGATIVE_KEYS.has(key)) {
        if (val < 0) {
          throw new Error(
            `Invalid tuning value for "${fullPath}": expected number >= 0, got ${val}`
          );
        }
      } else if (val <= 0) {
        throw new Error(
          `Invalid tuning value for "${fullPath}": expected a finite number > 0, got ${val}`
        );
      }
    } else if (typeof val === 'boolean') {
      // Valid boolean flag
    } else if (typeof val === 'string') {
      if (val.trim() === '') {
        throw new Error(`Invalid tuning value for "${fullPath}": expected non-empty string`);
      }
    } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      validateFields(val, fullPath);
    } else {
      throw new Error(
        `Invalid tuning value for "${fullPath}": unexpected type ${typeof val}`
      );
    }
  }
}

/**
 * Clone, validate, derive radian constants, attach validated anim config, and deep-freeze.
 * @param {typeof defaultTuning} [raw]
 * @param {typeof defaultAnim} [rawAnim]
 * @returns {Readonly<TuningConfig>}
 */
export function loadTuning(raw = defaultTuning, rawAnim = defaultAnim) {
  /** @type {any} */
  const cloned = JSON.parse(JSON.stringify(raw));
  cloned.anim = JSON.parse(JSON.stringify(rawAnim));

  validateFields(cloned, '');

  const { physicsHz, logicHz } = cloned.loop;
  if (!Number.isInteger(physicsHz) || !Number.isInteger(logicHz) || physicsHz % logicHz !== 0) {
    throw new Error(
      `Invalid tuning value for "loop.physicsHz" (${physicsHz}) / "loop.logicHz" (${logicHz}): physicsHz must be an integer multiple of logicHz`
    );
  }

  if (!cloned.events || !Number.isInteger(cloned.events.capacity) || cloned.events.capacity < 1) {
    throw new Error(
      `Invalid tuning value for "events.capacity": expected an integer >= 1, got ${cloned.events?.capacity}`
    );
  }

  if (!cloned.ball || typeof cloned.ball.radius !== 'number' || typeof cloned.ball.mass !== 'number') {
    throw new Error('Invalid tuning section "ball": radius and mass are required');
  }
  if (cloned.ball.insidePostBias !== 0 && cloned.ball.insidePostBias !== 1) {
    throw new Error(
      `Invalid tuning value for "ball.insidePostBias": expected 0 or 1, got ${cloned.ball.insidePostBias}`
    );
  }

  const cam = cloned.camera;
  if (
    !cam ||
    cam.minDistance > cam.baseDistance ||
    cam.baseDistance > cam.maxDistance
  ) {
    throw new Error(
      `Invalid tuning camera distances: require minDistance (${cam?.minDistance}) <= baseDistance (${cam?.baseDistance}) <= maxDistance (${cam?.maxDistance})`
    );
  }

  const degToRad = Math.PI / 180;
  cloned.playerRad = {
    bodyRateStationary: cloned.player.bodyRateStationaryDeg * degToRad,
    bodyRateSprint: cloned.player.bodyRateSprintDeg * degToRad,
    velHeadingRateJog: cloned.player.velHeadingRateJogDeg * degToRad,
    velHeadingRateSprint: cloned.player.velHeadingRateSprintDeg * degToRad,
    jockeyBodyRate: cloned.player.jockeyBodyRateDeg * degToRad,
  };
  cloned.ballControlRad = {
    facingCone: cloned.ballControl.facingConeDeg * degToRad,
    noiseDirBase: cloned.ballControl.noiseDirDegBase * degToRad,
    noiseDirSprintExtra: cloned.ballControl.noiseDirDegSprintExtra * degToRad,
    noiseDirTurnExtra: cloned.ballControl.noiseDirDegTurnExtra * degToRad,
    turnTouchAngle: cloned.ballControl.turnTouchAngleDeg * degToRad,
    poorTrapAngle: cloned.ballControl.poorTrapAngleDeg * degToRad,
  };

  const ps = cloned.passing;
  if (!ps || !['high', 'medium', 'low', 'manual'].includes(ps.assistLevel)) {
    throw new Error(`Invalid passing.assistLevel: ${ps?.assistLevel}`);
  }
  if (!['loft', 'ground'].includes(ps.throughHoldMode)) {
    throw new Error(`Invalid passing.throughHoldMode: ${ps?.throughHoldMode}`);
  }
  cloned.passingRad = {
    stretchError: ps.stretchErrorDeg * degToRad,
    snapMax: ps.snapMaxDeg * degToRad,
    errorBase: ps.errorDegBase * degToRad,
    offAxisError: ps.offAxisErrorDeg * degToRad,
    offAxisThreshold: ps.offAxisThresholdDeg * degToRad,
    offBalanceError: ps.offBalanceErrorDeg * degToRad,
    pressureError: ps.pressureErrorDeg * degToRad,
    oneTouchError: ps.oneTouchErrorDeg * degToRad,
    errorMax: ps.errorMaxDeg * degToRad,
    neutralCone: ps.neutralConeDeg * degToRad,
    gkMaxCone: ps.gkMaxConeDeg * degToRad,
    drivenElev: ps.drivenElevDeg * degToRad,
    loftElevBase: ps.loftElevBaseDeg * degToRad,
    loftElevPerMeter: ps.loftElevPerMeterDeg * degToRad,
    loftElevMax: ps.loftElevMaxDeg * degToRad,
    crossElevMin: ps.cross.elevMinDeg * degToRad,
    crossElevMax: ps.cross.elevMaxDeg * degToRad,
    assistCones: {
      high: ps.assistLevels.high.coneDeg * degToRad,
      medium: ps.assistLevels.medium.coneDeg * degToRad,
      low: ps.assistLevels.low.coneDeg * degToRad,
      manual: ps.assistLevels.manual.coneDeg * degToRad,
    },
  };

  const sh = cloned.shooting;
  cloned.shootingRad = {
    aimCone: sh.aimConeDeg * degToRad,
    stretchError: sh.stretchErrorDeg * degToRad,
    errorBase: sh.errorDegBase * degToRad,
    errorMax: sh.errorMaxDeg * degToRad,
    volleyExtraError: sh.volley.extraErrorDeg * degToRad,
    clearanceElevMin: sh.clearance.minElevDeg * degToRad,
    clearanceElevMax: sh.clearance.maxElevDeg * degToRad,
    headerElevMin: sh.header.elevMinDeg * degToRad,
    headerElevMax: sh.header.elevMaxDeg * degToRad,
    headerClearElev: sh.header.clearElevDeg * degToRad,
    headerSwivelMax: sh.header.swivelMaxDeg * degToRad,
    headerHeightError: sh.header.heightErrorDeg * degToRad,
    headerBaseError: sh.header.baseErrorDeg * degToRad,
    baseElev: {
      normal: [sh.baseElevDeg.normal[0] * degToRad, sh.baseElevDeg.normal[1] * degToRad],
      power: [sh.baseElevDeg.power[0] * degToRad, sh.baseElevDeg.power[1] * degToRad],
      finesse: [sh.baseElevDeg.finesse[0] * degToRad, sh.baseElevDeg.finesse[1] * degToRad],
      dip: [sh.baseElevDeg.dip[0] * degToRad, sh.baseElevDeg.dip[1] * degToRad],
      low: [sh.baseElevDeg.low[0] * degToRad, sh.baseElevDeg.low[1] * degToRad],
      chip: [sh.baseElevDeg.chip[0] * degToRad, sh.baseElevDeg.chip[1] * degToRad],
    },
  };

  const df = cloned.defending;
  cloned.defendingRad = {
    standCone: df.stand.coneDeg * degToRad,
    slideSteer: df.slide.steerDeg * degToRad,
    slideKnockAngle: df.slide.knockAngleDeg * degToRad,
    slideBehind: df.slide.behindDeg * degToRad,
    slideSide: df.slide.sideDeg * degToRad,
    slideSevAngleStart: df.slide.sevAngleStartDeg * degToRad,
    slideSevAngleSpan: df.slide.sevAngleSpanDeg * degToRad,
  };

  const gk = cloned.goalkeeper;
  cloned.goalkeeperRad = {
    nearPostAngle: gk.position.nearPostAngleDeg * degToRad,
    parryAngleMin: gk.parry.angleMinDeg * degToRad,
    parryAngleMax: gk.parry.angleMaxDeg * degToRad,
    parryJitter: gk.parry.jitterDeg * degToRad,
    puntElev: gk.distribution.puntElevDeg * degToRad,
    clearElev: gk.distribution.clearElevDeg * degToRad,
  };

  cloned.matchRad = {
    throwElev: cloned.match.throwIn.elevDeg * degToRad,
  };

  return deepFreeze(cloned);
}
