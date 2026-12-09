import { workshops, days, prettyTime } from './schedule.js';
import { availability } from '../journey/places.js';
import { lookup, listOrders } from '../gate/orders.js';
import { need } from './values.js';

function countBy(items, key) {
  const values = {};
  for (const item of items) values[item[key]] = (values[item[key]] ?? 0) + 1;
  return values;
}

export function daySummary(state, day) {
  const slots = availability(state, day);
  const orders = listOrders(state, day);
  const usage = slots.map(slot => ({
    id: slot.id, title: workshops[slot.site].title, start: prettyTime(slot.start),
    end: prettyTime(slot.end), capacity: slot.capacity, booked: slot.booked,
    free: slot.closure?.closed ? 0 : slot.free, status: slot.closure?.closed ? 'closed' : 'open',
  }));
  const groups = countBy(orders, 'stage');
  return { day, slots: usage, orders, groups };
}

export function rangeSummary(state, start, end) {
  const begin = days.indexOf(start);
  const finish = days.indexOf(end);
  need(begin >= 0 && finish >= begin, 'range', '日期范围无效');
  const data = days.slice(begin, finish + 1).map(day => daySummary(state, day));
  return {
    start, end, days: data,
    totals: {
      days: data.length,
      sessions: data.reduce((n, row) => n + row.slots.length, 0),
      orders: data.reduce((n, row) => n + row.orders.length, 0),
      booked: data.reduce((n, row) => n + row.slots.reduce((m, slot) => m + slot.booked, 0), 0),
    },
  };
}

export function orderAudit(state, id) {
  const order = lookup(state, id);
  const records = order.events.map((event, index) => ({
    sequence: index + 1,
    type: event.type,
    role: event.role,
    at: event.at,
    slot: event.slot ?? null,
    people: event.people ?? null,
    comment: event.comment ?? null,
  }));
  return {
    id: order.id,
    day: order.visit.day,
    group: order.visit.group,
    status: order.status,
    stage: order.stage,
    party: order.visit.party,
    stops: order.slots.map(slot => ({
      id: slot.id, site: slot.site, start: prettyTime(slot.start), end: prettyTime(slot.end),
      attendance: order.attendance[slot.id] ?? null,
    })),
    records,
  };
}

export function occupancyMatrix(state, day) {
  const rows = availability(state, day).map(slot => {
    const orders = Object.values(state.orders).filter(order =>
      order.status !== 'cancelled' && order.slots.some(item => item.id === slot.id));
    return {
      id: slot.id,
      start: prettyTime(slot.start),
      site: slot.site,
      capacity: slot.capacity,
      groups: orders.length,
      people: slot.booked,
      available: slot.closure?.closed ? 0 : slot.free,
    };
  });
  return { day, rows };
}

export function siteSummary(state, siteId) {
  need(Object.hasOwn(workshops, siteId), 'site', '工坊不存在', 404);
  const daysData = days.map(day => {
    const rows = availability(state, day).filter(slot => slot.site === siteId);
    return {
      day,
      open: rows.filter(row => !row.closure?.closed).length,
      closed: rows.filter(row => row.closure?.closed).length,
      free: rows.reduce((total, row) => total + (row.closure?.closed ? 0 : row.free), 0),
      booked: rows.reduce((total, row) => total + row.booked, 0),
    };
  });
  return { site: siteId, title: workshops[siteId].title, days: daysData };
}
