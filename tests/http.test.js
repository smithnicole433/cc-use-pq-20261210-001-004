import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../server.js';

const day='2026-12-15';
const visit={day,gate:'WEST',group:'RIVER',pace:'regular',party:8,ready:510,finish:900,venues:['LAC','PAP']};
const [start,next]=['LAC-15-1','PAP-15-2'];

async function startApp(t) {
  const root=await mkdtemp(join(tmpdir(),'lane-http-'));
  const dist=join(root,'dist');
  await mkdir(join(dist,'module'),{recursive:true});
  const app=await launch({dist,file:join(root,'visits.sqlite3')});
  t.after(async()=>{
    await app.close();
    await rm(root,{recursive:true,force:true});
  });
  async function read(route,param={}) {
    const address=app.origin+'/api/'+route+'?'+new URLSearchParams({day,...param});
    const response=await fetch(address);
    return {data:await response.json(),status:response.status,cache:response.headers.get('cache-control')};
  }
  async function send(route,body) {
    const response=await fetch(app.origin+'/api/'+route,{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
    });
    return {data:await response.json(),status:response.status};
  }
  return {read,send,origin:app.origin,dist};
}

function booking(result,id) {
  return {id,request:'REQ-'+id,role:'GUIDE',visit:result.input,slots:result.ids,
    fingerprint:result.fingerprint,note:'合成参访确认'};
}

test('搜索返回完整路线，接驳不足可解释并保留名额明细',async t=>{
  const {read,send}=await startApp(t);
  const data=await read('catalog');
  assert.equal(data.status,200);
  assert.deepEqual(data.data.days,['2026-12-15','2026-12-16','2026-12-17']);
  const options=await send('search',visit);
  assert.equal(options.status,200);
  assert.ok(options.data.count>=options.data.paths.length);
  assert.ok(options.data.paths.length<=8);
  const first=options.data.paths[0];
  assert.deepEqual(first.ids,[start,next]);
  assert.equal(first.route[1].walk,10);
  assert.equal(first.route[1].slack,30);
  assert.equal(first.issues.length,0);
  const bad=await send('inspect',{visit,slots:[start,'PAP-15-1']});
  assert.equal(bad.status,200);
  assert.equal(bad.data.issues.length,1);
  assert.equal(bad.data.issues[0].reason,'walk');
  assert.equal(bad.data.issues[0].minutes,35);
  assert.deepEqual(bad.data.outcomes.map(row=>row.type),[['ready'],['walk']]);
  assert.equal(bad.data.outcomes[1].available,16);
  const limited=await send('search',{...visit,finish:600});
  assert.equal(limited.data.count,0);
  assert.deepEqual(limited.data.shortfalls,[]);
  const tooMany=await send('search',{...visit,party:17});
  assert.equal(tooMany.data.count,0);
  assert.deepEqual(tooMany.data.shortfalls,['LAC','PAP']);
  const out=await send('inspect',{visit,slots:['LAC-16-1','PAP-16-2']});
  assert.equal(out.data.code,'session');
  const reversed=await send('inspect',{visit,slots:[next,start]});
  assert.equal(reversed.data.code,'order');
});

test('合法业务通过真实 HTTP 同时更新场次索引和两站到访依据',async t=>{
  const {read,send}=await startApp(t);
  const options=await send('search',visit);
  const input=booking(options.data.paths[0],'BYTEAM');
  const registered=await send('book',input);
  assert.equal(registered.status,201);
  const same=await send('book',input);
  assert.deepEqual(same.data,{...registered.data,repeated:true});
  const booked=await read('calendar',{site:'LAC'});
  assert.equal(booked.data.rows.length,5);
  assert.equal(booked.data.totals.booked,8);
  assert.equal(booked.data.rows[0].free,4);
  const initial=await read('order',{id:'BYTEAM'});
  assert.equal(initial.data.stage,'reserved');
  const first=await send('admit',{
    id:'BYTEAM',request:'GATE-ONE',role:'HOST',expected:1,slot:start,minute:540,people:7,
  });
  assert.equal(first.status,201);
  assert.equal(first.data.value.events.length,2);
  const closed=await send('venue',{
    request:'SCENE-CHANGE',role:'HOST',slot:next,expected:0,closed:true,note:'现场临时维护',
  });
  assert.equal(closed.status,201);
  const report=await read('impact',{slot:next});
  assert.equal(report.data.atRisk,8);
  assert.equal(report.data.awaiting[0].before,1);
  const waiting=await read('orders');
  assert.equal(waiting.data.counters.blocked,1);
  assert.equal(waiting.data.orders[0].visited,1);
  assert.equal((await read('calendar',{site:'PAP'})).data.totals.open,4);
  const live=await read('order',{id:'BYTEAM'});
  assert.equal(live.data.blocked[0].reason,'现场临时维护');
  assert.equal(live.data.attendance[start].people,7);
  assert.equal((await read('audit',{id:'BYTEAM'})).data.records.length,2);

  const reopened=await send('venue',{
    request:'REOPEN-ROOM',role:'HOST',slot:next,expected:1,closed:false,note:'材料已送达',
  });
  assert.equal(reopened.data.value.version,2);
  const final=await send('admit',{
    id:'BYTEAM',request:'GATE-TWO',role:'HOST',expected:2,slot:next,minute:625,people:7,
  });
  assert.equal(final.status,201);
  const history=await read('audit',{id:'BYTEAM'});
  assert.equal(history.data.stage,'done');
  assert.deepEqual(history.data.records.map(row=>row.people),[null,7,7]);
  assert.equal((await read('impact',{slot:next})).data.attended[0].checked,7);
  const range=await read('range',{start:day,end:'2026-12-17'});
  assert.equal(range.data.totals.orders,1);
  assert.equal(range.data.totals.booked,16);
  assert.equal(range.data.days[0].groups.done,1);
  assert.deepEqual(range.data.days[1].groups,{});
  assert.equal((await read('site-log',{site:'LAC'})).data.days[0].booked,8);
});

