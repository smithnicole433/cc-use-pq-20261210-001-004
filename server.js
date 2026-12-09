import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join,extname,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { Rejected,need,object } from './atlas/values.js';
import { openBook } from './gate/book.js';
import { reference,calendar,desk } from './atlas/views.js';
import { daySummary,rangeSummary,occupancyMatrix,orderAudit,siteSummary } from './atlas/report.js';
import { impact } from './gate/impact.js';
import { lookup } from './gate/orders.js';
import { search } from './journey/compose.js';
import { explain } from './journey/reasons.js';
import { relayBoard,relayCheck } from './journey/relay.js';

const home = fileURLToPath(new URL('.',import.meta.url));

function send(response,status,value) {
  const payload = Buffer.from(JSON.stringify(value));
  response.writeHead(status,{
    'content-type':'application/json; charset=utf-8',
    'content-length':payload.length,
    'cache-control':'no-store',
  });
  response.end(payload);
}

async function input(request) {
  need(request.headers['content-type']?.split(';')[0] === 'application/json','media','办理内容须为 JSON',415);
  let length = 0;
  const pieces = [];
  for await (const chunk of request.iterator({destroyOnReturn:false})) {
    length += chunk.length;
    if (length > 32768) {
      request.resume();
      throw new Rejected('size','办理内容过大',413);
    }
    pieces.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(pieces).toString('utf8'));
  } catch {
    throw new Rejected('json','办理内容无法解析',400);
  }
  return object(parsed);
}

const reads = {
  catalog:reference,
  calendar:(state, query) => calendar(state,query.get('day'),query.get('site') ?? ''),
  impact:(state, query) => impact(state,query.get('slot')),
  orders:(state, query) => desk(state,query.get('day')),
  daily:(state, query) => daySummary(state,query.get('day')),
  range:(state, query) => rangeSummary(state,query.get('start'),query.get('end')),
  occupancy:(state, query) => occupancyMatrix(state,query.get('day')),
  audit:(state, query) => orderAudit(state,query.get('id')),
  'site-log':(state, query) => siteSummary(state,query.get('site')),
  order:(state, query) => lookup(state,query.get('id')),
  relay:(state, query) => relayBoard(state,query.get('day')),
};
const previews = {
  search:(state, body) => search(state,body),
  inspect:(state, body) => explain(state,body.visit,body.slots),
  'relay-check':(state, body) => relayCheck(state,body),
};
const writes = ['book','cancel','admit','venue','delay','extra','rebook'];

async function api(request,response,url,book) {
  const name = url.pathname.slice('/api/'.length);
  if (request.method === 'GET' && Object.hasOwn(reads,name)) {
    return send(response,200,reads[name](book.get(),url.searchParams));
  }
  if (request.method === 'POST' && Object.hasOwn(previews,name)) {
    const body = await input(request);
    return send(response,200,previews[name](book.get(),body));
  }
  if (request.method === 'POST' && writes.includes(name)) {
    const result = book.perform(name,await input(request));
    return send(response,result.repeated ? 200 : 201,result);
  }
  const exists = Object.hasOwn(reads,name) || Object.hasOwn(previews,name) || writes.includes(name);
  throw new Rejected(exists ? 'method' : 'path',exists ? '办理方式不支持' : '接口不存在',exists ? 405 : 404);
}

const type = {'.html':'text/html','.css':'text/css','.js':'text/javascript'};
async function staticAsset(request,response,route,dist) {
  need(['GET','HEAD'].includes(request.method),'method','网页资源只支持读取',405);
  const path = route === '/' ? '/index.html' : route;
  need(/^\/(index\.html|lane\.css|module\/[A-Za-z0-9_-]+\.js)$/.test(path),'page','资源不存在',404);
  let bytes;
  try {
    bytes = await readFile(join(dist,path));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Rejected('page','资源不存在',404);
    throw error;
  }
  response.writeHead(200,{
    'content-type':type[extname(path)]+'; charset=utf-8',
    'content-length':bytes.length,
    'x-content-type-options':'nosniff',
    'cache-control':path.startsWith('/module/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

export async function launch({
  dist = join(home,'dist'), file = join(home,'state','visits.sqlite3'), port = 0, clock,
} = {}) {
  const book = openBook(file,clock);
  const server = createServer(async (request,response) => {
    try {
      const url = new URL(request.url,'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await api(request,response,url,book);
      else await staticAsset(request,response,url.pathname,dist);
    } catch (error) {
      if (error instanceof Rejected) send(response,error.status,{code:error.code,message:error.message});
      else {
        console.error(error);
        send(response,500,{code:'internal',message:'预约账册暂无法办理'});
      }
    }
  });
  try {
    await new Promise((ready,fail) => {
      server.once('error',fail);
      server.listen(port,'127.0.0.1',ready);
    });
  } catch (error) {
    book.close();
    throw error;
  }
  return {
    origin:'http://127.0.0.1:'+server.address().port,
    async close() {
      try {
        await new Promise((ready,fail) => server.close(error => error ? fail(error) : ready()));
      } finally {
        book.close();
      }
    },
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const server = await launch({port:Number(process.env.PORT ?? 4173),file:process.env.VISIT_BOOK});
  console.log('巷里研学联程 ' + server.origin);
  for (const signal of ['SIGTERM','SIGINT']) {
    process.once(signal,() => server.close().catch(error => {
      console.error(error);
      process.exitCode = 1;
    }));
  }
}
