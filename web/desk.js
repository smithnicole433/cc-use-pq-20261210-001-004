import { paragraph,tag } from './elements.js';
import { orderView,rows,adjustmentPanel } from './order.js';

export async function show({catalog,selection,read,write,open,probe,report}) {
  const listing = await read('orders');
  const node = rows(listing,catalog,id=>open('desk',id));
  const content = [
    tag('h2',{},'团组预约'),
    paragraph('在约 ' + listing.counters.reserved + ' 组 · 受停场影响 ' + listing.counters.blocked + ' 组'),
    node,
  ];
  if (selection.order) {
    const [order, board] = await Promise.all([
      read('order',{id:selection.order}),
      read('relay'),
    ]);
    content.push(...orderView(order,catalog,write,'GUIDE'));
    const card = board.board.flatMap(section => section.groups).find(group => group.id === order.id);
    if (card) content.push(adjustmentPanel(order,card,catalog,{probe,write,report}));
  }
  return content;
}
