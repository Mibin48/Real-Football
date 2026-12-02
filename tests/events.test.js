// @ts-check
import { describe, it, expect } from 'vitest';
import {
  EVENT_TYPES,
  EVENT_NAMES,
  createEventQueue,
  emit,
  drainEvents,
} from '../src/sim/events.js';

describe('event queue', () => {
  it('preserves FIFO order and stamps state.meta.tick', () => {
    const state = {
      meta: { tick: 10 },
      events: createEventQueue(8),
    };

    emit(state, EVENT_TYPES.BALL_KICKED, 1.5, 2.5);
    state.meta.tick = 11;
    emit(state, EVENT_TYPES.POST_HIT, 9.0, 0, 0, 0, 3, 4);

    /** @type {Array<{ name: string, tick: number, a: number, i: number }>} */
    const seen = [];
    drainEvents(state, (slot) => {
      seen.push({
        name: EVENT_NAMES[slot.type],
        tick: slot.tick,
        a: slot.a,
        i: slot.i,
      });
    });

    expect(seen).toEqual([
      { name: 'BALL_KICKED', tick: 10, a: 1.5, i: -1 },
      { name: 'POST_HIT', tick: 11, a: 9.0, i: 3 },
    ]);
    expect(state.events.count).toBe(0);
  });

  it('increments dropped on overflow without throwing', () => {
    const state = {
      meta: { tick: 1 },
      events: createEventQueue(2),
    };

    emit(state, EVENT_TYPES.WHISTLE, 1);
    emit(state, EVENT_TYPES.WHISTLE, 2);
    emit(state, EVENT_TYPES.WHISTLE, 3);
    emit(state, EVENT_TYPES.WHISTLE, 4);

    expect(state.events.count).toBe(2);
    expect(state.events.dropped).toBe(2);
  });

  it('reuses exact items array and slot object identities across 10,000 cycles', () => {
    const capacity = 8;
    const state = {
      meta: { tick: 0 },
      events: createEventQueue(capacity),
    };
    const itemsRef = state.events.items;
    const slotRefs = state.events.items.slice();

    for (let cycle = 0; cycle < 10_000; cycle++) {
      state.meta.tick = cycle;
      emit(state, EVENT_TYPES.DEBUG, cycle);
      emit(state, EVENT_TYPES.BALL_BOUNCED, cycle * 0.5);
      drainEvents(state, () => {});
    }

    expect(state.events.items).toBe(itemsRef);
    for (let idx = 0; idx < capacity; idx++) {
      expect(state.events.items[idx]).toBe(slotRefs[idx]);
    }
    expect(state.events.count).toBe(0);
  });
});
