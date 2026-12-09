import { button,eventNames,field,fold,form,minute,paragraph,stages,table,tag,timeValue } from './elements.js';

function stops(info,catalog) {
  return table('预约与到访',['工坊','场次','时段','步行','实际到访','影响'],info.slots.map((slot,index)=>{
    const attendance = info.attendance[slot.id];
    const issue = info.blocked.find(row=>row.id===slot.id);
    return [
      catalog.workshops[slot.site].title,slot.id,minute(slot.start)+'–'+minute(slot.end),
      info.route[index].walk+' 分钟',attendance ? attendance.people + ' 人 · ' + minute(attendance.minute) : '未登记',
      issue?.reason ?? '—',
    ];
  }));
}

export function history(info) {
  return fold('查看办理记录',table('办理记录',['版本','动作','岗位','时间','说明'],info.events.map(row=>[
    row.version,eventNames[row.type],row.role,row.at,row.comment ?? row.slot + ' · ' + row.people + ' 人',
  ])));
}

export function orderView(info,catalog,write,role) {
  const content = [
    tag('h3',{},info.id + ' · ' + catalog.roster[info.visit.group]),
    paragraph(stages[info.stage] + ' · ' + info.visit.party + ' 人 · ' + info.visited + ' / ' + info.slots.length + ' 站',
      {'data-stage':info.stage,'data-version':info.version,'data-blocked':String(info.stage==='blocked')}),
    stops(info,catalog),
    history(info),
  ];
  if (role === 'GUIDE' && !info.visited && info.status === 'reserved') {
    content.push(form('取消预约',[field('取消原因','note',{maxlength:160})],values=>
      write('cancel',{...values,role,id:info.id,expected:info.version},order=>'已取消 '+order.id)));
  }
  const next = info.slots.find(slot=>!info.attendance[slot.id]);
  if (role === 'HOST' && next && info.status === 'reserved' && !info.blocked.some(row=>row.id===next.id)) {
    content.push(paragraph('待登记 ' + catalog.workshops[next.site].title));
    content.push(form('登记到访',[
      field('到访时间','minute',{type:'time',value:minute(next.start)}),
      field('到访人数','people',{type:'number',value:info.visit.party,min:1,max:info.visit.party}),
    ],values=>write('admit',{
      role,id:info.id,expected:info.version,slot:next.id,minute:timeValue(values.minute),people:Number(values.people),
    },order=>'已登记 '+order.id+' 到访 '+next.id)));
  }
  return content;
}

export function rows(data,catalog,open) {
  return data.orders.length ? table('当日预约',['编号','团组','人数','阶段','现场进度'],data.orders.map(row=>[
    button(row.id,()=>open(row.id),{'data-order':row.id}),catalog.roster[row.visit.group],
    row.visit.party,stages[row.stage],row.visited+' / '+row.stops,
  ])) : paragraph('这一天还没有预约。');
}
