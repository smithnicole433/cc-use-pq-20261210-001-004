import { session, workshops } from './schedule.js';
import { code, need, number } from './values.js';

export function checkOrderShape(order) {
  need(order && typeof order === 'object', 'order-shape', '预约结构损坏', 500);
  code(order.id, '行程');
  need(order.visit && typeof order.visit === 'object', 'order-shape', '缺少行程条件', 500);
  need(Array.isArray(order.slots) && order.slots.length >= 2, 'order-shape', '预约场次缺失', 500);
  number(order.visit.party,1,22,'预约人数');
  number(order.version,1,10001,'预约版本');
  need(order.status === 'reserved' || order.status === 'cancelled', 'order-shape', '预约阶段损坏', 500);
  need(order.events?.length === order.version && order.events[0].type === 'booked' &&
    order.events.every((event,i) => event.version === i+1),
    'order-shape','预约事件版本损坏',500);
  need(order.route?.length === order.slots.length && order.attendance && typeof order.attendance === 'object',
    'order-shape','预约缺少接驳或到访数据',500);
  const assigned = new Set(order.slots.map(slot=>slot.id));
  need(assigned.size === order.slots.length,'order-shape','场次重复',500);
  for(const [id,item] of Object.entries(order.attendance)) {
    need(assigned.has(id) && item && typeof item.at === 'string','order-shape','到访场次归属错误',500);
    number(item.people,1,order.visit.party,'到访人数');
    number(item.minute,0,1439,'到访时点');
  }
  for(const [slotId,grant] of Object.entries(order.grants ?? {})) {
    need(assigned.has(slotId),'order-shape','额外接待归属场次错误',500);
    need(grant && typeof grant.status === 'string','grant-shape','额外接待状态损坏',500);
    number(grant.start,0,1439,'额外接待开始');
    number(grant.end,grant.start + 1,1440,'额外接待结束');
    number(grant.version,1,order.version,'额外接待版本');
  }
  for (const slot of order.slots) {
    const approved = session(slot.id);
    need(approved.day === order.visit.day && approved.site === slot.site &&
      approved.start === slot.start && approved.end === slot.end, 'order-shape','预约场次归属不一致',500);
    number(slot.start, 0, 1440, '开始时刻');
    number(slot.end, slot.start + 1, 1440, '结束时刻');
  }
  return order;
}

export function validateState(state) {
  need(state && typeof state === 'object', 'state-shape', '账册根结构损坏', 500);
  need(state.orders && typeof state.orders === 'object', 'state-shape', '预约集合损坏', 500);
  need(state.closures && typeof state.closures === 'object', 'state-shape', '场务集合损坏', 500);
  const totals = new Map();
  for (const [id,order] of Object.entries(state.orders)) {
    checkOrderShape(order);
    need(id === order.id,'order-shape','预约编号不一致',500);
    if (order.status === 'cancelled') continue;
    for (const item of order.slots) {
      const count = (totals.get(item.id) ?? 0) + order.visit.party;
      need(count <= session(item.id).capacity,'order-shape','记录占用超额',500);
      totals.set(item.id,count);
    }
  }
  for (const [slot, closure] of Object.entries(state.closures)) {
    session(slot);
    need(typeof closure.closed === 'boolean', 'closure-shape', '场务状态损坏', 500);
    number(closure.version, 1, 100000, '场务版本');
  }
  for (const [slot, delay] of Object.entries(state.delays ?? {})) {
    const approved = session(slot);
    need(delay && typeof delay.actualStart === 'number' && typeof delay.actualEnd === 'number',
      'delay-shape', '复场承诺结构损坏', 500);
    number(delay.actualStart, 0, 1439, '实际开课时间');
    number(delay.actualEnd, delay.actualStart + 1, 1440, '实际结束时间');
    need(delay.actualEnd === delay.actualStart + workshops[approved.site].duration,
      'delay-shape', '延时复场须按完整活动时长', 500);
    number(delay.version, 1, 100000, '复场版本');
  }
  return true;
}
