import { requireRole, session, workshops, prettyTime } from '../atlas/schedule.js';
import { code, need, number, words } from '../atlas/values.js';
import { legs } from '../atlas/walk.js';
import { evaluateRebook, extraWindow } from '../journey/relay.js';

function mustOrder(state, id) {
  code(id, '行程');
  const order = state.orders[id];
  need(order, 'order', '该预约不存在', 404);
  return order;
}

function expectVersion(order, input) {
  number(input.expected, 1, 10000, '预约版本');
  need(input.expected === order.version, 'stale-order', '预约已被其他经办更新，请重新核对', 409);
}

function appendEvent(order, role, type, at, details) {
  order.version++;
  order.events.push({ type, role, at, version: order.version, ...details });
}

function noteText(input, label, fallback) {
  return input.note && String(input.note).trim() ? words(input.note, 160, label) : fallback;
}

/*
 * 场务确认剪艺坊实际可开课时间（延时复场承诺）。
 * 活动仍按工坊完整时长进行，实际结束 = 实际开课 + 时长。
 * 若该场此前登记了临时停场，确认复场同时把停场状态恢复为开放，
 * 使原预约的到访登记可以按实际窗口办理。
 */
export function delayCommit(state, input, at) {
  requireRole(input.role, 'HOST');
  const slot = session(input.slot);
  const actualStart = number(input.actualStart, 0, 1439, '实际开课时间');
  const duration = workshops[slot.site].duration;
  const actualEnd = actualStart + duration;
  need(actualEnd <= 1440, 'delay-time', '实际开课加上完整活动时长超出当日时间范围');
  const previous = state.delays?.[slot.id] ?? null;
  need(number(input.expected, 0, 100000, '复场版本') === (previous?.version ?? 0),
    'stale-delay', '复场承诺已变化，请重新读取后再确认', 409);
  const note = noteText(input, '复场说明', '延时复场，按完整活动时长接待');
  const committed = {
    slot: slot.id, actualStart, actualEnd, duration,
    version: (previous?.version ?? 0) + 1, note, at,
  };
  state.delays ??= {};
  state.delays[slot.id] = committed;
  let closure = state.closures[slot.id] ?? null;
  if (closure?.closed) {
    closure = {
      closed: false,
      version: closure.version + 1,
      note: '延时复场 ' + prettyTime(actualStart) + ' 实际开课 · ' + note,
      at,
    };
    state.closures[slot.id] = closure;
  }
  return { delay: committed, closure };
}

/*
 * 展馆在现场确认一段额外接待时间。
 * 这是挂在原预约原场次上的接待承诺：回执与原场次留位不变，
 * 仅当整段活动能完整进行且不扰动同馆其他排期/承诺时才生效。
 */
export function extraGrant(state, input, at) {
  requireRole(input.role, 'HOST');
  const order = mustOrder(state, input.id);
  expectVersion(order, input);
  need(order.status === 'reserved', 'cancelled', '已取消的行程不能确认额外接待', 409);
  const slotId = code(input.slot, '场次');
  const index = order.slots.findIndex(item => item.id === slotId);
  need(index >= 0, 'wrong-slot', '此站并非预约的一部分', 409);
  need(!order.attendance[slotId], 'attendance', '这一站已有到访记录，不能再确认额外接待', 409);
  const start = number(input.start, 0, 1439, '额外接待开始');
  const check = extraWindow(state, order, slotId, start);
  if (check.problems.length) {
    const reason = check.problems[0];
    const message = reason.reason === 'deadline'
      ? '额外接待 ' + prettyTime(check.end) + ' 结束，晚于该团已约最晚结束 ' + prettyTime(order.visit.finish)
      : reason.reason === 'grant'
        ? '额外接待与 ' + reason.order + ' 已确认的加时安排重叠'
        : '额外接待与 ' + reason.slot + ' 的准时排期重叠，本次无法完整接待';
    throw Object.assign(new Error(message), { code: 'extra-clash', status: 409 });
  }
  const note = noteText(input, '额外接待说明', '展馆现场确认额外接待，按完整时长接待');
  appendEvent(order, input.role, 'extra', at, { slot: slotId, start: check.start, end: check.end, comment: note });
  order.grants ??= {};
  order.grants[slotId] = {
    slot: slotId, start: check.start, end: check.end, status: 'active',
    version: order.version, note, at,
  };
  return order;
}

/*
 * 领队正式确认替补场次（改约）。
 * 只替换复场本站之后的下游场次，工坊活动顺序、已登记的前站事实保留；
 * 原下游场次的接待资格随版本更新失效，其席位在同一事务内重新可约。
 */
export function rebookOrder(state, input, at) {
  requireRole(input.role, 'GUIDE');
  const order = mustOrder(state, input.id);
  expectVersion(order, input);
  need(order.status === 'reserved', 'cancelled', '已取消的行程不能改约', 409);
  const fromId = code(input.from, '复场本站');
  const fromIndex = order.slots.findIndex(item => item.id === fromId);
  need(fromIndex >= 0, 'wrong-slot', '复场本站不在预约中', 409);
  const oldSuffix = order.slots.slice(fromIndex + 1);
  const rawIds = Array.isArray(input.slots) ? input.slots : [];
  need(rawIds.length === oldSuffix.length, 'list', '替补场次数量须与原定下游站数一致');
  const newIds = rawIds.map(value => code(value, '场次'));
  need(new Set(newIds).size === newIds.length, 'duplicate', '替补场次有重复');
  need(typeof input.token === 'string' && /^[a-f0-9]{64}$/.test(input.token),
    'token', '请先核对替补衔接再确认', 409);

  const newSnapshots = newIds.map(id => {
    const approved = session(id);
    need(approved.day === order.visit.day, 'day', '替补场次不属于同一研学日', 404);
    return { id: approved.id, site: approved.site, day: approved.day, start: approved.start, end: approved.end };
  });
  newSnapshots.forEach((slot, index) =>
    need(slot.site === oldSuffix[index].site, 'order', '替补活动须按原定工坊顺序继续'));

  const plan = evaluateRebook(state, order, fromIndex, newSnapshots);
  need(plan.token === input.token, 'stale-relay',
    '复场时间、场务状态或名额已变化，请重新核对替补安排', 409);
  need(!newIds.some(id => order.slots.some(item => item.id === id)),
    'duplicate', '替补场次不能是原行程已有场次');
  if (plan.issues.length) {
    const text = plan.issues.map(issue =>
      issue.reason === 'walk' ? issue.slot + ' 步行仍不足 ' + issue.minutes + ' 分钟'
        : issue.reason === 'deadline' ? issue.slot + ' 超过最晚结束时间'
          : issue.reason === 'capacity' ? issue.slot + ' 余位不足'
            : issue.slot + ' 仍处停场').join('；');
    throw Object.assign(new Error('替补安排已不可行：' + text), { code: 'invalid-relay', status: 422 });
  }

  const prefix = order.slots.slice(0, fromIndex + 1);
  order.slots = [...prefix, ...newSnapshots];
  order.route = legs(order.visit.gate, order.visit.ready, order.slots, order.visit.pace);
  for (const old of oldSuffix) {
    const grant = order.grants?.[old.id];
    if (grant && grant.status === 'active') {
      grant.status = 'superseded';
      grant.supersededAt = at;
    }
  }
  const note = noteText(input, '改约说明', '领队确认改约到替补场次');
  appendEvent(order, input.role, 'rebooked', at, {
    from: fromId, old: oldSuffix.map(item => item.id), slots: newIds, comment: note,
  });
  return order;
}
