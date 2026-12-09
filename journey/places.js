import { number, need, words } from '../atlas/values.js';
import { session, onDay } from '../atlas/schedule.js';

export function occupied(state) {
  const counted = new Map();
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    for (const slot of order.slots) {
      counted.set(slot.id, (counted.get(slot.id) ?? 0) + order.visit.party);
    }
  }
  return counted;
}

export function availability(state, day) {
  const used = occupied(state);
  return onDay(day).map(item => {
    const booked = used.get(item.id) ?? 0;
    const delay = state.delays?.[item.id] ?? null;
    return {
      ...item, booked, free: item.capacity - booked,
      closure: state.closures[item.id] ?? null,
      delay: delay ? {
        slot: delay.slot, actualStart: delay.actualStart, actualEnd: delay.actualEnd, version: delay.version,
      } : null,
    };
  });
}

export function recordAccess(state, input, now) {
  const slot = session(input.slot);
  need(typeof input.closed === 'boolean','closure','请选择停场或恢复');
  const previous = state.closures[slot.id];
  const current = previous?.closed ?? false;
  need(input.closed !== current,'no-change','该场次已处于所选状态',409);
  need(number(input.expected,0,10000,'停场版本') === (previous?.version ?? 0),
    'stale-access','场务状态已变化，须重新读取',409);
  const updated = {
    closed: input.closed,
    version: (previous?.version ?? 0) + 1,
    note: words(input.note,160,'场务说明'),
    at: now,
  };
  state.closures[slot.id] = updated;
  return { slot:slot.id, ...updated };
}

export function blockedStops(state, order) {
  return order.slots.filter(slot => !order.attendance[slot.id] && state.closures[slot.id]?.closed)
    .map(slot => ({ id:slot.id, reason:state.closures[slot.id].note }));
}
