import { button,eventNames,field,fold,form,minute,paragraph,select,stages,table,tag,timeValue } from './elements.js';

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
    const grant = info.grants?.[next.id]?.status === 'active' ? info.grants[next.id] : null;
    const defaultMinute = grant ? grant.start : next.start;
    if (grant) {
      content.push(paragraph('展馆已确认额外接待 ' + minute(grant.start) + '–' + minute(grant.end) +
        '，到访时间按该窗口登记',{'data-grant-window':next.id,class:'grant-line'}));
    }
    content.push(paragraph('待登记 ' + catalog.workshops[next.site].title + ' · ' + next.id));
    content.push(form('登记到访',[
      field('到访时间','minute',{type:'time',value:minute(defaultMinute)}),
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

function issueText(issues) {
  return issues.map(issue => issue.slot + ' · ' +
    (issue.reason === 'walk' ? '步行接驳不足 ' + issue.minutes + ' 分钟'
      : issue.reason === 'deadline' ? '超过最晚结束时间'
        : issue.reason === 'capacity' ? '名额不足' : '场次停场')).join('；');
}

// 领队侧的延时接续面板：先核对替补衔接（预览+凭证），确认后才正式改约。
export function adjustmentPanel(order,card,catalog,{probe,write,report}) {
  const wrap = tag('section',{class:'adjust-panel','data-adjust-panel':order.id,'data-card-verdict':card.verdict},
    tag('h3',{},'延时接续 · 领队核对与确认'));

  const latestCommitment = [...order.events].reverse()
    .find(event => event.type === 'rebooked' || event.type === 'extra');
  if (latestCommitment?.type === 'rebooked') {
    wrap.append(paragraph('本次实际确认的承诺：正式改约至 ' + latestCommitment.slots.join('、') +
      '；原场次 ' + latestCommitment.old.join('、') + ' 的接待资格已随改约失效，真正放出的席位已重新可约。',
      {'data-commitment':'rebooked',class:'commit-banner'}));
  } else if (latestCommitment?.type === 'extra' && order.grants?.[latestCommitment.slot]?.status === 'active') {
    wrap.append(paragraph('本次实际确认的承诺：展馆额外接待 ' +
      minute(latestCommitment.start) + '–' + minute(latestCommitment.end) + '，沿用原回执 ' +
      latestCommitment.slot + '。',{'data-commitment':'extra',class:'commit-banner'}));
  }

  const cont = card.continuation;
  if (card.verdict === 'original') {
    wrap.append(paragraph('按场务当前承诺，原下一站 ' + card.next.id +
      ' 仍能接上（到达余量 ' + cont.slack + ' 分钟），继续按原约办理即可。',
      {'data-adjust-state':'original',class:'verdict-ok'}));
  } else {
    wrap.append(paragraph('按复场后的时刻与本团步速，原下一站 ' + card.next.id +
      ' 已赶不上（余量 ' + cont.slack + ' 分钟）。可以先完成剪纸；下面核对替补场次，' +
      '只有领队点击确认后才正式改约，核对中的席位不会被腾出或出售。',
      {'data-adjust-state':'need',class:'verdict-bad'}));
  }

  if (card.extra?.grant?.status === 'active') {
    wrap.append(paragraph('场务已确认 ' + card.extra.slot + ' 额外接待 ' +
      minute(card.extra.grant.start) + '–' + minute(card.extra.grant.end) +
      '：保留该加时即可沿用原回执继续；若改约到另一场，该加时承诺随正式改约失效。',
      {'data-guide-grant':'active'}));
  }

  const result = tag('div',{'aria-live':'polite','data-check-result':''});
  if (card.backups.length) {
    const options = card.backups.map(path => {
      const leg = path.leg;
      return [path.id, path.id + ' ' + minute(leg.start) + '–' + minute(leg.end) +
        ' · ' + minute(leg.arrive) + ' 到 · 余' + leg.slack + ' · 位' + leg.free];
    });
    const choiceLabel = select('替补下游场次','backupChoice',options);
    const choiceEl = choiceLabel.querySelector('select');
    const checkBtn = button('核对替补衔接',null,{type:'button','data-check-button':''});
    checkBtn.addEventListener('click',async ()=>{
      checkBtn.disabled = true;
      result.dataset.check = 'pending';
      result.replaceChildren(paragraph('正在从复场后的本站时刻核对衔接…'));
      try {
        const plan = await probe('relay-check',{id:order.id,from:card.delaySlot,slots:[choiceEl.value]});
        result.dataset.check = plan.feasible ? 'ok' : 'bad';
        const chosenBackup = card.backups.find(path => path.id === choiceEl.value);
        const route = table('替补衔接明细',['替补场次','本站离开','到达','步行','开场','余量','当前余位'],
          plan.route.map(leg => [
            leg.slot, minute(leg.departed), minute(leg.arrive), leg.walk + ' 分钟',
            minute(leg.start), leg.slack + ' 分钟',
            (chosenBackup?.leg?.free ?? '—') + (chosenBackup ? ' 位' : ''),
          ]));
        const verdict = plan.feasible
          ? paragraph('接得上，且能按原定活动顺序、名额和最晚结束时间走完全程；确认后原场次席位立即释放。',
            {class:'verdict-ok','data-check-verdict':'ok'})
          : paragraph('这段替补安排仍有问题：' + issueText(plan.issues),
            {class:'verdict-bad','data-check-verdict':'bad'});
        result.replaceChildren(verdict,route);
        if (plan.feasible) {
          const confirmBtn = button('确认正式改约',null,{type:'button','data-confirm-rebook':plan.token});
          confirmBtn.addEventListener('click',async ()=>{
            confirmBtn.disabled = true;
            const ok = await write('rebook',{
              role:'GUIDE', id:order.id, expected:order.version, from:card.delaySlot,
              slots:[plan.slots[0]], token:plan.token, note:'领队核对衔接后确认改约',
            },value=>'已正式改约 ' + value.id + '：' + value.slots.map(slot=>slot.id).join(' → '));
            if (!ok) confirmBtn.disabled = false;
          });
          result.append(confirmBtn);
        }
      } catch (error) {
        result.dataset.check = 'error';
        result.replaceChildren();
        report(error);
      } finally {
        checkBtn.disabled = false;
      }
    });
    wrap.append(tag('div',{class:'line'},choiceLabel,checkBtn),result);
  } else if (card.verdict !== 'original') {
    wrap.append(paragraph('当前没有同时满足接驳、名额与最晚结束的替补场次，请场务核对加时或等待新的场次承诺。',
      {'data-no-backup':'1'}));
  }
  return wrap;
}
