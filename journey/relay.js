import { createHash } from 'node:crypto';
import { onDay, session, workshops } from '../atlas/schedule.js';
import { travel } from '../atlas/walk.js';
import { availability, occupied } from './places.js';
import { code, need, object } from '../atlas/values.js';

/*
 * 延时复场接续核对。
 *
 * 一场工坊临时检查器具后晚开课，但仍按课表规定的完整活动时长接待，
 * 因此该站的实际结束时刻 = 实际开课 + 工坊时长。本模块只做实时核对，
 * 不占用、不释放任何席位：只有 gate/adjust.js 中的正式办理才改账册。
 */

export function delayOf(state, slotId) {
  return state.delays?.[slotId] ?? null;
}

export function compactDelay(delay) {
  if (!delay) return null;
  return { slot: delay.slot, actualStart: delay.actualStart, actualEnd: delay.actualEnd, version: delay.version };
}

export function effectiveStart(state, slot) {
  return delayOf(state, slot.id)?.actualStart ?? slot.start;
}

export function effectiveEnd(state, slot) {
  return delayOf(state, slot.id)?.actualEnd ?? slot.end;
}

function compactLeg(leg) {
  return {
    slot: leg.slot, site: leg.site, from: leg.from, walk: leg.walk,
    departed: leg.departed, arrive: leg.arrive, start: leg.start, end: leg.end, slack: leg.slack,
    ...(Number.isInteger(leg.free) ? { free: leg.free } : {}),
  };
}

// 从 fromSite 的 departed 时刻出发，按 pace 依次走完后续场次。
function chain(state, fromSite, departed, slots, pace) {
  let from = fromSite;
  let at = departed;
  return slots.map(slot => {
    const walk = travel(from, slot.site, pace);
    const arrive = at + walk;
    const leg = {
      slot: slot.id, site: slot.site, from, walk, departed: at, arrive,
      start: slot.start, end: slot.end, slack: slot.start - arrive,
    };
    from = slot.site;
    at = effectiveEnd(state, slot);
    return leg;
  });
}

function issueFor(state, slot, leg, finish) {
  const issues = [];
  if (state.closures[slot.id]?.closed) issues.push({ slot: slot.id, reason: 'closed' });
  if (leg.slack < 0) issues.push({ slot: slot.id, reason: 'walk', minutes: -leg.slack });
  if (effectiveEnd(state, slot) > finish) issues.push({ slot: slot.id, reason: 'deadline' });
  return issues;
}

// 核对 order 在 fromIndex 这一复场本站之后的原定下游（活动顺序不变）。
export function assessSuffix(state, order, fromIndex) {
  const from = order.slots[fromIndex];
  const tail = order.slots.slice(fromIndex + 1);
  const legs = chain(state, from.site, effectiveEnd(state, from), tail, order.visit.pace);
  const issues = tail.flatMap((slot, index) => issueFor(state, slot, legs[index], order.visit.finish));
  return {
    from: {
      id: from.id, site: from.site, start: from.start, end: from.end,
      actualStart: effectiveStart(state, from), actualEnd: effectiveEnd(state, from),
      delayed: Boolean(delayOf(state, from.id)),
    },
    legs: legs.map(compactLeg),
    issues,
    ok: issues.length === 0,
    finalEnd: tail.length ? effectiveEnd(state, tail[tail.length - 1]) : effectiveEnd(state, from),
  };
}

function overlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

/*
 * 展馆现场额外接待：只能是一段不与当日同馆已排场次（含该团原约场次，
 * 因为同场还有其他团的准时安排）及其他团已确认加时重叠的完整活动。
 */
export function extraWindow(state, order, slotId, start) {
  const slot = order.slots.find(item => item.id === slotId);
  need(slot, 'wrong-slot', '额外接待的站点不在原预约中', 409);
  const duration = workshops[slot.site].duration;
  const end = start + duration;
  const problems = [];
  if (end > 1440) problems.push({ reason: 'time', minutes: end - 1440 });
  if (end > order.visit.finish) {
    problems.push({ reason: 'deadline', end, finish: order.visit.finish });
  }
  for (const scheduled of onDay(order.visit.day).filter(item => item.site === slot.site)) {
    if (overlap(start, end, scheduled.start, scheduled.end)) {
      problems.push({ reason: 'overlap', slot: scheduled.id, start: scheduled.start, end: scheduled.end });
    }
  }
  for (const other of Object.values(state.orders)) {
    if (other.id === order.id || other.status === 'cancelled') continue;
    for (const grant of Object.values(other.grants ?? {})) {
      if (grant.status !== 'active') continue;
      const granted = session(grant.slot);
      if (granted.site === slot.site && overlap(start, end, grant.start, grant.end)) {
        problems.push({ reason: 'grant', order: other.id, slot: grant.slot });
      }
    }
  }
  return { slot: slotId, site: slot.site, duration, start, end, problems };
}