test('并发确认只消耗一个候选，取消后竞争候选可以重新核对',async t=>{
  const {read,send}=await startApp(t);
  const selected=(await send('search',visit)).data.paths[0];
  const attempted=[booking(selected,'TEAM-A'),booking(selected,'TEAM-B')];
  const results=await Promise.all(attempted.map(data=>send('book',data)));
  assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
  const winner=results.findIndex(x=>x.status===201);
  assert.equal(results[1-winner].data.code,'stale-plan');
  const kept=await read('occupancy');
  assert.ok(kept.data.rows.filter(row=>[start,next].includes(row.id)).every(row=>row.people===8 && row.groups===1));
  const opt=await send('search',visit);
  assert.ok(opt.data.paths.every(row=>!row.ids.includes(start)));
  const dropped=await send('cancel',{
    id:attempted[winner].id,request:'CANCEL-RACE',role:'GUIDE',expected:1,note:'团组取消',
  });
  assert.equal(dropped.status,201);
  const noAdmission=await send('admit',{
    id:attempted[winner].id,request:'NOT-ADMIT',role:'HOST',expected:2,slot:start,minute:540,people:8,
  });
  assert.equal(noAdmission.data.code,'cancelled');
  const revised=(await send('search',visit)).data.paths[0];
  assert.deepEqual(revised.ids,[start,next]);
  assert.equal((await send('book',booking(revised,attempted[1-winner].id))).status,201);
  assert.equal((await read('orders')).data.counters.cancelled,1);
});

test('目录隔离日期、查询内容与静态缓存',async t=>{
  const {read,origin,dist}=await startApp(t);
  assert.equal((await read('calendar',{day:'2026-12-17'})).data.rows[0].day,'2026-12-17');
  assert.equal((await read('calendar',{day:'2026-12-01'})).data.code,'day');
  assert.equal((await read('calendar',{site:'toString'})).status,404);
  assert.equal((await read('calendar')).cache,'no-store');
  assert.equal((await read('no-route')).status,404);
  assert.equal((await read('search')).status,405);
  const wrong=await read('range',{start:'2026-12-17',end:'2026-12-15'});
  assert.equal(wrong.data.code,'range');
  assert.equal((await read('audit',{id:'UNKNOWN'})).data.code,'order');
  await writeFile(join(dist,'index.html'),'<main>研学联程</main>');
  await writeFile(join(dist,'module','stage-abc.js'),'export default 1\n');
  const html=await fetch(origin);
  assert.equal(html.status,200);
  assert.match(await html.text(),/研学联程/);
  assert.equal(html.headers.get('cache-control'),'no-cache');
  const script=await fetch(origin+'/module/stage-abc.js');
  assert.equal(script.status,200);
  assert.match(script.headers.get('cache-control'),/immutable/);
  const head=await fetch(origin+'/module/stage-abc.js',{method:'HEAD'});
  assert.equal(head.headers.get('content-length'),'17');
  assert.equal(await head.text(),'');
  assert.equal((await fetch(origin+'/module/missing.js')).status,404);
});

test('不合法媒体和输入失败不消费操作请求，随后可以实际签发',async t=>{
  const {read,send,origin}=await startApp(t);
  for(const [content,media,code,status] of [
    ['{}','text/plain','media',415],
    ['{','application/json','json',400],
    ['[]','application/json','object',422],
    [' '.repeat(33000),'application/json','size',413],
  ]) {
    const response=await fetch(origin+'/api/book',{
      method:'POST',headers:{'content-type':media},body:content,
    });
    assert.equal(response.status,status);
    assert.equal((await response.json()).code,code);
  }
  const path=(await send('search',visit)).data.paths[0];
  const good=booking(path,'RECOVERY-A');
  assert.equal((await send('book',{...good,role:'HOST'})).data.code,'role');
  assert.equal((await read('orders')).data.orders.length,0);
  const restored=await send('book',good);
  assert.equal(restored.status,201);
  assert.equal(restored.data.sequence,1);
});
