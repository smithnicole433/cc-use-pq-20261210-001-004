import { field,form,minute,paragraph,select,table,tag,timeValue } from './elements.js';

function choices(catalog,input) {
  const venues = [input.first,input.second,input.third].filter(Boolean);
  return {
    day:input.day,group:input.group,gate:input.gate,pace:input.pace,
    ready:timeValue(input.ready),finish:timeValue(input.finish),party:Number(input.party),venues,
  };
}

function candidate(path,index,catalog,write,book) {
  const grid = table('候选 ' + (index+1),['工坊','开始','结束','步行','到达余量','当前余位'],path.chosen.map((slot,i)=>[
    catalog.workshops[slot.site].title,minute(slot.start),minute(slot.end),
    path.route[i].walk+' 分钟',path.route[i].slack+' 分钟',slot.free,
  ]));
  const details = tag('details',{},tag('summary',{},
    '行程 ' + (index+1) + ' · ' + minute(path.end) + ' 结束 · 等候 ' + path.idle + ' 分钟'));
  if (index === 0) details.open = true;
  details.append(grid,form('预约此程',[
    field('预约编号','id',{pattern:'[A-Z][A-Z0-9\\-]{0,55}',maxlength:56}),
    field('预约说明','note',{maxlength:160}),
  ],values=>write('book',{
    ...values,role:'GUIDE',visit:path.input,slots:path.ids,fingerprint:path.fingerprint,
  },order=>'已预约 ' + order.id,order=>book(order.id))));
  return details;
}

export async function show({catalog,selection,read,write,probe,report,book}) {
  const venues = Object.entries(catalog.workshops).map(([key,value])=>[key,value.title]);
  const output = tag('div',{'aria-label':'可行联程'});
  let query = 0;
  const search = form('核对行程',[
    select('研学组','group',Object.entries(catalog.roster)),
    select('集合点','gate',Object.entries(catalog.gates)),
    field('人数','party',{type:'number',min:1,max:22,value:8}),
    field('集合时间','ready',{type:'time',min:'08:00',max:'16:40',value:'08:30'}),
    field('最晚结束','finish',{type:'time',min:'08:01',max:'18:00',value:'14:00'}),
    select('步行速度','pace',[['regular','普通'],['slow','慢行']]),
    select('第一站','first',venues),
    select('第二站','second',venues.slice(1).concat(venues[0])),
    select('第三站','third',[['','不安排'],...venues]),
  ],async values=>{
    const stamp = ++query;
    try {
      const criteria = choices(catalog,{...values,day:selection.day});
      const result = await probe('search',criteria);
      if (stamp !== query) return;
      const summary = result.shortfalls.length ? '有工坊的余位或开放场次不足' :
        result.count ? '共 ' + result.count + ' 条可行行程，显示前 ' + result.paths.length + ' 条' :
          '没有行程满足步行接驳及最晚结束要求';
      output.replaceChildren(paragraph(summary,{'data-total':result.count}),
        ...result.paths.map((path,i)=>candidate(path,i,catalog,write,book)));
    } catch (error) {
      report(error);
    }
  });
  search.addEventListener('change',()=>{
    query++;
    output.replaceChildren();
  });
  return [tag('h2',{},'编排行程'),paragraph('按访问次序核对全部场次和步行接驳。'),search,output];
}
