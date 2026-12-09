import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBook } from '../gate/book.js';
import { lookup } from '../gate/orders.js';
import { availability } from '../journey/places.js';
import { search,inspect } from '../journey/compose.js';
import { impact } from '../gate/impact.js';
import { daySummary,occupancyMatrix,orderAudit,siteSummary } from '../atlas/report.js';

const day='2026-12-15';
const fixed=()=>new Date('2026-12-10T02:30:00Z');
const visit = {
  day,gate:'WEST',group:'RIVER',pace:'regular',party:8,ready:510,finish:960,venues:['LAC','PAP'],
};
const selected=['LAC-15-1','PAP-15-2'];
const doc = (book,id,change={}) => {
  const additional = {...visit,...change};
  const candidate = inspect(book.get(),additional,selected);
  return {
    request:'NEW-'+id,id,role:'GUIDE',visit:additional,slots:selected,
    fingerprint:candidate.fingerprint,note:'研学负责人确认',
  };
};
function venue(book,slot,closed,expected, request='V-'+slot+'-'+expected) {
  return book.perform('venue',{request,slot,closed,expected,role:'HOST',note:closed?'现场临停':'恢复开放'});
}
function admit(book,id,expected,slot,minute,people,extra) {
  return book.perform('admit',{
    request:'HOST-'+id+'-'+expected,id,role:'HOST',expected,slot,minute,people,...extra,
  });
}
async function location(t) {
  const dir=await mkdtemp(join(tmpdir(),'visit-book-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'book.sqlite3');
}

test('竞争同一联程的两个连接不会超量，过时预览不能部分写入',async t=>{
  const file=await location(t);
  const one=openBook(file,fixed);
  const two=openBook(file,fixed);
  try {
    const a=doc(one,'GROUP-A');
    const b=doc(two,'GROUP-B');
    const accepted=one.perform('book',a);
    assert.equal(accepted.sequence,1);
    assert.equal(accepted.value.version,1);
    assert.equal(accepted.value.slots.length,2);
    assert.throws(()=>two.perform('book',b),{code:'stale-plan'});
    assert.deepEqual(Object.keys(two.get().orders),['GROUP-A']);
    const rows=availability(two.get(),day);
    assert.equal(rows.find(item=>item.id===selected[0]).free,4);
    assert.equal(rows.find(item=>item.id===selected[1]).free,8);
    const result=search(two.get(),visit);
    assert.ok(result.count>0);
    assert.ok(result.paths.every(path=>!path.ids.includes(selected[0])));
    const noRoom=doc(two,'GROUP-B');
    assert.throws(()=>two.perform('book',noRoom),{code:'invalid-plan'});
    const smaller=doc(two,'GROUP-B',{party:4});
    const bSaved=two.perform('book',smaller);
    assert.equal(bSaved.sequence,2);
    assert.equal(availability(one.get(),day).find(item=>item.id===selected[0]).free,0);
    assert.deepEqual(two.perform('book',a),{...accepted,repeated:true});
  } finally { one.close(); two.close(); }
});

test('停场只将尚未到访的团组列为待处理，恢复后按预约继续',()=>{
  const book=openBook(':memory:',fixed);
  try {
    const initial=book.perform('book',doc(book,'CLASS-ONE')).value;
    assert.deepEqual(initial.attendance,{});
    assert.throws(()=>admit(book,initial.id,1,selected[1],625,8),{code:'prior-stop'});
    assert.throws(()=>admit(book,initial.id,1,selected[0],529,8),{code:'window'});
    assert.throws(()=>admit(book,initial.id,1,selected[0],540,9),{code:'number'});
    const onsite=admit(book,initial.id,1,selected[0],530,7).value;
    assert.equal(onsite.version,2);
    assert.equal(onsite.attendance[selected[0]].people,7);
    assert.equal(lookup(book.get(),initial.id).stage,'visiting');
    const close=venue(book,selected[1],true,0);
    assert.equal(close.value.version,1);
    assert.equal(lookup(book.get(),initial.id).stage,'blocked');
    const first=impact(book.get(),selected[0]);
    assert.equal(first.attended[0].checked,7);
    assert.equal(first.atRisk,0);
    const affected=impact(book.get(),selected[1]);
    assert.equal(affected.atRisk,8);
    assert.equal(affected.laterStops,0);
    assert.equal(affected.awaiting[0].before,1);
    assert.throws(()=>admit(book,initial.id,2,selected[1],625,8),{code:'venue-closed'});
    assert.throws(()=>venue(book,selected[1],true,1),{code:'no-change'});
    assert.throws(()=>venue(book,selected[1],false,0,'STALE-REOPEN'),{code:'stale-access'});
    assert.equal(venue(book,selected[1],false,1).value.version,2);
    const done=admit(book,initial.id,2,selected[1],625,7).value;
    assert.deepEqual(Object.keys(done.attendance),selected);
    assert.equal(lookup(book.get(),initial.id).stage,'done');
    assert.equal(impact(book.get(),selected[1]).awaiting.length,0);
    assert.throws(()=>admit(book,initial.id,3,selected[1],625,8),{code:'attendance'});
  } finally { book.close(); }
});

test('角色、取消与台账按正式办理决定，已到访无法取消',()=>{
  const book=openBook(':memory:',fixed);
  try {
    const prepared=doc(book,'CANCEL-A');
    assert.throws(()=>book.perform('book',{...prepared,role:'HOST'}),{code:'role'});
    const signed=book.perform('book',prepared);
    assert.equal(signed.value.events[0].role,'GUIDE');
    assert.throws(()=>book.perform('venue',{
      request:'UNCHANGED',slot:selected[0],closed:true,expected:0,role:'GUIDE',note:'操作',
    }),{code:'role'});
    assert.throws(()=>book.perform('cancel',{
      request:'CANCEL-ONCE',id:'CANCEL-A',expected:2,role:'GUIDE',note:'误用新版',
    }),{code:'stale-order'});
    const cancelled=book.perform('cancel',{
      request:'CANCEL-ONCE',id:'CANCEL-A',expected:1,role:'GUIDE',note:'退回余位',
    });
    assert.equal(cancelled.value.status,'cancelled');
    assert.equal(availability(book.get(),day).find(r=>r.id===selected[0]).free,12);
    assert.equal(impact(book.get(),selected[0]).people,0);
    const booking=book.perform('book',doc(book,'STARTED-A')).value;
    admit(book,booking.id,1,selected[0],540,8);
    assert.throws(()=>book.perform('cancel',{
      request:'STARTED-CANCEL',id:booking.id,expected:2,role:'GUIDE',note:'取消',
    }),{code:'started'});
    const report=daySummary(book.get(),day);
    assert.deepEqual(report.groups,{cancelled:1,visiting:1});
    const audit=orderAudit(book.get(),booking.id);
    assert.equal(audit.records[1].people,8);
    assert.equal(audit.stops[0].attendance.people,8);
    const matrix=occupancyMatrix(book.get(),day);
    const sample=matrix.rows.find(row=>row.id===selected[0]);
    assert.equal(sample.groups,1);
    assert.equal(sample.people,8);
    assert.equal(sample.available,4);
    assert.equal(siteSummary(book.get(),'LAC').days[1].booked,0);
  } finally { book.close(); }
});

test('重启恢复原回执，发现场次损坏不会改原记录',async t=>{
  const file=await location(t);
  const starting=openBook(file,fixed);
  let attempt,first;
  try {
    attempt=doc(starting,'REOPEN-A');
    first=starting.perform('book',attempt);
    assert.equal(first.value.events[0].at,fixed().toISOString());
    assert.throws(()=>starting.perform('book',{...attempt,note:'不同内容'}),{code:'request-clash'});
  } finally { starting.close(); }
  const restarted=openBook(file);
  try {
    const reorder=Object.fromEntries(Object.entries(attempt).reverse());
    assert.deepEqual(restarted.perform('book',reorder),{...first,repeated:true});
    const state=restarted.get();
    state.orders['REOPEN-A'].visit.party=11;
    assert.equal(restarted.get().orders['REOPEN-A'].visit.party,8);
  } finally { restarted.close(); }
  const raw=new DatabaseSync(file);
  let intact;
  try {
    intact=raw.prepare('SELECT payload FROM registry').get().payload;
    const broken=JSON.parse(intact);
    broken.orders['REOPEN-A'].slots[0].start++;
    raw.prepare('UPDATE registry SET payload=?').run(JSON.stringify(broken));
  } finally { raw.close(); }
  assert.throws(()=>openBook(file),{code:'order-shape'});
  const under=new DatabaseSync(file);
  try {
    assert.notEqual(under.prepare('SELECT payload FROM registry').get().payload,intact);
    under.prepare('UPDATE registry SET payload=?').run(intact);
  } finally { under.close(); }
  const restored=openBook(file);
  try { assert.equal(restored.get().orders['REOPEN-A'].id,'REOPEN-A'); }
  finally { restored.close(); }
});
