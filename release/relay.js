import assert from 'node:assert/strict';
import { writeFile,mkdir } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { measure } from './measure.js';
import { tab } from './journey.js';
import { inspect } from '../journey/compose.js';

const root = fileURLToPath(new URL('..',import.meta.url));
const REPORT_DIR = join(root,'reports');
const DAY = '2026-12-15';
const ROUTE = ['LAC-15-1','PAP-15-2','MUSE-15-3'];

const GROUP_A = {
  id:'RELAY-A', people:8, lacMinute:540,
  visit:{ day:DAY, gate:'WEST', group:'RIVER', pace:'regular', party:8, ready:510, finish:720,
    venues:['LAC','PAP','MUSE'] },
};
const GROUP_B = {
  id:'RELAY-B', people:4, lacMinute:540,
  visit:{ day:DAY, gate:'WEST', group:'POPLAR', pace:'slow', party:4, ready:510, finish:810,
    venues:['LAC','PAP','MUSE'] },
};

// 同一课表、同一批两团：都已在竹影漆艺坊登记（各一次），随后到纸窗剪艺坊；
// 剪艺坊场次先登记临时检查器具（停场），晚开课/按时恢复由浏览器流程分别办理。
export function seedRelay(book) {
  for (const group of [GROUP_A,GROUP_B]) {
    const plan = inspect(book.get(), group.visit, ROUTE);
    book.perform('book',{
      request:'RELAY-BOOK-' + group.id, id:group.id, role:'GUIDE',
      visit:group.visit, slots:ROUTE, fingerprint:plan.fingerprint,
      note:'两团在竹影漆艺坊登记完，一起走到纸窗剪艺坊',
    });
    book.perform('admit',{
      request:'RELAY-LAC-' + group.id, id:group.id, role:'HOST', expected:1,
      slot:'LAC-15-1', minute:group.lacMinute, people:group.people,
    });
  }
  book.perform('venue',{
    request:'RELAY-CLOSE-PAP', role:'HOST', slot:'PAP-15-2', expected:0, closed:true,
    note:'纸窗剪艺坊临时检查器具，开课时间待定',
  });
}

async function apiResourceItems(page) {
  return page.evaluate(() => performance.getEntriesByType('resource')
    .filter(resource => new URL(resource.name).pathname.startsWith('/api/'))
    .map(resource => ({
      path:new URL(resource.name).pathname, query:new URL(resource.name).search,
      body:resource.encodedBodySize, transfer:resource.transferSize,
      start:resource.startTime, end:resource.responseEnd,
    })));
}

// 以“点击场务页签”为界，统计进入场务直到两团查清范围这一段的真实业务响应体。
async function collectPhase(page, phaseStart) {
  const items = (await apiResourceItems(page)).filter(item => item.start >= phaseStart - 1);
  return {
    count:items.length,
    body:items.reduce((sum,item) => sum + item.body,0),
    items:items.map(({path,query,body}) => ({path,query,body})),
  };
}

async function museSeats(origin) {
  const data = await (await fetch(origin + '/api/calendar?day=' + DAY + '&site=MUSE')).json();
  const pick = id => {
    const row = data.rows.find(item => item.id === id);
    return { id, booked:row.booked, free:row.free, closure:row.closure?.closed ?? false };
  };
  return { m3:pick('MUSE-15-3'), m4:pick('MUSE-15-4') };
}

async function ordinarySearchSeesReleased(origin) {
  const body = {
    day:DAY, gate:'WEST', group:'RIVER', pace:'regular', party:2,
    ready:600, finish:900, venues:['MUSE','SHOE'],
  };
  const response = await fetch(origin + '/api/search',{
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
  });
  const data = await response.json();
  return {
    status:response.status, count:data.count,
    seesMuse3:data.paths.some(path => path.ids[0] === 'MUSE-15-3'),
    firstIds:data.paths[0]?.ids ?? null,
  };
}

async function auditOrder(origin,id) {
  return (await fetch(origin + '/api/audit?id=' + id)).json();
}

