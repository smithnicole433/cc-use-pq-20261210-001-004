import { button,field,fold,form,minute,paragraph,select,stages,table,tag,timeValue } from './elements.js';
import { orderView,rows } from './order.js';

function rowText(catalog,row) {
  return catalog.workshops[row.site].title + ' ' + minute(row.start) + '–' + minute(row.end) +
    (row.closure?.closed ? ' · 停场' : row.delay ? ' · 延时复场' : ' · 开放');
}

function delayControls(rows,catalog,write) {
  const preferred = rows.find(row => row.delay)?.id ?? rows.find(row => row.closure?.closed)?.id ??
    rows.find(row => row.id === 'PAP-15-2')?.id ?? rows[0]?.id;
  const choice = select('延时复场场次','delaySlot',rows.map(row => [row.id,rowText(catalog,row)]));
  const selectEl = choice.querySelector('select');
  selectEl.value = preferred;
  const preferredRow = rows.find(row => row.id === preferred);
  const time = field('实际开课时间','actualStart',{type:'time',value:minute(
    preferredRow?.delay?.actualStart ?? preferredRow?.start ?? 600)});
  const timeEl = time.querySelector('input');
  selectEl.addEventListener('change',()=>{
    const current = rows.find(row => row.id === selectEl.value);
    if (current) timeEl.value = minute(current.delay?.actualStart ?? current.start);
  });
  return form('确认实际开课时间',[
    choice,
    time,
    field('复场说明','note',{maxlength:160,value:'器具检查结束，延时复场并按完整活动时长接待'}),
  ],values=>{
    const row = rows.find(item => item.id === values.delaySlot);
    return write('delay',{
      role:'HOST', slot:row.id, expected:row.delay?.version ?? 0,
      actualStart:timeValue(values.actualStart), note:values.note,
    },result=>{
      const site = rows.find(item => item.id === result.delay.slot)?.site;
      return catalog.workshops[site]?.title + ' 延时复场已确认：实际 ' +
        minute(result.delay.actualStart) + ' 开课、' + minute(result.delay.actualEnd) + ' 结束（完整时长）';
    });
  });
}

function backupTable(group) {
  const heading = ['替补场次','时段','按当前承诺到达','步行','余量','当前余位','席位状态'];
  const body = group.backups.map(path => {
    const leg = path.leg;
    return [
      tag('code',{'data-backup':path.id},path.id),
      minute(leg.start) + '–' + minute(leg.end),
      minute(leg.arrive) + ' 到达',
      leg.walk + ' 分钟',
      leg.slack + ' 分钟',
      leg.free + ' 位',
      tag('span',{class:'pending-seat','data-seat-state':'checking'},'核对候选 · 未占座'),
    ];
  });
  return table('替补核对 ' + group.id,heading,body);
}

function extraBlock(group,catalog,write) {
  const extra = group.extra;
  if (extra.grant?.status === 'active') {
    return paragraph('展馆已现场确认额外接待 ' + minute(extra.grant.start) + '–' + minute(extra.grant.end) +
      '，原回执 ' + extra.slot + ' 继续有效',{'data-grant':'active','data-grant-slot':extra.slot,class:'grant-line'});
  }
  if (group.verdict !== 'adjust' || !extra.suggestion) return null;
  return form('确认展馆额外接待',[
    field('额外接待开始','extraStart',{type:'time',value:minute(extra.suggestion.start)}),
    field('加时说明','extraNote',{maxlength:160,value:'展馆现场确认一段额外接待，按完整活动时长进行'}),
  ],values=>write('extra',{
    role:'HOST', id:group.id, expected:group.version, slot:extra.slot,
    start:timeValue(values.extraStart), note:values.extraNote,
  },order=>order.id + ' 的展馆额外接待已确认，沿用原回执'));
}

