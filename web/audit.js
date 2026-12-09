import { button,eventNames,form,paragraph,select,stages,table,tag } from './elements.js';

function period(days,read,report) {
  const into = tag('div',{'aria-live':'polite'});
  const options = days.map(item=>[item,item]);
  const formNode = form('统计日期范围',[
    select('从','start',options),select('至','end',options.slice().reverse()),
  ],async values => {
    try {
      const result = await read('range',values);
      const rows = result.days.map(day=>[
        day.day,day.slots.length,day.orders.length,day.groups.blocked ?? 0,
        day.groups.visiting ?? 0,day.groups.done ?? 0,day.groups.cancelled ?? 0,
      ]);
      into.replaceChildren(paragraph('共 '+result.totals.days+' 天 · 已订人次 '+result.totals.booked),
        table('日期交接',['日期','场次','预约','停场待办','到访中','已到访','已取消'],rows));
    } catch(error) { report(error); }
  });
  return [formNode,into];
}

function workshop(catalog,read,report) {
  const into = tag('div',{'aria-live':'polite'});
  const formNode = form('查工坊逐日余额',[
    select('台账工坊','site',Object.values(catalog.workshops).map(row=>[row.id,row.title])),
  ],async values=>{
    try {
      const result = await read('site-log',values);
      into.replaceChildren(paragraph(result.title),
        table('工坊跨日',['日期','开放','停场','已预约','可预约'],result.days.map(row=>[
          row.day,row.open,row.closed,row.booked,row.free,
        ])));
    } catch(error) { report(error); }
  });
  return [formNode,into];
}

export async function show({ catalog,read,report }) {
  const [shift,matrix] = await Promise.all([read('daily'),read('occupancy')]);
  const detail = tag('div',{'aria-live':'polite'});
  let query = 0;
  async function trail(id) {
    const current = ++query;
    try {
      const order = await read('audit',{id});
      if (current !== query) return;
      detail.replaceChildren(paragraph(order.id+' · '+stages[order.stage]+' · '+order.party+' 人'),
        table('预约追查',['动作','岗位','登记时间','场次','实到人数','说明'],order.records.map(row=>[
          eventNames[row.type],catalog.roles[row.role],row.at,row.slot,row.people,row.comment,
        ])));
    } catch(error) { report(error); }
  }
  const seats = table('场次占用',['场次','开始','工坊','容量','团组','占用','可约'],matrix.rows.map(row=>[
    row.id,row.start,catalog.workshops[row.site].title,row.capacity,row.groups,row.people,row.available,
  ]));
  const history = shift.orders.length ? table('团组交接',['预约','团组','阶段'],shift.orders.map(row=>[
    button(row.id,()=>trail(row.id)),catalog.roster[row.visit.group],stages[row.stage],
  ])) : paragraph('当日没有团组办理记录。');
  return [
    tag('h2',{},'交接台账'),paragraph('按场次和团组核对真实占用与到访。'),
    seats,history,detail,...period(catalog.days,read,report),...workshop(catalog,read,report),
  ];
}