async function openHostOrder(page,id) {
  const host = page.locator('#work[data-tab="host"]');
  await host.locator('tbody [data-order="' + id + '"]').first().click();
  await host.getByRole('region',{name:'预约与到访'}).waitFor();
  return host;
}

async function admitNextStop(page) {
  const host = page.locator('#work[data-tab="host"]');
  await host.getByRole('button',{name:'登记到访'}).click();
}

async function readUiMuseRow(page,id) {
  return page.evaluate(wanted => {
    const rows = [...document.querySelectorAll('#calendar table tbody tr')];
    const row = rows.find(tr => tr.textContent.includes(wanted));
    return row ? [...row.querySelectorAll('td')].map(td => td.textContent.trim()) : null;
  },id);
}

// 晚开课情形：新延时复场入口 → 两团范围分化 → 加时/改约两条承诺 → 换场后登记与余位恢复。
export async function lateJourney(page,{origin}) {
  const phaseStart = await page.evaluate(() => {
    window.__phaseStart = performance.now();
    return window.__phaseStart;
  });
  await page.locator('#paths [data-tab="host"]').click();
  const host = page.locator('#work[data-tab="host"]');
  await host.waitFor();
  await host.locator('[data-relay-board]').waitFor();

  await host.getByLabel('延时复场场次').selectOption('PAP-15-2');
  await host.getByLabel('实际开课时间').fill('10:31');
  await host.getByRole('button',{name:'确认实际开课时间'}).click();
  await page.getByRole('status').filter({hasText:'延时复场已确认'}).waitFor();

  const aCard = host.locator('article.relay-card[data-order="RELAY-A"]');
  const bCard = host.locator('article.relay-card[data-order="RELAY-B"]');
  await aCard.waitFor();
  await bCard.waitFor();
  await bCard.locator('[data-backup="MUSE-15-4"]').waitFor();

  const aVerdict = {
    verdict:await aCard.getAttribute('data-verdict'),
    arrive:Number(await aCard.getAttribute('data-arrive')),
    slack:Number(await aCard.getAttribute('data-slack')),
    text:(await aCard.innerText()).replace(/\s+/g,' '),
  };
  const bVerdict = {
    verdict:await bCard.getAttribute('data-verdict'),
    arrive:Number(await bCard.getAttribute('data-arrive')),
    slack:Number(await bCard.getAttribute('data-slack')),
    text:(await bCard.innerText()).replace(/\s+/g,' '),
  };
  assert.equal(aVerdict.verdict,'original');
  assert.equal(aVerdict.arrive,679);
  assert.equal(aVerdict.slack,1);
  assert.match(aVerdict.text,/可按原约继续/);
  assert.match(aVerdict.text,/MUSE-15-3/);
  assert.equal(bVerdict.verdict,'adjust');
  assert.equal(bVerdict.arrive,683);
  assert.equal(bVerdict.slack,-3);
  assert.match(bVerdict.text,/赶不上/);
  assert.match(bVerdict.text,/MUSE-15-4/);
  assert.match(bVerdict.text,/核对候选 · 未占座/);

  const phase = await collectPhase(page,phaseStart);
  const shiftAtPhase = await page.evaluate(() => window.shiftValue);
  const seatsBefore = await museSeats(origin);
  assert.deepEqual(seatsBefore.m3,{id:'MUSE-15-3',booked:12,free:10,closure:false});
  assert.equal(seatsBefore.m4.booked,0);
  assert.equal(seatsBefore.m4.free,22);

  // 场务为慢行团确认展馆额外接待（沿用原回执的那条承诺）。
  await bCard.getByLabel('额外接待开始').fill('11:55');
  await bCard.getByRole('button',{name:'确认展馆额外接待'}).click();
  await bCard.locator('[data-grant="active"]').waitFor();
  const grantText = (await bCard.locator('[data-grant="active"]').innerText()).replace(/\s+/g,' ');
  assert.match(grantText,/11:55–12:25/);
  assert.match(grantText,/原回执 MUSE-15-3/);

  // 普通步速团按原约办理：剪纸一次、展馆原场一次，全程完成。
  await openHostOrder(page,'RELAY-A');
  await admitNextStop(page);
  await host.locator('[data-stage="visiting"]').waitFor();
  await admitNextStop(page);
  await host.locator('[data-stage="done"]').waitFor();

  // 慢行团先完成剪纸（只记一次），暂不登记原展馆场。
  await openHostOrder(page,'RELAY-B');
  await admitNextStop(page);
  await host.locator('[data-stage="visiting"]').waitFor();

  // 领队在团组预约中核对替补并正式确认改约。
  const desk = await tab(page,'desk');
  await desk.locator('tbody [data-order="RELAY-B"]').click();
  await desk.locator('[data-adjust-panel="RELAY-B"]').waitFor();
  await desk.getByLabel('替补下游场次').selectOption('MUSE-15-4');
  await desk.getByRole('button',{name:'核对替补衔接'}).click();
  await desk.locator('[data-check-result][data-check="ok"]').waitFor();
  const checkRoute = await desk.getByRole('region',{name:'替补衔接明细'}).innerText();
  assert.match(checkRoute,/MUSE-15-4/);
  assert.match(checkRoute,/12:45/);
  await desk.getByRole('button',{name:'确认正式改约'}).click();
  await desk.locator('[data-commitment="rebooked"]').waitFor();
  const commitmentText = (await desk.locator('[data-commitment="rebooked"]').innerText()).replace(/\s+/g,' ');
  assert.match(commitmentText,/正式改约至 MUSE-15-4/);
  assert.match(commitmentText,/原场次 MUSE-15-3 的接待资格已随改约失效/);
  assert.match(commitmentText,/席位已重新可约/);

  // 原场余位在正式改约的同一刻真正恢复；普通预约流程也查得到。
  const seatsAfter = await museSeats(origin);
  assert.deepEqual(seatsAfter.m3,{id:'MUSE-15-3',booked:8,free:14,closure:false});
  assert.deepEqual(seatsAfter.m4,{id:'MUSE-15-4',booked:4,free:18,closure:false});
  const normalSearch = await ordinarySearchSeesReleased(origin);
  assert.equal(normalSearch.status,200);
  assert.equal(normalSearch.seesMuse3,true);

  // 正常日程筛选的浏览器请求里也能看到原场恢复后的可约数。
  await page.locator('#selection select[name=site]').selectOption('MUSE');
  await page.locator('#selection button[type=submit]').click();
  await page.locator('#calendar [data-open]').waitFor();
  const uiMuse3Row = await readUiMuseRow(page,'MUSE-15-3');
  assert.deepEqual(uiMuse3Row,['MUSE-15-3','11:20–11:50','8','14','开放']);

  // 换场后回到场务：能查到 RELAY-B 现在可在 MUSE-15-4 登记，并完成登记。
  const hostAgain = await tab(page,'host');
  await hostAgain.locator('tbody [data-order="RELAY-B"]').click();
  await hostAgain.getByRole('region',{name:'预约与到访'}).waitFor();
  const bStops = (await hostAgain.getByRole('region',{name:'预约与到访'}).innerText()).replace(/\s+/g,' ');
  assert.match(bStops,/MUSE-15-4/);
  assert.match(bStops,/12:45–13:15/);
  assert.ok(!bStops.includes('MUSE-15-3'),'改约后的行程不应再列出原 MUSE-15-3 场次');
  await hostAgain.getByRole('button',{name:'登记到访'}).click();
  await hostAgain.locator('[data-stage="done"]').waitFor();

  const auditB = await auditOrder(origin,'RELAY-B');
  assert.deepEqual(auditB.records.map(record => record.type),
    ['booked','admitted','extra','admitted','rebooked','admitted']);
  assert.deepEqual(auditB.records.filter(r => r.type === 'admitted').map(r => r.slot),
    ['LAC-15-1','PAP-15-2','MUSE-15-4']);
  const auditA = await auditOrder(origin,'RELAY-A');
  assert.deepEqual(auditA.records.map(record => record.type),
    ['booked','admitted','admitted','admitted']);
  assert.deepEqual(auditA.records.filter(r => r.type === 'admitted').map(r => r.slot),
    ['LAC-15-1','PAP-15-2','MUSE-15-3']);

  return {
    scenario:'late', phase, shiftAtPhase,
    verdicts:{A:aVerdict,B:bVerdict}, grantText, commitmentText, checkRoute:checkRoute.replace(/\t/g,' | '),
    seatsBefore, seatsAfter, normalSearch, uiMuse3Row,
    auditB:{types:auditB.records.map(r=>r.type), admittedSlots:auditB.records.filter(r=>r.type==='admitted').map(r=>r.slot)},
    auditA:{types:auditA.records.map(r=>r.type), admittedSlots:auditA.records.filter(r=>r.type==='admitted').map(r=>r.slot)},
  };
}

