import { button,field,fold,form,minute,paragraph,select,stages,table,tag } from './elements.js';
import { orderView,rows } from './order.js';

function accessControls(offers,catalog,write) {
  const selection = select('处理场次','slot',offers.map(slot=>[
    slot.id,catalog.workshops[slot.site].title+' '+minute(slot.start)+(slot.closure?.closed?' · 停场':' · 开放'),
  ]));
  return form('登记场务状态',[
    selection, select('动作','access',[['close','临时停场'],['open','恢复开放']]),
    field('现场情况','note',{maxlength:160}),
  ],values=>{
    const slot = offers.find(row=>row.id===values.slot);
    return write('venue',{
      role:'HOST',slot:slot.id,expected:slot.closure?.version ?? 0,closed:values.access==='close',note:values.note,
    },result=>result.slot + (result.closed?' 停场已登记':' 已恢复开放'));
  });
}

function impactControls(offers,catalog,read,open,report) {
  const result = tag('div',{'aria-live':'polite'});
  const choices = offers.map(slot=>[
    slot.id,catalog.workshops[slot.site].title+' '+minute(slot.start),
  ]);
  return fold('查看单场影响',tag('div',{},form('核对受影响团组',[
    select('影响场次','slot',choices),
  ],async values=>{
    try {
      const current = await read('impact',values);
      const groups = current.awaiting.map(row=>[
        button(row.id,()=>open('host',row.id)),catalog.roster[row.group],stages[row.stage],
        row.party,row.before,row.later,
      ]);
      const checked = current.attended.map(row=>[
        button(row.id,()=>open('host',row.id)),catalog.roster[row.group],row.checked,
      ]);
      result.replaceChildren(
        paragraph(current.site.title+' · 当前需处理 '+current.atRisk+' 人'),
        groups.length ? table('本场待到访',['编号','团组','状态','预约','已到前站','待到后站'],groups) : paragraph('无待到访团组'),
        checked.length ? table('本场已到访',['编号','团组','实到'],checked) : paragraph('无已到访团组'),
      );
    } catch(error) { report(error); }
  }),result));
}

export async function show({catalog,selection,read,write,open,report}) {
  const [listing, availability] = await Promise.all([read('orders'),read('calendar')]);
  const content = [
    tag('h2',{},'场务办理'),accessControls(availability.rows,catalog,write),
    impactControls(availability.rows,catalog,read,open,report),
    paragraph('选择预约查看场次、停场原因和实际到访。'),
    rows(listing,catalog,id=>open('host',id)),
  ];
  if (selection.order) {
    const order = await read('order',{id:selection.order});
    content.push(...orderView(order,catalog,write,'HOST'));
  }
  return content;
}
