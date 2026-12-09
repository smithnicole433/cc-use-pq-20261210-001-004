import { code, need, number, words } from '../atlas/values.js';
import { requireRole } from '../atlas/schedule.js';
import { inspect } from '../journey/compose.js';
import { blockedStops, recordAccess } from '../journey/places.js';

function get(state,id) {
  code(id,'行程');
  need(Object.hasOwn(state.orders,id),'order','该预约不存在',404);
  return state.orders[id];
}

function note(order, role, type, at, details) {
  order.version++;
  order.events.push({ type,role,at,version:order.version,...details });
}

function version(order,input) {
  need(number(input.expected,1,10000,'预约版本') === order.version,
    'stale-order','预约已被其他经办更新',409);
}

export function book(state,input,at) {
  requireRole(input.role,'GUIDE');
  const id = code(input.id,'行程');
  need(!Object.hasOwn(state.orders,id),'exists','预约编号已经使用',409);
  const plan = inspect(state,input.visit,input.slots);
  need(plan.fingerprint === input.fingerprint,
    'stale-plan','座位或场务状态已变化，请核对新的行程',409);
  need(!plan.issues.length,'invalid-plan','行程有未解决的接驳或名额问题',409);
  const order = {
    id, visit:plan.input,
    slots:plan.chosen.map(({ id,site,day,start,end }) => ({id,site,day,start,end})),
    route:plan.route, status:'reserved', version:0, attendance:{}, events:[],
  };
  note(order,input.role,'booked',at,{ comment:words(input.note,160,'预约说明') });
  state.orders[id] = order;
  return order;
}

export function cancel(state,input,at) {
  requireRole(input.role,'GUIDE');
  const order = get(state,input.id);
  version(order,input);
  need(order.status === 'reserved' && !Object.keys(order.attendance).length,
    'started','已到访或已取消的行程不能整单取消',409);
  const comment = words(input.note,160,'取消原因');
  order.status = 'cancelled';
  note(order,input.role,'cancelled',at,{ comment });
  return order;
}

export function admit(state,input,at) {
  requireRole(input.role,'HOST');
  const order = get(state,input.id);
  version(order,input);
  need(order.status === 'reserved','cancelled','已取消的行程不能到访',409);
  const slot = order.slots.find(item => item.id === input.slot);
  need(slot,'wrong-slot','此场并非预约的一部分',409);
  need(!state.closures[slot.id]?.closed,'venue-closed','场次停场，暂不能办理到访',409);
  need(!order.attendance[slot.id],'attendance','这一站已有到访记录',409);
  need(order.slots.slice(0,order.slots.indexOf(slot)).every(item => order.attendance[item.id]),
    'prior-stop','须先登记上一站到访',409);
  const minute = number(input.minute,0,1439,'到访时点');
  let windowStart = slot.start - 10;
  let windowEnd = slot.end;
  const delay = state.delays?.[slot.id] ?? null;
  if (delay) {
    windowStart = delay.actualStart - 10;
    windowEnd = delay.actualEnd;
  }
  const grant = order.grants?.[slot.id] ?? null;
  if (grant?.status === 'active') {
    windowStart = grant.start - 10;
    windowEnd = grant.end;
  }
  need(minute >= windowStart && minute < windowEnd,'window','该时点不在签到窗口',409);
  const people = number(input.people,1,order.visit.party,'到访人数');
  order.attendance[slot.id] = { minute, people, at };
  note(order,input.role,'admitted',at,{ slot:slot.id,people,minute });
  return order;
}

export function venue(state,input,at) {
  requireRole(input.role,'HOST');
  return recordAccess(state,input,at);
}

export function lookup(state,id) {
  const order = get(state,id);
  const blocked = order.status === 'cancelled' ? [] : blockedStops(state,order);
  const visited = Object.keys(order.attendance).length;
  const stage = order.status === 'cancelled' ? 'cancelled' :
    blocked.length ? 'blocked' : visited === order.slots.length ? 'done' : visited ? 'visiting' : 'reserved';
  return { ...order, blocked, visited, stage };
}

export function listOrders(state, day) {
  return Object.keys(state.orders).map(id => lookup(state,id)).filter(row => !day || row.visit.day === day)
    .sort((a,b) => b.events[0].at.localeCompare(a.events[0].at) || a.id.localeCompare(b.id))
    .map(({ id,visit,stage,visited,slots,version }) => ({ id,visit,stage,visited,stops:slots.length,version }));
}
