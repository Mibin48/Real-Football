// @ts-check

/** @readonly */
export const EVENT_TYPES = Object.freeze({
  BALL_KICKED: 0,
  BALL_BOUNCED: 1,
  POST_HIT: 2,
  GOAL_SCORED: 3,
  WHISTLE: 4,
  FOUL_CALLED: 5,
  PHASE_CHANGED: 6,
  SCENARIO_LOADED: 7,
  PLAYER_SWITCHED: 8,
  DEBUG: 9,
  FOOTSTEP: 10,
  POSSESSION_CHANGED: 11,
  BALL_TOUCH: 12,
  TRAP: 13,
  PASS_STARTED: 14,
  PASS_KICKED: 15,
  RECEIVE_STARTED: 16,
  PASS_CANCELLED: 17,
  SHOT_STARTED: 18,
  SHOT_KICKED: 19,
  HEADER: 20,
  JUMP: 21,
  TACKLE_STARTED: 22,
  TACKLE_RESULT: 23,
  SLIDE_STARTED: 24,
  CARD: 25,
  GK_DIVE: 26,
  GK_SAVE: 27,
  GK_RUSH: 28,
  GK_DISTRIBUTE: 29,
  STRETCH: 30,
  OUT_OF_PLAY: 31,
  OFFSIDE_CALLED: 32,
  ADVANTAGE_PLAYED: 33,
  ADVANTAGE_CANCELLED: 33 + 1,
  KICKOFF_TAKEN: 35,
  RESTART_TAKEN: 36,
  HALF_ENDED: 37,
  MATCH_ENDED: 38,
  PLAYER_SENT_OFF: 39,
});

/** @readonly */
export const PASS_CANCEL_REASONS = Object.freeze({
  TOO_FAR: 0,
  LOST_BALL: 1,
  INTERRUPTED: 2,
  SHOT_CANCELLED: 3,
});

/** @readonly */
export const TOUCH_TYPES = Object.freeze({
  DRIBBLE: 0,
  TURN: 1,
  KNOCKON: 2,
  TRAP: 3,
  DEFLECT: 4,
  HOLD: 5,
});

/** @readonly */
export const TRAP_TYPES = Object.freeze({
  GROUND: 0,
  THIGH: 1,
  CHEST: 2,
  POOR: 3,
});

/** @readonly */
export const RELEASE_REASONS = Object.freeze({
  TOO_FAR: 0,
  TOO_HIGH: 1,
  LOST_TO_OTHER: 2,
  MANUAL: 3,
});

/** @type {Readonly<Record<number, string>>} */
export const EVENT_NAMES = Object.freeze(
  Object.fromEntries(
    Object.entries(EVENT_TYPES).map(([name, id]) => [id, name])
  )
);

/**
 * @typedef {Object} SimEventSlot
 * @property {number} type
 * @property {number} tick
 * @property {number} a
 * @property {number} b
 * @property {number} c
 * @property {number} d
 * @property {number} i
 * @property {number} j
 */

/**
 * @typedef {Object} EventQueue
 * @property {SimEventSlot[]} items
 * @property {number} count
 * @property {number} dropped
 */

/**
 * Create a preallocated fixed-capacity event queue.
 * @param {number} capacity
 * @returns {EventQueue}
 */
export function createEventQueue(capacity) {
  /** @type {SimEventSlot[]} */
  const items = new Array(capacity);
  for (let idx = 0; idx < capacity; idx++) {
    items[idx] = { type: 0, tick: 0, a: 0, b: 0, c: 0, d: 0, i: -1, j: -1 };
  }
  return {
    items,
    count: 0,
    dropped: 0,
  };
}

/**
 * Emit an event into the preallocated queue in-place (zero allocations).
 * @param {{ meta: { tick: number }, events: EventQueue }} state
 * @param {number} type
 * @param {number} [a=0]
 * @param {number} [b=0]
 * @param {number} [c=0]
 * @param {number} [d=0]
 * @param {number} [i=-1]
 * @param {number} [j=-1]
 */
export function emit(state, type, a = 0, b = 0, c = 0, d = 0, i = -1, j = -1) {
  const q = state.events;
  if (q.count >= q.items.length) {
    q.dropped++;
    return;
  }
  const slot = q.items[q.count];
  slot.type = type;
  slot.tick = state.meta.tick;
  slot.a = a;
  slot.b = b;
  slot.c = c;
  slot.d = d;
  slot.i = i;
  slot.j = j;
  q.count++;
}

/**
 * Drain all active events in order and reset count to 0.
 * IMPORTANT: Handlers must NOT retain references to the passed `slot` object,
 * because slots are reused in-place on subsequent ticks.
 * @param {{ events: EventQueue }} state
 * @param {(slot: SimEventSlot) => void} handler
 */
export function drainEvents(state, handler) {
  const q = state.events;
  const count = q.count;
  for (let idx = 0; idx < count; idx++) {
    handler(q.items[idx]);
  }
  q.count = 0;
}