// 按时恢复情形：沿用原有“恢复开放”入口，同一课表下两团都按原下一站继续。
export async function ontimeJourney(page,{origin}) {
  const phaseStart = await page.evaluate(() => {
    window.__phaseStart = performance.now();
    return window.__phaseStart;
  });
  await page.locator('#paths [data-tab="host"]').click();
  const host = page.locator('#work[data-tab="host"]');
  await host.waitFor();
  await host.locator('[data-relay-board]').waitFor();

  await host.getByLabel('处理场次').selectOption('PAP-15-2');
  await host.locator('select[name=access]').selectOption('open');
  await host.getByLabel('现场情况').fill('器材检查完毕，按时恢复开课');
  await host.getByRole('button',{name:'登记场务状态'}).click();
  await page.getByRole('status').filter({hasText:'已恢复开放'}).waitFor();
  await host.locator('[data-resume-committed]').waitFor();

  const aCard = host.locator('article.relay-card[data-order="RELAY-A"]');
  const bCard = host.locator('article.relay-card[data-order="RELAY-B"]');
  await aCard.waitFor();
  await bCard.waitFor();
  const aVerdict = {
    verdict:await aCard.getAttribute('data-verdict'),
    arrive:Number(await aCard.getAttribute('data-arrive')),
    slack:Number(await aCard.getAttribute('data-slack')),
    text:(await aCard.innerText()).replace(/\s+/g,' '),
  };
  const bVerdict = {
    verdict:await bCard.getAttribute('data-verdict'),
    arrive:Number(await bCard.getAttribute('data-arrive')),
    slack:Number(await bCard.getAttribute('data-slack')),
    text:(await bCard.innerText()).replace(/\s+/g,' '),
  };
  assert.equal(aVerdict.verdict,'original');
  assert.equal(aVerdict.arrive,673);
  assert.equal(aVerdict.slack,7);
  assert.match(aVerdict.text,/可按原约继续/);
  assert.equal(bVerdict.verdict,'original');
  assert.equal(bVerdict.arrive,677);
  assert.equal(bVerdict.slack,3);
  assert.match(bVerdict.text,/可按原约继续/);

  const phase = await collectPhase(page,phaseStart);
  const shiftAtPhase = await page.evaluate(() => window.shiftValue);

  // 两团都按原约把剪纸和展馆各登记一次，全程完成。
  for (const id of ['RELAY-A','RELAY-B']) {
    await openHostOrder(page,id);
    await admitNextStop(page);
    await host.locator('[data-stage="visiting"]').waitFor();
    await admitNextStop(page);
    await host.locator('[data-stage="done"]').waitFor();
  }
  const auditA = await auditOrder(origin,'RELAY-A');
  const auditB = await auditOrder(origin,'RELAY-B');
  assert.deepEqual(auditA.records.filter(r=>r.type==='admitted').map(r=>r.slot),
    ['LAC-15-1','PAP-15-2','MUSE-15-3']);
  assert.deepEqual(auditB.records.filter(r=>r.type==='admitted').map(r=>r.slot),
    ['LAC-15-1','PAP-15-2','MUSE-15-3']);

  return {
    scenario:'ontime', phase, shiftAtPhase, verdicts:{A:aVerdict,B:bVerdict},
    audit:{A:auditA.records.map(r=>r.type),B:auditB.records.map(r=>r.type)},
  };
}

