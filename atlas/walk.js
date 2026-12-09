import { need } from './values.js';

const streets = Object.freeze({
  WEST: { LAC: 8, PAP: 16, SHOE: 28, MUSE: 23, EAST: 30 },
  EAST: { LAC: 24, PAP: 17, SHOE: 8, MUSE: 9 },
  LAC: { PAP: 10, SHOE: 16, MUSE: 13 },
  PAP: { SHOE: 12, MUSE: 8 },
  SHOE: { MUSE: 6 },
});

export function travel(from, to, pace) {
  need(pace === 'regular' || pace === 'slow', 'pace', '请选择接驳速度');
  if (from === to && (Object.hasOwn(streets,from) || from === 'MUSE')) return 0;
  const baseline = streets[from]?.[to] ?? streets[to]?.[from];
  need(Number.isInteger(baseline),'walk','没有这两个地点之间的接驳资料');
  return pace === 'slow' ? Math.ceil(baseline * 1.5) : baseline;
}

export function legs(gate, ready, offers, pace) {
  let from = gate;
  let departed = ready;
  return offers.map(offer => {
    const walk = travel(from,offer.site,pace);
    const arrive = departed + walk;
    const leg = { from, to: offer.site, departed, arrive, walk, slack: offer.start - arrive, session: offer.id };
    from = offer.site;
    departed = offer.end;
    return leg;
  });
}
