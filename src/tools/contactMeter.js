// @ts-check
import { EVENT_TYPES } from '../sim/events.js';

/**
 * Track contact-frame error and world foot/head-to-ball distance at kick/header events.
 * Keeps a rolling window of the last 20 events.
 */
export function createContactMeter() {
  /** @type {Array<{ tick: number, player: number, clipName: string, foot: string, frameErr: number, dist: number, speedRatio: number }>} */
  const records = [];
  const MAX_RECORDS = 20;

  /**
   * @param {import('../sim/events.js').SimEventSlot} ev
   * @param {import('../sim/state.js').MatchState} state
   * @param {{ getPlayerPose: (i: number) => any, getBoneWorldPos?: (i: number, boneKey: string) => { x: number, y: number, z: number } | null }} actionInfo
   */
  function onSimEvent(ev, state, actionInfo) {
    if (
      ev.type !== EVENT_TYPES.PASS_KICKED &&
      ev.type !== EVENT_TYPES.SHOT_KICKED &&
      ev.type !== EVENT_TYPES.HEADER
    ) {
      return;
    }
    const i = ev.i;
    if (i < 0 || i >= state.players.count) return;
    const pose = actionInfo.getPlayerPose(i);
    const foot = state.players.kickFoot[i] === 0 ? 'L' : 'R';
    const boneKey =
      ev.type === EVENT_TYPES.HEADER ? 'head' : foot === 'L' ? 'leftFoot' : 'rightFoot';
    const bPos = actionInfo.getBoneWorldPos ? actionInfo.getBoneWorldPos(i, boneKey) : null;
    const dist = bPos
      ? Math.hypot(
          bPos.x - state.ball.pos[0],
          bPos.y - state.ball.pos[1],
          bPos.z - state.ball.pos[2]
        )
      : Math.hypot(
          state.players.pos[i * 3] - state.ball.pos[0],
          state.players.pos[i * 3 + 2] - state.ball.pos[2]
        );
    const frameErr = pose ? (pose.clipTime - (pose.contactTime ?? pose.clipTime)) * 30 : 0;

    records.push({
      tick: ev.tick,
      player: i,
      clipName: pose?.clipName ?? 'none',
      foot: ev.type === EVENT_TYPES.HEADER ? 'HEAD' : foot,
      frameErr,
      dist,
      speedRatio: pose?.speedRatio ?? 1,
    });
    if (records.length > MAX_RECORDS) records.shift();
  }

  function getStats() {
    if (records.length === 0) {
      return { count: 0, meanDist: 0, maxDist: 0, meanAbsFrameErr: 0 };
    }
    let sumDist = 0;
    let maxDist = 0;
    let sumErr = 0;
    for (let k = 0; k < records.length; k++) {
      sumDist += records[k].dist;
      if (records[k].dist > maxDist) maxDist = records[k].dist;
      sumErr += Math.abs(records[k].frameErr);
    }
    return {
      count: records.length,
      meanDist: sumDist / records.length,
      maxDist,
      meanAbsFrameErr: sumErr / records.length,
    };
  }

  return { onSimEvent, getStats, getRecords: () => records };
}
