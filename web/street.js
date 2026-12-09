import { field,form,minute,paragraph,select,table,tag,timeValue } from './elements.js';

const descriptions = {
  closed:'已停场',capacity:'可预约名额不足',walk:'步行接驳不足',deadline:'超过最晚结束',
};

export async function show({catalog,selection,read,probe,report}) {
  const result = await read('calendar');
  const listed = tag('div',{'aria-label':'接驳结果'});
  const options = result.rows.map(row=>[
    row.id,catalog.workshops[row.site].title+' '+minute(row.start)+'–'+minute(row.end),
  ]);
  const check = form('核对指定场次',[
    select('集合地点','gate',Object.entries(catalog.gates)),
    select('速度','pace',[['regular','普通'],['slow','慢行']]),
    select('出发场次','first',options),
    select('下一场次','next',options.slice(1).concat(options[0])),
    field('集合时刻','ready',{type:'time',value:'08:30'}),
    field('核对人数','party',{type:'number',min:1,max:22,value:8}),
  ],async values=>{
    try {
      const selected = [values.first,values.next].map(id=>result.rows.find(row=>row.id===id));
      const query = {
        day:selection.day,gate:values.gate,pace:values.pace,group:Object.keys(catalog.roster)[0],
        ready:timeValue(values.ready),finish:1080,party:Number(values.party),venues:selected.map(row=>row.site),
      };
      const plan = await probe('inspect',{visit:query,slots:[values.first,values.next]});
      const route = table('接驳明细',['场次','离开','到达','步行','最迟可用余量','剩余名额'],plan.route.map((leg,index)=>[
        leg.session,minute(leg.departed),minute(leg.arrive),leg.walk+' 分钟',leg.slack+' 分钟',plan.outcomes[index].available,
      ]));
      const reasons = plan.issues.map(issue=>issue.slot+' · '+descriptions[issue.reason]+
        (issue.minutes ? ' '+issue.minutes+' 分钟':''));
      listed.replaceChildren(paragraph(reasons.length ? reasons.join('、') : '接驳与座位可以同时满足',
        {'data-issues':reasons.length}),route);
    } catch (error) {
      report(error);
    }
  });
  check.addEventListener('change',()=>listed.replaceChildren());
  return [tag('h2',{},'接驳一览'),paragraph('选两站的具体场次，核对接驳和可用名额。'),check,listed];
}
