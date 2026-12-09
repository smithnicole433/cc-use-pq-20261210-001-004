import { session,site } from '../atlas/schedule.js';
import { lookup } from './orders.js';

function affectedOrder(order, slot) {
  if (order.status === 'cancelled') return null;
  const index = order.slots.findIndex(item => item.id === slot.id);
  if (index < 0) return null;
  const prior = order.slots.slice(0,index);
  const after = order.slots.slice(index+1);
  return {
    id:order.id, group:order.visit.group, stage:order.stage,
    party:order.visit.party, checked:order.attendance[slot.id]?.people ?? 0,
    before:prior.filter(item=>order.attendance[item.id]).length,
    later:after.filter(item=>!order.attendance[item.id]).length,
  };
}

export function impact(state, id) {
  const slot = session(id);
  const closure = state.closures[id] ?? null;
  const candidates = Object.keys(state.orders).map(orderId=>lookup(state,orderId));
  const orders = candidates.map(order=>affectedOrder(order,slot)).filter(Boolean);
  const pending = orders.filter(order=>!order.checked);
  const finished = orders.filter(order=>order.checked);
  const count = rows => rows.reduce((n,order)=>n+order.party,0);
  return {
    slot, site:site(slot.site), closure,
    awaiting:pending, attended:finished,
    people:count(orders), atRisk:closure?.closed ? count(pending) : 0,
    laterStops:pending.reduce((n,order)=>n+order.later,0),
  };
}
