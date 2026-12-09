import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBook } from '../gate/book.js';
import { inspect } from '../journey/compose.js';
import { relayBoard, relayCheck } from '../journey/relay.js';
import { availability } from '../journey/places.js';

const day = '2026-12-15';
const fixed = () => new Date('2026-12-10T02:30:00Z');
const sharedSlots = ['LAC-15-1', 'PAP-15-2', 'MUSE-15-3'];
const visitA = {
  day, gate: 'WEST', group: 'RIVER', pace: 'regular', party: 8, ready: 510, finish: 720,
  venues: ['LAC', 'PAP', 'MUSE'],
};
const visitB = {
  day, gate: 'WEST', group: 'POPLAR', pace: 'slow', party: 4, ready: 510, finish: 810,
  venues: ['LAC', 'PAP', 'MUSE'],
};

function booking(book, id, visit, slots = sharedSlots) {
  const candidate = inspect(book.get(), visit, slots);
  return {
    request: 'NEW-' + id, id, role: 'GUIDE', visit, slots,
    fingerprint: candidate.fingerprint, note: '研学负责人确认本次联程',
  };
}
function admit(book, id, expected, slot, minute, people, request) {
  return book.perform('admit', {
    request: request ?? 'ADMIT-' + id + '-' + expected + '-' + slot, id, role: 'HOST',
    expected, slot, minute, people,
  });
}
function closePap(book) {
  return book.perform('venue', {
    request: 'CLOSE-PAP-15-2', role: 'HOST', slot: 'PAP-15-2', expected: 0,
    closed: true, note: '纸窗剪艺坊临时检查器具',
  });
}
function lateDelay(book, actualStart = 631, expected = 0, request = 'DELAY-PAP-LATE') {
  return book.perform('delay', {
    request, role: 'HOST', slot: 'PAP-15-2', expected, actualStart,
    note: '器具检查结束，晚几分钟复场，剪纸仍做满 40 分钟',
  });
}
function seedTwoGroups(book) {
  book.perform('book', booking(book, 'RELAY-A', visitA));
  book.perform('book', booking(book, 'RELAY-B', visitB));
  admit(book, 'RELAY-A', 1, 'LAC-15-1', 540, 8, 'SEED-A-LAC');
  admit(book, 'RELAY-B', 1, 'LAC-15-1', 540, 4, 'SEED-B-LAC');
  closePap(book);
}

test('晚开课 6 分钟：普通步速团仍能赶上原展馆场，慢行团赶不上并得到替补与加时', () => {
  const book = openBook(':memory:', fixed);
  try {
    seedTwoGroups(book);
    const delayed = lateDelay(book);
    assert.equal(delayed.value.delay.actualStart, 631);
    assert.equal(delayed.value.delay.actualEnd, 671);
    assert.equal(delayed.value.closure.closed, false);
    assert.equal(delayed.value.closure.version, 2);

    const board = relayBoard(book.get(), day);
    assert.equal(board.board.length, 1);
    const section = board.board[0];
    assert.equal(section.slot, 'PAP-15-2');
    assert.deepEqual(section.groups.map(g => g.id), ['RELAY-A', 'RELAY-B']);
    const [a, b] = section.groups;

    assert.equal(a.verdict, 'original');
    assert.equal(a.continuation.ok, true);
    assert.equal(a.continuation.arrive, 679);
    assert.equal(a.continuation.slack, 1);
    assert.deepEqual(a.continuation.issues, []);
    assert.deepEqual(a.backups, []);

    assert.equal(b.verdict, 'adjust');
    assert.equal(b.continuation.ok, false);
    assert.equal(b.continuation.arrive, 683);
    assert.equal(b.continuation.slack, -3);
    assert.deepEqual(b.continuation.issues, [{ slot: 'MUSE-15-3', reason: 'walk', minutes: 3 }]);
    assert.equal(b.backups.length, 1);
    assert.equal(b.backups[0].id, 'MUSE-15-4');
    assert.equal(b.backups[0].leg.arrive, 683);
    assert.equal(b.backups[0].leg.slack, 82);
    assert.equal(b.backups[0].leg.free, 22);
    assert.equal(b.extra.suggestion.start, 715);
    assert.equal(b.extra.suggestion.end, 745);

    // 核对动作不写账册、不占座：原场余位仍是 A8+B4 占用后的 10 位。
    const check = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    assert.equal(check.feasible, true);
    assert.equal(check.token.length, 64);
    const muse3 = availability(book.get(), day).find(row => row.id === 'MUSE-15-3');
    assert.equal(muse3.booked, 12);
    assert.equal(muse3.free, 10);
    assert.deepEqual(book.get().orders['RELAY-B'].slots.map(s => s.id), sharedSlots);

    // 紧凑工作台响应本身远小于 16 KiB。
    assert.ok(Buffer.byteLength(JSON.stringify(board), 'utf8') < 8192);
  } finally { book.close(); }
});

