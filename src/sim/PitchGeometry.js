// @ts-check

/**
 * @typedef {'A' | 'B'} Side
 * @typedef {'top' | 'bottom'} Corner
 * @typedef {{ x: number, y?: number, z: number }} Vec3Like
 * @typedef {{ x: number, y: number, z: number }} Vec3
 */

/**
 * @typedef {Object} PitchConfig
 * @property {number} length
 * @property {number} width
 * @property {number} goalWidth
 * @property {number} goalHeight
 * @property {number} goalDepth
 * @property {number} postRadius
 * @property {number} groundMargin
 * @property {number} lineElevation
 * @property {number} penaltyAreaLength
 * @property {number} penaltyAreaWidth
 * @property {number} sixYardLength
 * @property {number} sixYardWidth
 * @property {number} penaltySpotDistance
 * @property {number} centerCircleRadius
 * @property {number} cornerArcRadius
 * @property {number} lineWidth
 */

/**
 * @typedef {ReturnType<typeof createPitchGeometry>} PitchGeometry
 */

/**
 * Create frozen pitch geometry metrics and pure spatial helpers from pitch config.
 * Side 'A' defends x = -halfLength and attacks toward +x; Side 'B' is the mirror.
 * @param {PitchConfig} pitchCfg
 */
export function createPitchGeometry(pitchCfg) {
  const halfLength = pitchCfg.length / 2;
  const halfWidth = pitchCfg.width / 2;
  const halfGoalWidth = pitchCfg.goalWidth / 2;
  const halfPenaltyAreaWidth = pitchCfg.penaltyAreaWidth / 2;
  const halfSixYardWidth = pitchCfg.sixYardWidth / 2;
  const groundLength = pitchCfg.length + pitchCfg.groundMargin * 2;
  const groundWidth = pitchCfg.width + pitchCfg.groundMargin * 2;

  /**
   * Center of the goal that `side` defends.
   * @param {Side} side
   * @returns {Vec3}
   */
  function getGoalCenter(side) {
    return {
      x: side === 'A' ? -halfLength : halfLength,
      y: 0,
      z: 0,
    };
  }

  /**
   * Attacking X direction for `side` (+1 for A, -1 for B).
   * @param {Side} side
   * @returns {1 | -1}
   */
  function getAttackDirection(side) {
    return side === 'A' ? 1 : -1;
  }

  /**
   * Whether `pos` is inside (inclusive) the penalty area of the goal `side` defends.
   * @param {Vec3Like} pos
   * @param {Side} side
   * @returns {boolean}
   */
  function isInsidePenaltyBox(pos, side) {
    if (Math.abs(pos.z) > halfPenaltyAreaWidth) {
      return false;
    }
    if (side === 'A') {
      return pos.x >= -halfLength && pos.x <= -halfLength + pitchCfg.penaltyAreaLength;
    }
    return pos.x <= halfLength && pos.x >= halfLength - pitchCfg.penaltyAreaLength;
  }

  /**
   * Whether `pos` is inside (inclusive) the six-yard box of the goal `side` defends.
   * @param {Vec3Like} pos
   * @param {Side} side
   * @returns {boolean}
   */
  function isInsideSixYardBox(pos, side) {
    if (Math.abs(pos.z) > halfSixYardWidth) {
      return false;
    }
    if (side === 'A') {
      return pos.x >= -halfLength && pos.x <= -halfLength + pitchCfg.sixYardLength;
    }
    return pos.x <= halfLength && pos.x >= halfLength - pitchCfg.sixYardLength;
  }

  /**
   * Signed distance along X to the goal line that `side` defends (positive inside pitch).
   * @param {Vec3Like} pos
   * @param {Side} side
   * @returns {number}
   */
  function distanceToGoalLine(pos, side) {
    return side === 'A' ? pos.x + halfLength : halfLength - pos.x;
  }

  /**
   * Corner-flag position at the goal side defended by `side`.
   * @param {Side} side
   * @param {Corner} corner
   * @returns {Vec3}
   */
  function getCornerArc(side, corner) {
    return {
      x: side === 'A' ? -halfLength : halfLength,
      y: 0,
      z: corner === 'top' ? halfWidth : -halfWidth,
    };
  }

  /**
   * Penalty spot position in front of the goal that `side` defends.
   * @param {Side} side
   * @returns {Vec3}
   */
  function getPenaltySpot(side) {
    return {
      x:
        side === 'A'
          ? -halfLength + pitchCfg.penaltySpotDistance
          : halfLength - pitchCfg.penaltySpotDistance,
      y: 0,
      z: 0,
    };
  }

  /**
   * Clamp `pos` to pitch bounds inset by `margin`, writing into `out` if provided.
   * @param {Vec3Like} pos
   * @param {number} [margin=0]
   * @param {Vec3} [out]
   * @returns {Vec3}
   */
  function clampToPitch(pos, margin = 0, out = { x: 0, y: 0, z: 0 }) {
    const maxX = Math.max(0, halfLength - margin);
    const maxZ = Math.max(0, halfWidth - margin);
    out.x = Math.min(maxX, Math.max(-maxX, pos.x));
    out.y = pos.y ?? 0;
    out.z = Math.min(maxZ, Math.max(-maxZ, pos.z));
    return out;
  }

  /**
   * True only when the WHOLE ball is past a boundary line.
   * @param {Vec3Like} pos
   * @param {number} ballRadius
   * @returns {boolean}
   */
  function isOutOfBounds(pos, ballRadius) {
    return (
      Math.abs(pos.x) - ballRadius > halfLength ||
      Math.abs(pos.z) - ballRadius > halfWidth
    );
  }

  /**
   * True only when the whole ball has crossed the goal line inside the goal mouth and depth.
   * @param {Vec3Like} pos
   * @param {number} ballRadius
   * @returns {boolean}
   */
  function isGoal(pos, ballRadius) {
    const absXOver = Math.abs(pos.x) - ballRadius;
    const y = pos.y ?? 0;
    return (
      absXOver > halfLength &&
      absXOver <= halfLength + pitchCfg.goalDepth &&
      Math.abs(pos.z) < halfGoalWidth &&
      y < pitchCfg.goalHeight
    );
  }

  return Object.freeze({
    length: pitchCfg.length,
    width: pitchCfg.width,
    goalWidth: pitchCfg.goalWidth,
    goalHeight: pitchCfg.goalHeight,
    goalDepth: pitchCfg.goalDepth,
    postRadius: pitchCfg.postRadius,
    groundMargin: pitchCfg.groundMargin,
    lineElevation: pitchCfg.lineElevation,
    penaltyAreaLength: pitchCfg.penaltyAreaLength,
    penaltyAreaWidth: pitchCfg.penaltyAreaWidth,
    sixYardLength: pitchCfg.sixYardLength,
    sixYardWidth: pitchCfg.sixYardWidth,
    penaltySpotDistance: pitchCfg.penaltySpotDistance,
    centerCircleRadius: pitchCfg.centerCircleRadius,
    cornerArcRadius: pitchCfg.cornerArcRadius,
    lineWidth: pitchCfg.lineWidth,
    halfLength,
    halfWidth,
    halfGoalWidth,
    halfPenaltyAreaWidth,
    halfSixYardWidth,
    groundLength,
    groundWidth,
    getGoalCenter,
    getAttackDirection,
    isInsidePenaltyBox,
    isInsideSixYardBox,
    distanceToGoalLine,
    getCornerArc,
    getPenaltySpot,
    clampToPitch,
    isOutOfBounds,
    isGoal,
  });
}
