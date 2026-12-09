import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../release/bundle.js';

test('两套发布入口均指向真实内容，有指定业务区的独立包',async t=>{
  const root=await mkdtemp(join(tmpdir(),'lane-bundle-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const path=join(root,'built');
  const split=await build('split',path);
  const entry=split.scripts.find(item=>item.entry);
  assert.equal(split.scripts.filter(item=>item.entry).length,1);
  assert.equal(entry.dynamic.length,5);
  assert.ok(split.scripts.some(item=>item.id==='host'));
  assert.ok(split.scripts.some(item=>item.id==='audit'));
  assert.ok(split.scripts.some(item=>item.id==='street'));
  for(const item of split.scripts) {
    assert.equal((await readFile(join(path,item.path))).length,item.bytes);
    assert.ok(item.gzip<item.bytes);
  }
  const html=await readFile(join(path,'index.html'),'utf8');
  assert.ok(html.includes(entry.path));
  assert.ok(!html.includes('/ENTRY'));
  assert.deepEqual(JSON.parse(await readFile(join(path,'manifest.json'),'utf8')),split);
  const full=await build('full',path);
  assert.equal(full.scripts.length,1);
  assert.ok(full.scripts[0].bytes>entry.bytes);
  assert.deepEqual(full.scripts[0].dynamic,[]);
  await assert.rejects(readFile(join(path,entry.path)),{code:'ENOENT'});
  await assert.rejects(build('unrecognized',path),/构建模式/);
});
