import { days,workshops,gates,roster,roles,onDay } from './schedule.js';
import { availability } from '../journey/places.js';
import { listOrders } from '../gate/orders.js';
import { need } from './values.js';

export function reference() {
  return { days,workshops,gates,roster,roles,defaultDay:days[0] };
}

export function calendar(state, day, filter = '') {
  if (filter) need(Object.hasOwn(workshops,filter),'site','工坊不存在',404);
  const items = availability(state,day).filter(item => !filter || item.site === filter);
  return {
    day, rows:items,
    totals:items.reduce((totals,item) => {
      totals.open += item.closure?.closed ? 0 : 1;
      totals.capacity += item.capacity;
      totals.booked += item.booked;
      totals.free += item.closure?.closed ? 0 : item.free;
      return totals;
    },{open:0,capacity:0,booked:0,free:0}),
  };
}

export function desk(state, day) {
  if (day) onDay(day);
  const orders = listOrders(state,day);
  const counters = {reserved:0,blocked:0,visiting:0,done:0,cancelled:0};
  for (const order of orders) counters[order.stage]++;
  return {day,orders,counters};
}