test('展馆确认不重叠的额外接待后可沿用原回执，并按加时窗口登记剪纸后的展馆到访', () => {
  const book = openBook(':memory:', fixed);
  try {
    seedTwoGroups(book);
    lateDelay(book, 631, 0, 'DELAY-KEEP');
    const granted = book.perform('extra', {
      request: 'EXTRA-B-MUSE', role: 'HOST', id: 'RELAY-B', expected: 2,
      slot: 'MUSE-15-3', start: 715, note: '展馆为慢行团保留一段加时观察',
    });
    assert.equal(granted.value.version, 3);
    assert.equal(granted.value.grants['MUSE-15-3'].status, 'active');

    // 与原场次重叠或超过最晚结束的加时不能确认。
    assert.throws(() => book.perform('extra', {
      request: 'EXTRA-B-BAD1', role: 'HOST', id: 'RELAY-B', expected: 3,
      slot: 'MUSE-15-3', start: 690, note: '重叠',
    }), { code: 'extra-clash' });
    assert.throws(() => book.perform('extra', {
      request: 'EXTRA-B-BAD2', role: 'HOST', id: 'RELAY-B', expected: 3,
      slot: 'MUSE-15-3', start: 790, note: '超时',
    }), { code: 'extra-clash' });

    // 剪纸先登记一次（按延时窗口），再按加时窗口登记展馆，全程各站一次。
    admit(book, 'RELAY-B', 3, 'PAP-15-2', 640, 4, 'B-PAP-ONCE');
    const muse = admit(book, 'RELAY-B', 4, 'MUSE-15-3', 720, 4, 'B-MUSE-EXTRA');
    assert.equal(muse.value.version, 5);
    assert.deepEqual(Object.keys(muse.value.attendance).sort(), ['LAC-15-1', 'MUSE-15-3', 'PAP-15-2']);
    assert.equal(muse.value.attendance['PAP-15-2'].minute, 640);
    assert.equal(muse.value.attendance['MUSE-15-3'].minute, 720);
    const board = relayBoard(book.get(), day);
    const b = board.board[0].groups.find(g => g.id === 'RELAY-B');
    assert.equal(b.extra.grant.status, 'active');
    assert.equal(book.get().orders['RELAY-B'].status, 'reserved');
  } finally { book.close(); }
});

test('领队正式改约替补场：原资格失效、原席位同事务释放，前两站事实保留且新站可登记', () => {
  const book = openBook(':memory:', fixed);
  try {
    seedTwoGroups(book);
    lateDelay(book, 631, 0, 'DELAY-REBOOK');
    admit(book, 'RELAY-B', 2, 'PAP-15-2', 642, 4, 'B-PAP-BEFORE-CHANGE');

    const check = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    assert.equal(check.feasible, true);
    const changed = book.perform('rebook', {
      request: 'REBOOK-B-1', role: 'GUIDE', id: 'RELAY-B', expected: 3,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: check.token, note: '领队确认改到 12:45 展馆场',
    });
    const order = changed.value;
    assert.equal(order.version, 4);
    assert.deepEqual(order.slots.map(s => s.id), ['LAC-15-1', 'PAP-15-2', 'MUSE-15-4']);
    const rebookEvent = order.events.at(-1);
    assert.equal(rebookEvent.type, 'rebooked');
    assert.deepEqual(rebookEvent.old, ['MUSE-15-3']);
    assert.deepEqual(rebookEvent.slots, ['MUSE-15-4']);
    assert.deepEqual(Object.keys(order.attendance).sort(), ['LAC-15-1', 'PAP-15-2']);
    assert.equal(order.attendance['LAC-15-1'].people, 4);
    assert.equal(order.attendance['PAP-15-2'].people, 4);

    const rows = availability(book.get(), day);
    assert.equal(rows.find(r => r.id === 'MUSE-15-3').booked, 8);
    assert.equal(rows.find(r => r.id === 'MUSE-15-3').free, 14);
    assert.equal(rows.find(r => r.id === 'MUSE-15-4').booked, 4);
    assert.equal(rows.find(r => r.id === 'MUSE-15-4').free, 18);

    // 旧凭证在版本变化后不能再次使用。
    assert.throws(() => book.perform('rebook', {
      request: 'REBOOK-B-STALE', role: 'GUIDE', id: 'RELAY-B', expected: 4,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: check.token,
    }), { code: 'stale-relay' });

    const done = admit(book, 'RELAY-B', 4, 'MUSE-15-4', 770, 4, 'B-MUSE-NEW');
    assert.equal(done.value.version, 5);
    assert.deepEqual(Object.keys(done.value.attendance).sort(), ['LAC-15-1', 'MUSE-15-4', 'PAP-15-2']);
  } finally { book.close(); }
});

