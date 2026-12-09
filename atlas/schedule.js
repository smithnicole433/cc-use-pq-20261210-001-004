import { choice, need, number } from './values.js';

export const days = Object.freeze(['2026-12-15', '2026-12-16', '2026-12-17']);
export const workshops = Object.freeze({
  LAC: Object.freeze({ id: 'LAC', title: '竹影漆艺坊', topic: '漆器描样', duration: 45, capacity: 12, district: '西巷' }),
  PAP: Object.freeze({ id: 'PAP', title: '纸窗剪艺坊', topic: '窗花剪纸', duration: 40, capacity: 16, district: '中巷' }),
  SHOE: Object.freeze({ id: 'SHOE', title: '长石布艺坊', topic: '布鞋纹样', duration: 35, capacity: 10, district: '东巷' }),
  MUSE: Object.freeze({ id: 'MUSE', title: '巷史小展馆', topic: '建筑观察', duration: 30, capacity: 22, district: '东巷' }),
});
export const gates = Object.freeze({ WEST: '西门集合点', EAST: '东门集合点' });
const times = {
  LAC: [540, 610, 685, 790, 870],
  PAP: [560, 625, 710, 830, 900],
  SHOE: [575, 670, 745, 860, 935],
  MUSE: [550, 610, 680, 765, 850, 930],
};

function offerDay(day) {
  const date = day.slice(-2);
  return Object.values(workshops).flatMap(room => times[room.id].map((start, index) => ({
    id: room.id + '-' + date + '-' + (index + 1),
    site: room.id,
    day,
    start,
    end: start + room.duration,
    capacity: room.capacity,
  }))).sort((a,b) => a.start - b.start || a.id.localeCompare(b.id));
}

const calendar = Object.fromEntries(days.map(day => [day, offerDay(day)]));
const index = Object.fromEntries(Object.values(calendar).flat().map(offer => [offer.id,offer]));

export function onDay(day) {
  need(days.includes(day), 'day', '该日暂无开放排期', 404);
  return calendar[day].map(row => ({ ...row }));
}

export function session(id) {
  return { ...choice(index,id,'场次') };
}

export function site(id) {
  return choice(workshops,id,'工坊');
}

export function prettyTime(value) {
  number(value,0,1440,'时点');
  return String(Math.floor(value / 60)).padStart(2,'0') + ':' + String(value % 60).padStart(2,'0');
}

export const roster = Object.freeze({
  'RIVER': '青溪学校',
  'POPLAR': '白杨学校',
  'PAVILION': '小楼研学组',
});

export const roles = Object.freeze({ GUIDE: '领队', HOST: '场务' });

export function requireRole(role, permitted) {
  choice(roles,role,'岗位');
  need(role === permitted,'role','这一操作需要' + roles[permitted] + '办理',403);
}