// 为原下一站建议一段排在原场次结束之后的完整加时（如 11:20–11:50 场后 11:55–12:25）。
export function suggestExtra(state, order, slotId) {
  const slot = order.slots.find(item => item.id === slotId);
  if (!slot || order.attendance[slotId]) return null;
  const duration = workshops[slot.site].duration;
  const start = slot.end + 5;
  if (start + duration > 1440) return null;
  const check = extraWindow(state, order, slotId, start);
  return check.problems.length ? null : { start: check.start, end: check.end };
}

// 从复场后的本站出发，按原定工坊顺序寻找可替换的下游场次组合（只核对，不占座）。
export function backupPaths(state, order, fromIndex, limit = 3) {
  const from = order.slots[fromIndex];
  const wanted = order.slots.slice(fromIndex + 1);
  if (!wanted.length) return [];
  const rows = availability(state, order.visit.day);
  const byPosition = wanted.map((_, index) => rows.filter(row =>
    row.site === wanted[index].site && !row.closure?.closed));
  const paths = [];
  function visit(position, fromSite, departed, chosen, legs) {
    if (position === wanted.length) {
      paths.push({ ids: chosen.map(item => item.id), end: departed, legs: legs.map(compactLeg) });
      return;
    }
    for (const row of byPosition[position]) {
      if (row.free < order.visit.party) continue;
      if (order.slots.some(item => item.id === row.id)) continue;
      const walk = travel(fromSite, row.site, order.visit.pace);
      const arrive = departed + walk;
      if (arrive > row.start) continue;
      if (row.end > order.visit.finish) continue;
      const leg = {
        slot: row.id, site: row.site, from: fromSite, walk, departed, arrive,
        start: row.start, end: row.end, slack: row.start - arrive, free: row.free,
      };
      visit(position + 1, row.site, row.end, [...chosen, row], [...legs, leg]);
    }
  }
  visit(0, from.site, effectiveEnd(state, from), [], []);
  paths.sort((a, b) => a.end - b.end ||
    a.legs.reduce((sum, leg) => sum + leg.slack, 0) - b.legs.reduce((sum, leg) => sum + leg.slack, 0) ||
    a.ids.join('/').localeCompare(b.ids.join('/')));
  return paths.slice(0, limit);
}

export function rebookToken(state, order, fromId, oldIds, newIds) {
  const occupancy = occupied(state);
  const proof = {
    orderVersion: order.version,
    from: fromId,
    old: oldIds,
    next: newIds,
    delays: state.delays ?? {},
    closures: state.closures ?? {},
    occupancy: Object.fromEntries([...occupancy].sort((a, b) => a[0].localeCompare(b[0]))),
  };
  return createHash('sha256').update(JSON.stringify(proof)).digest('hex');
}

// 统一的改约可行性核算：时刻、停场、最晚结束，以及释放旧下游后的名额。
export function evaluateRebook(state, order, fromIndex, newSnapshots) {
  const from = order.slots[fromIndex];
  const oldSuffix = order.slots.slice(fromIndex + 1);
  const legs = chain(state, from.site, effectiveEnd(state, from), newSnapshots, order.visit.pace);
  const issues = [];
  legs.forEach((leg, index) => {
    const slot = newSnapshots[index];
    if (state.closures[slot.id]?.closed) issues.push({ slot: slot.id, reason: 'closed' });
    if (leg.slack < 0) issues.push({ slot: slot.id, reason: 'walk', minutes: -leg.slack });
    if (effectiveEnd(state, slot) > order.visit.finish) issues.push({ slot: slot.id, reason: 'deadline' });
  });
  const adjusted = occupied(state);
  for (const old of oldSuffix) {
    adjusted.set(old.id, (adjusted.get(old.id) ?? 0) - order.visit.party);
  }
  for (const slot of newSnapshots) {
    const count = adjusted.get(slot.id) ?? 0;
    if (count + order.visit.party > session(slot.id).capacity) {
      issues.push({ slot: slot.id, reason: 'capacity', free: session(slot.id).capacity - count });
    }
  }
  const token = rebookToken(state, order, from.id, oldSuffix.map(item => item.id), newSnapshots.map(item => item.id));
  return { legs: legs.map(compactLeg), issues, token, oldIds: oldSuffix.map(item => item.id) };
}

function compactSlot(slot) {
  return { id: slot.id, site: slot.site, day: slot.day, start: slot.start, end: slot.end, capacity: slot.capacity };
}

