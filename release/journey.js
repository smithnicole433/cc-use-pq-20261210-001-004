import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { measure } from './measure.js';

export async function tab(page,key) {
  await page.locator('#paths [data-tab="'+key+'"]').click();
  const pane = page.locator('#work[data-tab="'+key+'"]');
  await pane.waitFor();
  return pane;
}

export async function reserve(page,id,people=8) {
  const pane = await tab(page,'plan');
  await pane.getByLabel('人数',{exact:true}).fill(String(people));
  await pane.getByRole('button',{name:'核对行程'}).click();
  const option = pane.locator('details').first();
  await option.getByLabel('预约编号').fill(id);
  await option.getByLabel('预约说明').fill('研学组确认本次行程');
  await option.getByRole('button',{name:'预约此程'}).click();
  const desk = page.locator('#work[data-tab="desk"]');
  await desk.locator('[data-stage="reserved"]').waitFor();
  const chosen = await desk.getByRole('region',{name:'预约与到访'}).locator('tbody tr').allTextContents();
  assert.equal(chosen.length,2);
  return chosen;
}

async function openOrder(page, key, id) {
  const section = await tab(page,key);
  await section.locator('[data-order="'+id+'"]').click();
  await section.getByRole('region',{name:'预约与到访'}).waitFor();
  return section;
}

async function changeVenue(page, slot, reopen=false) {
  const host = page.locator('#work[data-tab="host"]');
  await host.getByLabel('处理场次').selectOption(slot);
  await host.locator('select[name=access]').selectOption(reopen?'open':'close');
  await host.getByLabel('现场情况').fill(reopen?'上午器材已经恢复':'工坊器材暂停使用');
  await host.getByRole('button',{name:'登记场务状态'}).click();
  const text = reopen ? '已恢复开放' : '停场已登记';
  await page.getByRole('status').filter({hasText:text}).waitFor();
  await host.waitFor();
}

export async function complete(page) {
  const slots = await reserve(page,'SCHOOL-A');
  const initial = await openOrder(page,'host','SCHOOL-A');
  await initial.getByRole('button',{name:'登记到访'}).click();
  await initial.locator('[data-stage="visiting"]').waitFor();
  const second = await initial.getByRole('region',{name:'预约与到访'}).locator('tbody tr').last().locator('td').nth(1).innerText();
  await changeVenue(page,second);
  await initial.locator('[data-stage="blocked"]').waitFor();
  const reason = await initial.getByRole('region',{name:'预约与到访'}).innerText();
  assert.match(reason,/工坊器材暂停使用/);
  assert.match(reason,/8 人/);
  assert.equal(await initial.getByRole('button',{name:'登记到访'}).count(),0);
  await changeVenue(page,second,true);
  await initial.getByRole('button',{name:'登记到访'}).click();
  await initial.locator('[data-stage="done"]').waitFor();

  const audit = await tab(page,'audit');
  await audit.getByRole('button',{name:'SCHOOL-A'}).click();
  const records = audit.getByRole('region',{name:'预约追查'});
  await records.waitFor();
  const completed = await records.locator('tbody tr').count();
  assert.equal(completed,3);
  await audit.getByRole('button',{name:'统计日期范围'}).click();
  const rangeSummary = audit.getByRole('region',{name:'日期交接'});
  await rangeSummary.waitFor();
  const range = await rangeSummary.locator('tbody tr').count();
  assert.equal(range,3);
  return {slots,second,reason,completed,range};
}

export async function connection(page) {
  const pane = await tab(page,'street');
  await pane.getByLabel('出发场次').selectOption('LAC-15-1');
  await pane.getByLabel('下一场次').selectOption('PAP-15-1');
  await pane.getByRole('button',{name:'核对指定场次'}).click();
  const failed = await pane.locator('[data-issues="1"]').innerText();
  assert.match(failed,/步行接驳不足/);
  await pane.getByLabel('下一场次').selectOption('PAP-15-2');
  await pane.getByRole('button',{name:'核对指定场次'}).click();
  const good = await pane.locator('[data-issues="0"]').innerText();
  await pane.getByLabel('速度').selectOption('slow');
  await pane.getByRole('button',{name:'核对指定场次'}).click();
  const slower = await pane.getByRole('region',{name:'接驳明细'}).innerText();
  assert.match(slower,/15 分钟/);
  return {failed,good,slower};
}

export async function acceptance() {
  const split = await measure({journey:complete});
  const full = await measure({mode:'full',journey:complete});
  const mobile = await measure({mobile:true,journey:connection});
  assert.deepEqual(split.result,full.result);
  assert.ok(split.initial.scripts.body < full.initial.scripts.body);
  assert.ok(split.ending.scripts.count>split.initial.scripts.count);
  assert.equal(full.ending.scripts.count,1);
  assert.equal(mobile.ending.scripts.count,2);
  return {split,full,mobile};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode,mobile,trip,target] = process.argv.slice(2);
  const output = mode
    ? await measure({mode,mobile:mobile==='mobile',journey:trip==='connection'?connection:complete})
    : await acceptance();
  const written = JSON.stringify(output,null,2)+'\n';
  if (target) await writeFile(target,written,{flag:'wx'});
  else process.stdout.write(written);
}