function groupCard(group,catalog,write,open) {
  const meta = catalog.roster[group.group] + ' · ' + group.party + ' 人 · ' +
    (group.pace === 'slow' ? '慢行步速' : '普通步速') + ' · 已约最晚结束 ' + minute(group.finish);
  const current = group.from;
  const currentLine = paragraph(
    '复场本站 ' + group.delaySlot + '（' + catalog.workshops[current.site].title +
    '）课表 ' + minute(current.start) + '–' + minute(current.end) +
    (current.delayed ? '；实际承诺 ' + minute(current.actualStart) + '–' + minute(current.actualEnd) : '；按课表时间'),
    {'data-current-slot':group.delaySlot});
  const attendance = group.currentAttendance
    ? paragraph('剪纸已登记 ' + group.currentAttendance.people + ' 人 · ' + minute(group.currentAttendance.minute),
      {'data-pap-done':'1'})
    : paragraph('剪纸尚未登记，确认进场后按实际到访登记一次',{'data-pap-done':'0'});
  const children = [
    tag('h4',{},
      button('打开 ' + group.id + ' 办理',()=>open('host',group.id),{'data-card-order':group.id}),
      ' ' + meta),
    currentLine, attendance,
  ];
  if (group.next && group.continuation.legs.length) {
    const leg = group.continuation.legs[0];
    children.push(paragraph(
      '完成剪纸后从 ' + catalog.workshops[group.from.site].title + ' 出发，步行 ' + leg.walk +
      ' 分钟，' + minute(leg.arrive) + ' 到达原下一站 ' + group.next.id + '（' +
      catalog.workshops[group.next.site].title + ' ' + minute(group.next.start) + ' 开场），余量 ' +
      leg.slack + ' 分钟',
      {'data-leg':group.next.id}));
  }
  if (group.verdict === 'original') {
    children.push(group.next
      ? paragraph('可按原约继续：' + group.next.id + ' ' +
        catalog.workshops[group.next.site].title + ' ' + minute(group.next.start) + '–' + minute(group.next.end) +
        '，原预约留位与回执不变',{'data-verdict-text':'original',class:'verdict-ok'})
      : paragraph('复场本站 ' + group.delaySlot + ' 已是该团原行程最后一站，完成剪纸登记后整单结束',
        {'data-verdict-text':'last',class:'verdict-ok'}));
  } else {
    const missed = group.continuation.issues.find(issue => issue.reason === 'walk');
    children.push(paragraph('原下一站按当前承诺赶不上' +
      (missed ? '：到达晚 ' + missed.minutes + ' 分钟' : '：存在接驳或时限问题') +
      '。可先完成剪纸；是否换下游场次由领队在团组预约中确认。',
      {'data-verdict-text':'adjust',class:'verdict-bad'}));
    if (group.backups.length) children.push(backupTable(group));
    const extra = extraBlock(group,catalog,write);
    if (extra) children.push(extra);
  }
  children.push(button('查看并办理这一团',()=>open('host',group.id),{'data-card-open':group.id}));
  return tag('article',{
    class:'relay-card', 'data-order':group.id, 'data-verdict':group.verdict,
    'data-arrive':String(group.continuation.arrive ?? ''), 'data-slack':String(group.continuation.slack ?? ''),
  },children);
}

function relayBoardNode(board,catalog,write,open) {
  const root = tag('div',{'data-relay-board':'1','aria-live':'polite'});
  root.append(paragraph(
    '状态分清：原预约场次的席位仍为留位；复场本站可现场登记兑现；替补场次只核对衔接，' +
    '领队正式确认前不占座、也不会作为腾出名额对外可约。',{class:'legend'}));
  if (!board.board.length) {
    root.append(paragraph('还没有登记停场或延时复场。在上方选择纸窗剪艺坊场次并填写场务确认的实际开课时间，' +
      '提交后会在邀请团组进场前列出每团完成剪纸后的可办范围与下一站。',{'data-empty-board':'1'}));
    return root;
  }
  for (const section of board.board) {
    const head = tag('h3',{},catalog.workshops[section.site].title + ' · ' + section.slot +
      '（课表 ' + minute(section.start) + '–' + minute(section.end) + '）');
    const commitment = section.mode === 'delay'
      ? paragraph('延时复场承诺：实际 ' + minute(section.delay.actualStart) + ' 开课、完整活动至 ' +
          minute(section.delay.actualEnd) + ' 结束 · 承诺版本 v' + section.delay.version,
        {'data-delay-committed':'1'})
      : paragraph('已按原时间恢复开放，按课表时刻核对接续' +
          (section.closure?.note ? ' · ' + section.closure.note : ''),
        {'data-resume-committed':'1'});
    root.append(tag('section',{class:'relay-section','data-delay-slot':section.slot,'data-mode':section.mode},
      head, commitment,
      ...section.groups.map(group => groupCard(group,catalog,write,open)),
    ));
  }
  return root;
}

function accessControls(rows,catalog,write) {
  const selection = select('处理场次','slot',rows.map(row=>[row.id,rowText(catalog,row)]));
  return form('登记场务状态',[
    selection, select('动作','access',[['close','临时停场'],['open','恢复开放']]),
    field('现场情况','note',{maxlength:160}),
  ],values=>{
    const row = rows.find(item=>item.id===values.slot);
    return write('venue',{
      role:'HOST',slot:row.id,expected:row.closure?.version ?? 0,
      closed:values.access==='close',note:values.note,
    },result=>result.slot + (result.closed?' 停场已登记':' 已恢复开放'));
  });
}

function impactControls(rows,catalog,read,open,report) {
  const result = tag('div',{'aria-live':'polite'});
  const choices = rows.map(row=>[
    row.id,catalog.workshops[row.site].title+' '+minute(row.start),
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

export async function show({catalog,selection,read,write,open,report,calendar}) {
  const board = await read('relay');
  const slotRows = calendar?.rows ?? [];
  const content = [
    tag('h2',{},'场务办理'),
    paragraph('先由场务确认剪艺坊实际可开课时间，再核对两个已到前站团组完成剪纸后的接续范围；' +
      '按时恢复且无需改约时，使用下方原有恢复开放入口即可。'),
    delayControls(slotRows,catalog,write),
    tag('h3',{},'延时复场接续板'),
    relayBoardNode(board,catalog,write,open),
    accessControls(slotRows,catalog,write),
    impactControls(slotRows,catalog,read,open,report),
    paragraph('选择预约查看场次、停场原因和实际到访。'),
    rows({orders:board.orders},catalog,id=>open('host',id)),
  ];
  if (selection.order) {
    const order = await read('order',{id:selection.order});
    content.push(...orderView(order,catalog,write,'HOST'));
  }
  return content;
}
