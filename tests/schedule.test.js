import test from 'node:test';
import assert from 'node:assert/strict';
import { days, gates, workshops, onDay, session, site, prettyTime } from '../atlas/schedule.js';
import { travel, legs } from '../atlas/walk.js';
import { search, inspect } from '../journey/compose.js';
import { openBook } from '../gate/book.js';
import { calendar } from '../atlas/views.js';
import { daySummary, occupancyMatrix, rangeSummary, siteSummary } from '../atlas/report.js';
import { validateState } from '../atlas/guard.js';

const request = { day:days[0],gate:'WEST',group:'RIVER',pace:'regular',party:8,ready:510,finish:960,venues:['LAC','PAP'] };

test('日程和工坊资料按公开日期与站点归属', () => {
  assert.equal(days.length,3);
  assert.equal(Object.keys(workshops).length,4);
  assert.equal(onDay(days[0]).length,21);
  assert.equal(onDay(days[1]).length,21);
  assert.equal(site('LAC').title,'竹影漆艺坊');
  assert.deepEqual(Object.keys(gates),['WEST','EAST']);
  assert.equal(prettyTime(540),'09:00');
  assert.equal(prettyTime(1440),'24:00');
  assert.throws(() => onDay('2026-01-01'),{code:'day'});
  assert.throws(() => session('BAD-1'),{code:'unknown'});
  assert.throws(() => site('BAD'),{code:'unknown'});
});

test('接驳耗时和路线顺序影响可行性', () => {
  assert.equal(travel('WEST','LAC','regular'),8);
  assert.equal(travel('WEST','LAC','slow'),12);
  assert.equal(travel('LAC','LAC','regular'),0);
  assert.throws(() => travel('BAD','LAC','regular'),{code:'walk'});
  const route=legs('WEST',510,[session('LAC-15-1'),session('PAP-15-1')],'regular');
  assert.equal(route.length,2);
  assert.equal(route[0].arrive,518);
  assert.equal(route[0].slack,22);
  assert.equal(route[1].from,'LAC');
  assert.equal(route[1].walk,10);
  assert.throws(() => legs('WEST',510,[session('LAC-15-1')],'fast'),{code:'pace'});
});

test('搜索只返回同时满足名额、停场、接驳和结束时间的完整路线', () => {
  const state={orders:{},closures:{}};
  const result=search(state,request);
  assert.ok(result.count>0);
  assert.ok(result.paths.every(path=>path.issues.length===0));
  assert.equal(result.paths[0].chosen.length,2);
  const inspectResult=inspect(state,request,result.paths[0].ids);
  assert.equal(inspectResult.issues.length,0);
  assert.equal(inspectResult.input.party,8);
  assert.throws(() => inspect(state,{...request,venues:['LAC']},result.paths[0].ids),{code:'list'});
  assert.throws(() => inspect(state,{...request,gate:'UNKNOWN'},result.paths[0].ids),{code:'unknown'});
  assert.throws(() => inspect(state,{...request,pace:'fast'},result.paths[0].ids),{code:'pace'});
  assert.throws(() => inspect(state,{...request,party:23},result.paths[0].ids),{code:'number'});
});

test('账册查询能识别日程、站点余额、跨日摘要及占用矩阵', () => {
  const book=openBook(':memory:');
  try {
    const before=book.get();
    const first=calendar(before,days[0]);
    assert.equal(first.rows.length,21);
    assert.equal(first.totals.booked,0);
    assert.equal(daySummary(before,days[0]).orders.length,0);
    assert.equal(rangeSummary(before,days[0],days[2]).totals.sessions,63);
    assert.equal(siteSummary(before,'LAC').days.length,3);
    assert.equal(occupancyMatrix(before,days[0]).rows.length,21);
    assert.doesNotThrow(()=>validateState(before));
  } finally { book.close(); }
});

test('步行速度影响可用集合，冻结场务版本能识别同一场次的恢复',()=>{
  const state={orders:{},closures:{}};
  const moderate={...request,ready:530,finish:690};
  const normal=search(state,moderate);
  const slower=search(state,{...moderate,pace:'slow'});
  assert.ok(normal.count>slower.count);
  assert.deepEqual(normal.paths[0].ids,['LAC-15-1','PAP-15-2']);
  const ids=normal.paths[0].ids;
  const signature=normal.paths[0].fingerprint;
  state.closures[ids[0]]={closed:true,version:1,note:'档期改变',at:'2026-12-10T00:00:00Z'};
  const missed=inspect(state,moderate,ids);
  assert.equal(missed.issues[0].slot,ids[0]);
  assert.equal(missed.issues[0].reason,'closed');
  assert.notEqual(signature,missed.fingerprint);
  state.closures[ids[0]]={...state.closures[ids[0]],closed:false,version:2};
  const recovered=inspect(state,moderate,ids);
  assert.deepEqual(recovered.issues,[]);
  assert.notEqual(signature,recovered.fingerprint);
  assert.notEqual(missed.fingerprint,recovered.fingerprint);
});

test('接驳冲突、场次候选总量和输入场次的范围同时验证',()=>{
  const state={orders:{},closures:{}};
  const demanded={...request,finish:580,party:12};
  const plan=inspect(state,demanded,['LAC-15-1','PAP-15-1']);
  assert.deepEqual(plan.route.map(row=>row.arrive),[518,595]);
  assert.deepEqual(plan.issues.map(item=>[item.slot,item.reason]),[
    ['LAC-15-1','deadline'],['PAP-15-1','walk'],['PAP-15-1','deadline'],
  ]);
  assert.throws(()=>search(state,{...demanded,venues:['LAC','PAP','LAC']}),{code:'duplicate'});
  assert.throws(()=>search(state,{...demanded,ready:1001}),{code:'number'});
  assert.throws(()=>search(state,{...demanded,ready:550,finish:550}),{code:'number'});
  assert.throws(()=>search(state,{...demanded,group:'NONE'}),{code:'unknown'});
  assert.throws(()=>inspect(state,demanded,['LAC-15-1']),{code:'list'});
  assert.throws(()=>inspect(state,demanded,['LAC-15-1','PAP-17-1']),{code:'session'});
});

test('三站方案推进后按结束时刻、等候量和稳定场次顺序排列',()=>{
  const state={orders:{},closures:{}};
  const result=search(state,{...request,venues:['LAC','PAP','SHOE']});
  assert.ok(result.count>0);
  for(const item of result.paths) {
    assert.equal(item.ids.length,3);
    assert.equal(item.end,item.chosen[2].end);
    assert.equal(item.idle,item.route.reduce((time,row)=>time+row.slack,0));
    assert.deepEqual(item.issues,[]);
  }
  assert.ok(result.paths.every((row,i,a)=>i===0 || a[i-1].end<=row.end));
});
