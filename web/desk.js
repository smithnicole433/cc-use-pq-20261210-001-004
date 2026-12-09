import { paragraph,tag } from './elements.js';
import { orderView,rows } from './order.js';

export async function show({catalog,selection,read,write,open}) {
  const listing = await read('orders');
  const node = rows(listing,catalog,id=>open('desk',id));
  const content = [
    tag('h2',{},'团组预约'),
    paragraph('在约 ' + listing.counters.reserved + ' 组 · 受停场影响 ' + listing.counters.blocked + ' 组'),
    node,
  ];
  if (selection.order) {
    const order = await read('order',{id:selection.order});
    content.push(...orderView(order,catalog,write,'GUIDE'));
  }
  return content;
}