async function runWithOrigin(scenario) {
  return measure({
    mode:'split', mobile:true,
    seed:book => seedRelay(book),
    journey:(page,context) => (scenario === 'ontime' ? ontimeJourney : lateJourney)(page,context),
  });
}

function kiB(bytes) { return (bytes / 1024).toFixed(2) + ' KiB'; }

function budgetOf(report) {
  const phaseBody = report.result.phase.body;
  // 更严格口径：首次进入时“日程可读”的 catalog+calendar 也计入，再加上场务阶段。
  const fromReadableBody = report.initial.service.body + phaseBody;
  return { limit: 16384, phaseBody, fromReadableBody };
}

function renderMarkdown(runs) {
  const lines = [];
  lines.push('# 延时复场接续 · 390×844 冷缓存降速实测');
  lines.push('');
  lines.push('- 浏览器：' + runs.late.browser + '；移动工况：390×844，额外往返 50ms，CPU 3 倍降速，缓存禁用。');
  lines.push('- 同一课表（2026-12-15）与同一批两团：RELAY-A 青溪学校 8 人普通步速；RELAY-B 白杨学校 4 人慢行。两团均已登记 LAC-15-1 漆艺，PAP-15-2 剪艺先停场检查。');
  lines.push('- 预算口径：从点击「场务办理」页签起，到两团卡片分别给出可办范围与下一站止，浏览器获取的 `/api/` 业务响应体合计 ≤ 16 KiB。');
  lines.push('');
  lines.push('| 情形 | 阶段请求数 | 场务阶段响应体 | 16 KiB | 日程可读起合计 | 首次使用前接口字节 | 首次使用前位移 | 阶段位移 | 首次使用后累计接口字节 | 首次使用后位移 |');
  lines.push('| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [name,report] of Object.entries(runs)) {
    const phase = report.result.phase;
    const budget = budgetOf(report);
    lines.push('| ' + (name==='late'?'晚开课 10:31':'按时恢复') +
      ' | ' + phase.count + ' | ' + kiB(phase.body) + ' (' + phase.body + ' B) | ' +
      (budget.phaseBody <= budget.limit ? '通过' : '超限') +
      ' | ' + kiB(budget.fromReadableBody) + ' (' + budget.fromReadableBody + ' B) | ' +
      kiB(report.initial.service.body) + ' | ' + Number(report.initial.shift).toFixed(4) +
      ' | ' + Number(report.result.shiftAtPhase).toFixed(4) +
      ' | ' + kiB(report.ending.service.body) +
      ' | ' + Number(report.ending.shift).toFixed(4) + ' |');
  }
  lines.push('');
  for (const [name,report] of Object.entries(runs)) {
    const result = report.result;
    lines.push('## ' + (name==='late'?'晚开课（实际 10:31–11:11）':'按时恢复（10:25–11:05）'));
    lines.push('');
    lines.push('### 两团核对结论');
    lines.push('');
    lines.push('| 团 | 判定 | 到达 MUSE-15-3 | 余量 | 下一站 |');
    lines.push('| --- | --- | ---: | ---: | --- |');
    for (const key of ['A','B']) {
      const v = result.verdicts[key];
      lines.push('| RELAY-' + key + ' | ' + v.verdict + ' | ' +
        String(Math.floor(v.arrive/60)).padStart(2,'0') + ':' + String(v.arrive%60).padStart(2,'0') +
        ' | ' + v.slack + ' 分钟 | MUSE-15-3（11:20 开场） |');
    }
    lines.push('');
    lines.push('### 阶段真实业务请求（点击场务 → 查清范围）');
    lines.push('');
    lines.push('| 请求 | 响应体 |');
    lines.push('| --- | ---: |');
    for (const item of result.phase.items) {
      lines.push('| `' + item.path + item.query + '` | ' + item.body + ' B |');
    }
    lines.push('');
    if (name === 'late') {
      lines.push('### 换场与余位恢复');
      lines.push('');
      lines.push('- 加时承诺：' + result.grantText);
      lines.push('- 改约承诺：' + result.commitmentText.replace(/^本次实际确认的承诺：/,''));
      lines.push('- 改约前 MUSE-15-3：已约 ' + result.seatsBefore.m3.booked + ' / 可约 ' + result.seatsBefore.m3.free +
        '；MUSE-15-4：已约 ' + result.seatsBefore.m4.booked + ' / 可约 ' + result.seatsBefore.m4.free + '。');
      lines.push('- 正式改约后 MUSE-15-3：已约 ' + result.seatsAfter.m3.booked + ' / 可约 ' + result.seatsAfter.m3.free +
        '（RELAY-B 的 4 位原席位同事务释放）；MUSE-15-4：已约 ' + result.seatsAfter.m4.booked + ' / 可约 ' + result.seatsAfter.m4.free + '。');
      lines.push('- 普通 `/api/search`（MUSE+SHOE，2 人）状态 ' + result.normalSearch.status +
        '，首条路径含 MUSE-15-3：' + result.normalSearch.seesMuse3 + '，首路径 ' + JSON.stringify(result.normalSearch.firstIds) + '。');
      lines.push('- 浏览器日程筛选 MUSE 的表格行：`' + JSON.stringify(result.uiMuse3Row) + '`。');
      lines.push('- RELAY-B 台账动作：' + result.auditB.types.join(' → ') + '；到访站点：' + result.auditB.admittedSlots.join('、') + '（漆艺、剪纸各一次，改约后展馆登记 MUSE-15-4）。');
      lines.push('- RELAY-A 台账动作：' + result.auditA.types.join(' → ') + '；到访站点：' + result.auditA.admittedSlots.join('、') + '。');
      lines.push('');
    } else {
      lines.push('- RELAY-A 台账动作：' + result.audit.A.join(' → ') + '；RELAY-B：' + result.audit.B.join(' → ') +
        '；两团 LAC/PAP/MUSE-15-3 各登记一次。');
      lines.push('');
    }
  }
  lines.push('完整浏览器观测（含首次使用前 `initial` 与首次使用后 `ending` 的全部资源请求、传输字节、脚本覆盖与性能指标）见 `reports/relay-late.json` 与 `reports/relay-ontime.json`。');
  lines.push('');
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const which = argv[0] === 'ontime' ? ['ontime'] : argv[0] === 'late' ? ['late'] : ['late','ontime'];
  await mkdir(REPORT_DIR,{recursive:true});
  const runs = {};
  for (const scenario of which) {
    console.log('运行 ' + scenario + ' 移动降速实测…');
    const report = await runWithOrigin(scenario);
    runs[scenario] = report;
    const phase = report.result.phase;
    const budget = budgetOf(report);
    report.budget = budget;
    assert.ok(budget.phaseBody <= budget.limit,
      scenario + ' 场务阶段业务响应体 ' + budget.phaseBody + ' B 超过 16 KiB 预算');
    assert.ok(budget.fromReadableBody <= budget.limit,
      scenario + ' 从日程可读起合计业务响应体 ' + budget.fromReadableBody + ' B 超过 16 KiB 预算');
    await writeFile(join(REPORT_DIR,'relay-' + scenario + '.json'),JSON.stringify(report,null,2) + '\n');
    console.log(scenario + ' 阶段：' + phase.count + ' 请求 / ' + budget.phaseBody +
      ' B；日程可读起合计 ' + budget.fromReadableBody + ' B（预算 16384 B）；阶段位移 ' +
      Number(report.result.shiftAtPhase).toFixed(4) + '；全程 API ' + report.ending.service.body + ' B');
  }
  if (which.length === 2) {
    await writeFile(join(REPORT_DIR,'relay-report.md'),renderMarkdown(runs));
    console.log('报告已写入 reports/relay-report.md 与 reports/relay-{late,ontime}.json');
  }
  return runs;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
