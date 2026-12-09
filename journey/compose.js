import { createHash } from 'node:crypto';
import { days, gates, roster, site } from '../atlas/schedule.js';
import { choice, distinct, list, need, number, object } from '../atlas/values.js';
import { legs, travel } from '../atlas/walk.js';
import { availability } from './places.js';

function criteria(input) {
  object(input);
  need(days.includes(input.day),'day','请选择有效的研学日');
  choice(gates,input.gate,'集合点');
  choice(roster,input.group,'研学组');
  need(['regular','slow'].includes(input.pace),'pace','请选择步行速度');
  const venues = list(input.venues,2,3,'访问工坊',key => site(key).id);
  distinct(venues,'工坊');
  return {
    day:input.day, gate:input.gate, group:input.group, pace:input.pace,
    party:number(input.party,1,22,'人数'),
    ready:number(input.ready,480,1000,'集合时点'),
    finish:number(input.finish,input.ready + 1,1080,'最晚结束'),
    venues,
  };
}

function fingerprint(input, offers) {
  const proof = offers.map(item => [item.id,item.free,item.closure?.version ?? 0]);
  return createHash('sha256').update(JSON.stringify({input,proof})).digest('hex');
}

function conflict(offer, party) {
  if (offer.closure?.closed) return 'closed';
  if (offer.free < party) return 'capacity';
  return null;
}

export function inspect(state, source, ids) {
  const input = criteria(source);
  const options = new Map(availability(state,input.day).map(item => [item.id,item]));
  const chosen = list(ids,input.venues.length,input.venues.length,'场次',id => {
    need(typeof id === 'string' && options.has(id),'session','场次不属于所选日期');
    return options.get(id);
  });
  need(chosen.every((item,index) => item.site === input.venues[index]),
    'order','场次须与研学工坊顺序一致');
  const route = legs(input.gate,input.ready,chosen,input.pace);
  const issues = chosen.flatMap((item,index) => {
    const unavailable = conflict(item,input.party);
    const problems = [];
    if (unavailable) problems.push({ slot:item.id, reason:unavailable });
    if (route[index].slack < 0) problems.push({ slot:item.id, reason:'walk', minutes:-route[index].slack });
    if (item.end > input.finish) problems.push({ slot:item.id, reason:'deadline' });
    return problems;
  });
  return { input, chosen, route, issues, fingerprint:fingerprint(input,chosen) };
}

export function search(state, source) {
  const input = criteria(source);
  const matching = availability(state,input.day);
  const capacity = matching.filter(item => !conflict(item,input.party));
  const bySite = new Map(input.venues.map(key => [key,capacity.filter(item => item.site === key)]));
  const paths = [];
  function visit(index, from, departed, previous, idle) {
    if (index === input.venues.length) {
      paths.push({ ids:previous.map(item => item.id), end:departed, idle });
      return;
    }
    for (const item of bySite.get(input.venues[index])) {
      const arrives = departed + travel(from,item.site,input.pace);
      if (arrives > item.start || item.end > input.finish) continue;
      visit(index + 1,item.site,item.end,[...previous,item],idle + item.start - arrives);
    }
  }
  visit(0,input.gate,input.ready,[],0);
  paths.sort((a,b) => a.end - b.end || a.idle - b.idle || a.ids.join('/').localeCompare(b.ids.join('/')));
  return {
    paths:paths.slice(0,8).map(path => ({ ...path, ...inspect(state,input,path.ids) })),
    count:paths.length,
    shortfalls:input.venues.filter(key => !bySite.get(key).length),
  };
}