// POST /api/relay-check：领队在确认前核对一段替补安排，返回凭证但不写账册。
export function relayCheck(state, body) {
  object(body);
  const id = code(body.id, '行程');
  const order = state.orders[id];
  need(order, 'order', '该预约不存在', 404);
  need(order.status === 'reserved', 'cancelled', '已取消的行程不能改约', 409);
  const fromId = code(body.from, '复场本站');
  const fromIndex = order.slots.findIndex(item => item.id === fromId);
  need(fromIndex >= 0, 'wrong-slot', '复场本站不在预约中', 409);
  const wantedSites = order.slots.slice(fromIndex + 1).map(item => item.site);
  const rawIds = Array.isArray(body.slots) ? body.slots : [];
  need(rawIds.length === wantedSites.length, 'list', '替补场次数量须与原定下游站数一致');
  const newIds = rawIds.map(value => code(value, '场次'));
  need(new Set(newIds).size === newIds.length, 'duplicate', '替补场次有重复');
  const chosen = newIds.map(id => {
    const approved = session(id);
    need(approved.day === order.visit.day, 'day', '替补场次不属于同一研学日', 404);
    return compactSlot(approved);
  });
  chosen.forEach((slot, index) =>
    need(slot.site === wantedSites[index], 'order', '替补活动须按原定工坊顺序'));
  need(!newIds.some(id => order.slots.some(item => item.id === id)), 'duplicate', '替补场次不能是原行程已有场次');
  const plan = evaluateRebook(state, order, fromIndex, chosen);
  return {
    id: order.id, version: order.version, from: fromId, slots: newIds, chosen,
    route: plan.legs, issues: plan.issues, feasible: plan.issues.length === 0, token: plan.token,
  };
}

function cardForGroup(state, order, delaySlotId) {
  const fromIndex = order.slots.findIndex(item => item.id === delaySlotId);
  const continuation = assessSuffix(state, order, fromIndex);
  const backups = backupPaths(state, order, fromIndex);
  const nextSlot = order.slots[fromIndex + 1] ?? null;
  const grant = nextSlot ? order.grants?.[nextSlot.id] ?? null : null;
  const suggestion = nextSlot ? suggestExtra(state, order, nextSlot.id) : null;
  const firstLeg = continuation.legs[0] ?? null;
  return {
    id: order.id,
    version: order.version,
    group: order.visit.group,
    party: order.visit.party,
    pace: order.visit.pace,
    finish: order.visit.finish,
    delaySlot: delaySlotId,
    from: continuation.from,
    next: nextSlot ? { id: nextSlot.id, site: nextSlot.site, start: nextSlot.start, end: nextSlot.end } : null,
    currentAttendance: order.attendance[delaySlotId] ?? null,
    continuation: {
      ok: continuation.ok,
      arrive: firstLeg?.arrive ?? continuation.from.actualEnd,
      slack: firstLeg?.slack ?? null,
      walk: firstLeg?.walk ?? null,
      legs: continuation.legs,
      issues: continuation.issues,
      finalEnd: continuation.finalEnd,
    },
    verdict: continuation.ok ? 'original' : 'adjust',
    backups: backups.map(path => ({
      id: path.ids[0], ids: path.ids, end: path.end,
      leg: path.legs[0] ? compactLeg(path.legs[0]) : null,
      legs: path.legs,
    })),
    extra: {
      slot: nextSlot?.id ?? null,
      suggestion,
      grant: grant ? { slot: grant.slot, start: grant.start, end: grant.end, status: grant.status, version: grant.version } : null,
    },
  };
}

// GET /api/relay：场务工作台的延时复场接续板，一次取回窄屏所需的全部紧凑数据。
// 板块覆盖所有已有延时承诺、或登记过停场/恢复的场次（后者对应按时恢复、无需改约的入口）。
export function relayBoard(state, day) {
  need(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day), 'day', '请选择研学日', 404);
  const orders = Object.values(state.orders)
    .filter(order => order.visit.day === day)
    .map(order => {
      const blocked = order.status === 'reserved' &&
        order.slots.some(slot => !order.attendance[slot.id] && state.closures[slot.id]?.closed);
      const visited = Object.keys(order.attendance).length;
      const stage = order.status === 'cancelled' ? 'cancelled' :
        blocked ? 'blocked' : visited === order.slots.length ? 'done' : visited ? 'visiting' : 'reserved';
      return {
        id: order.id, version: order.version, stage, visited, stops: order.slots.length,
        visit: { group: order.visit.group, party: order.visit.party },
      };
    });
  const relevant = new Set([
    ...Object.keys(state.delays ?? {}),
    ...Object.keys(state.closures ?? {}),
  ]);
  const board = [...relevant]
    .filter(slotId => {
      try { session(slotId); return session(slotId).day === day; } catch { return false; }
    })
    .map(slotId => {
      const slot = session(slotId);
      const delay = delayOf(state, slotId);
      const closure = state.closures[slotId] ?? null;
      const groups = Object.values(state.orders)
        .filter(order => order.status === 'reserved' && order.slots.some(item => item.id === slotId))
        .map(order => cardForGroup(state, order, slotId));
      return {
        slot: slotId, site: slot.site, start: slot.start, end: slot.end,
        mode: delay ? 'delay' : 'resume',
        delay: compactDelay(delay),
        closure: closure ? { closed: closure.closed, version: closure.version, note: closure.note } : null,
        effectiveEnd: delay?.actualEnd ?? slot.end, groups,
      };
    })
    .filter(section => section.groups.length)
    .sort((a, b) => a.slot.localeCompare(b.slot));
  return { day, orders, board };
}