test('替补核对后工坊再次变更实际开课时间，旧凭证失效，按当前承诺重新核对仍可接续', () => {
  const book = openBook(':memory:', fixed);
  try {
    seedTwoGroups(book);
    lateDelay(book, 631, 0, 'DELAY-FIRST');
    const first = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    // 剪艺坊把实际开课再推迟到 10:40（实际结束 11:20 = 680）。
    lateDelay(book, 640, 1, 'DELAY-SECOND');
    assert.throws(() => book.perform('rebook', {
      request: 'REBOOK-TOKEN-OLD', role: 'GUIDE', id: 'RELAY-B', expected: 2,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: first.token,
    }), { code: 'stale-relay' });
    const second = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    assert.equal(second.feasible, true);
    assert.notEqual(second.token, first.token);
    const ok = book.perform('rebook', {
      request: 'REBOOK-AFTER-REDLAY', role: 'GUIDE', id: 'RELAY-B', expected: 2,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: second.token,
    });
    assert.deepEqual(ok.value.slots.map(s => s.id), ['LAC-15-1', 'PAP-15-2', 'MUSE-15-4']);
  } finally { book.close(); }
});

test('替补场名额被其他普通预约占满时正式改约被拒，原预约与现场事实保留', () => {
  const book = openBook(':memory:', fixed);
  try {
    // B 独自走早期三站、11 人，为改约到 MUSE-15-4 做准备。
    const bigB = { ...visitB, party: 11 };
    book.perform('book', booking(book, 'RELAY-B', bigB));
    admit(book, 'RELAY-B', 1, 'LAC-15-1', 540, 11, 'B-LAC');
    closePap(book);
    lateDelay(book, 631, 0, 'DELAY-RACE');
    admit(book, 'RELAY-B', 2, 'PAP-15-2', 640, 11, 'B-PAP');

    // 两个普通预约把 MUSE-15-4 的 22 位占掉 12 位（10 + 2）。
    const cVisit = {
      day, gate: 'EAST', group: 'PAVILION', pace: 'regular', party: 10, ready: 600, finish: 900,
      venues: ['SHOE', 'MUSE'],
    };
    const cPlan = inspect(book.get(), cVisit, ['SHOE-15-2', 'MUSE-15-4']);
    book.perform('book', {
      request: 'NEW-CAP-C', id: 'CAP-C', role: 'GUIDE', visit: cVisit,
      slots: ['SHOE-15-2', 'MUSE-15-4'], fingerprint: cPlan.fingerprint, note: '普通预约',
    });
    const dVisit = {
      day, gate: 'WEST', group: 'RIVER', pace: 'regular', party: 2, ready: 600, finish: 900,
      venues: ['LAC', 'MUSE'],
    };
    const dPlan = inspect(book.get(), dVisit, ['LAC-15-2', 'MUSE-15-4']);
    book.perform('book', {
      request: 'NEW-CAP-D', id: 'CAP-D', role: 'GUIDE', visit: dVisit,
      slots: ['LAC-15-2', 'MUSE-15-4'], fingerprint: dPlan.fingerprint, note: '普通预约',
    });

    const check = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    assert.equal(check.issues.some(i => i.reason === 'capacity'), true);
    assert.throws(() => book.perform('rebook', {
      request: 'REBOOK-CAP-FAIL', role: 'GUIDE', id: 'RELAY-B', expected: 3,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: check.token,
    }), { code: 'invalid-relay' });

    const state = book.get();
    assert.deepEqual(state.orders['RELAY-B'].slots.map(s => s.id), sharedSlots);
    assert.deepEqual(Object.keys(state.orders['RELAY-B'].attendance).sort(), ['LAC-15-1', 'PAP-15-2']);
    assert.equal(availability(state, day).find(r => r.id === 'MUSE-15-3').booked, 11);
    assert.equal(availability(state, day).find(r => r.id === 'MUSE-15-4').booked, 12);
  } finally { book.close(); }
});

test('改约请求凭办理号幂等，角色错误被拒绝', () => {
  const book = openBook(':memory:', fixed);
  try {
    seedTwoGroups(book);
    lateDelay(book);
    const check = relayCheck(book.get(), { id: 'RELAY-B', from: 'PAP-15-2', slots: ['MUSE-15-4'] });
    const payload = {
      request: 'REBOOK-IDEM', role: 'GUIDE', id: 'RELAY-B', expected: 2,
      from: 'PAP-15-2', slots: ['MUSE-15-4'], token: check.token, note: '确认',
    };
    const first = book.perform('rebook', payload);
    assert.equal(first.repeated, false);
    const again = book.perform('rebook', payload);
    assert.deepEqual(again, { ...first, repeated: true });
    assert.throws(() => book.perform('delay', {
      request: 'DELAY-ROLE', role: 'GUIDE', slot: 'PAP-15-2', expected: 1, actualStart: 632,
    }), { code: 'role' });
    assert.throws(() => book.perform('extra', {
      request: 'EXTRA-ROLE', role: 'GUIDE', id: 'RELAY-A', expected: 2, slot: 'MUSE-15-3', start: 715,
    }), { code: 'role' });
  } finally { book.close(); }
});
