import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { build } from './bundle.js';
import { launch } from '../server.js';
import { openBook } from '../gate/book.js';

async function browserMeasurements(page) {
  return page.evaluate(()=>{
    const all = performance.getEntriesByType('resource').map(resource=>{
      const url = new URL(resource.name);
      return {
        path:url.pathname, query:url.search, body:resource.encodedBodySize,
        transfer:resource.transferSize, start:resource.startTime, end:resource.responseEnd,
      };
    });
    const prefix = marker=>{
      const items = all.filter(item=>item.path.startsWith(marker));
      return {
        count:items.length,body:items.reduce((sum,item)=>sum+item.body,0),
        transfer:items.reduce((sum,item)=>sum+item.transfer,0),items,
      };
    };
    return {
      scripts:prefix('/module/'), service:prefix('/api/'),
      marks:performance.getEntriesByType('mark').map(mark=>[mark.name,mark.startTime]),
      shift:window.shiftValue,
    };
  });
}

function executions(samples,manifest) {
  const assets = new Map(manifest.scripts.map(item=>[item.path,item]));
  return samples.filter(item=>item.url && assets.has(new URL(item.url).pathname)).map(item=>({
    path:new URL(item.url).pathname,
    functions:item.functions.length,
    executed:item.functions.filter(fn=>fn.ranges[0]?.count>0).length,
  }));
}

async function profile(page,context,mobile) {
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled',{cacheDisabled:true});
  await session.send('Performance.enable');
  if(mobile) {
    await session.send('Network.emulateNetworkConditions',{
      offline:false,latency:50,downloadThroughput:180000,uploadThroughput:90000,
    });
    await session.send('Emulation.setCPUThrottlingRate',{rate:3});
  }
  return session;
}

export async function measure({ mode='split',mobile=false,journey,seed }) {
  const folder = await mkdtemp(join(tmpdir(),'lane-visit-'));
  let browser,server;
  try {
    const file = join(folder,'group.sqlite3');
    const dist = join(folder,'production');
    const manifest = await build(mode,dist);
    if(seed) {
      const book = openBook(file);
      try { await seed(book); } finally { book.close(); }
    }
    server = await launch({dist,file});
    browser = await chromium.launch({
      executablePath:process.env.CHROMIUM_PATH ?? chromium.executablePath(),
      args:['--no-sandbox','--disable-dev-shm-usage'],
    });
    const context = await browser.newContext({
      viewport:mobile ? {width:390,height:844} : {width:1350,height:900},
      serviceWorkers:'block',
    });
    const issues = [];
    await context.route('**/*',route=>{
      if(new URL(route.request().url()).origin===server.origin) return route.continue();
      issues.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror',error=>issues.push(error.message));
    await page.addInitScript(()=>{
      window.shiftValue=0;
      new PerformanceObserver(changes=>{
        for(const item of changes.getEntries()) if(!item.hadRecentInput) window.shiftValue+=item.value;
      }).observe({type:'layout-shift',buffered:true});
    });
    const cdp = await profile(page,context,mobile);
    await page.coverage.startJSCoverage({reportAnonymousScripts:false});
    await page.goto(server.origin);
    await page.locator('#calendar [data-open]').waitFor();
    const initial = await browserMeasurements(page);
    const result = await journey(page,{context,origin:server.origin});
    const ending = await browserMeasurements(page);
    const execution = executions(await page.coverage.stopJSCoverage(),manifest);
    const browserMetrics = await cdp.send('Performance.getMetrics');
    const metrics = Object.fromEntries(browserMetrics.metrics.filter(item=>[
      'TaskDuration','LayoutDuration','ScriptDuration','JSHeapUsedSize',
    ].includes(item.name)).map(item=>[item.name,item.value]));
    if(issues.length) throw new Error('浏览器执行错误：'+issues.join('、'));
    return {mode,mobile,browser:browser.version(),initial,ending,result,execution,metrics,manifest};
  } finally {
    await Promise.all([browser?.close(),server?.close()]);
    await rm(folder,{recursive:true,force:true});
  }
}
