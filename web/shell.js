import { options,paragraph,tag,minute,fold,table } from './elements.js';
import { request,post } from './client.js';

const views = {
  plan:() => import('./plan.js'),
  desk:() => import('./desk.js'),
  host:() => import('./host.js'),
  audit:() => import('./audit.js'),
  street:() => import('./street.js'),
};
const scope = document.querySelector('#selection');
const summary = document.querySelector('#calendar');
const work = document.querySelector('#work');
const nav = document.querySelector('#paths');
const status = document.querySelector('#status');
let controller;
let state;
let catalog;
let writing = false;

function announce(text,error=false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function pick() {
  const values = Object.fromEntries(new FormData(scope));
  state = {...state,day:values.day,site:values.site,order:null};
  announce('');
  void refresh();
}

function setView(tab,order=null) {
  state = {...state,tab,order};
  announce('');
  void refresh();
}

function renderCalendar(data) {
  const workshops = Object.entries(catalog.workshops).filter(([key]) => !state.site || state.site === key);
  const list = tag('div',{class:'calendar-grid'},workshops.map(([key,row]) => {
    const offers = data.rows.filter(item => item.site === key);
    const next = offers.find(item => !item.closure?.closed && item.free > 0);
    return tag('article',{},
      tag('h3',{},row.title),
      paragraph(row.topic + ' · ' + row.district),
      next ? paragraph('首个可约场次 ' + minute(next.start) + ' · 余 ' + next.free + ' 位') :
        paragraph('当前没有可约场次'),
    );
  }));
  const details = fold('查看时段及余额',table('场次余额',['场次','时段','已预约','可约','场务'],
    data.rows.map(item => [item.id,minute(item.start)+'–'+minute(item.end),item.booked,
      item.closure?.closed ? 0 : item.free,item.closure?.closed ? item.closure.note : '开放'])));
  summary.replaceChildren(paragraph('开放 ' + data.totals.open + ' 场 · 当前可预约 ' + data.totals.free + ' 位',
    {'data-open':data.totals.open}),list,details);
  summary.setAttribute('aria-busy','false');
  performance.mark('calendar:visible');
}

async function refresh() {
  controller?.abort();
  const current = controller = new AbortController();
  const {signal} = current;
  const selection = state;
  const live = () => controller === current;
  const read = (name,args = {}) => request(name,{day:selection.day,...args},{signal});
  const probe = (name,values) => post(name,values,{signal});
  const report = error => {
    if (live() && error.name !== 'AbortError') announce(error.message,true);
  };
  const write = async (name,values,resultText,after) => {
    if (!live() || writing) return false;
    writing = true;
    try {
      const receipt = await post(name,values,{mutation:true});
      if (live()) {
        if (after) after(receipt.value);
        announce(resultText(receipt.value));
      }
      void refresh();
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      writing = false;
    }
  };
  summary.setAttribute('aria-busy','true');
  work.replaceChildren();
  work.removeAttribute('data-tab');
  for (const element of nav.querySelectorAll('button')) {
    element.setAttribute('aria-current',String(element.dataset.tab === selection.tab));
  }
  try {
    const [overview, view] = await Promise.all([
      read('calendar',{site:selection.site}),
      selection.tab ? views[selection.tab]() : null,
    ]);
    if (!live()) return;
    renderCalendar(overview);
    if (!view) return;
    const output = await view.show({
      catalog,selection,read,write,probe,report,open:setView,calendar:overview,
      book:id => { state={...state,tab:'desk',order:id}; },
    });
    if (!live()) return;
    work.replaceChildren(...output);
    work.dataset.tab = selection.tab;
    performance.mark(selection.tab + ':visible');
  } catch (error) {
    if (live()) summary.setAttribute('aria-busy','false');
    report(error);
  }
}

try {
  catalog = await request('catalog');
  scope.elements.day.append(...options(catalog.days.map(day=>[day,day])));
  scope.elements.site.append(...options([['','全部工坊'],...Object.entries(catalog.workshops).map(([id,row])=>[id,row.title])]));
  state = { day:catalog.defaultDay,site:'',tab:null,order:null };
  scope.addEventListener('submit',event => { event.preventDefault(); pick(); });
  nav.addEventListener('click',event => {
    const tab = event.target.closest('button')?.dataset.tab;
    if (tab) setView(tab);
  });
  void refresh();
} catch (error) {
  summary.setAttribute('aria-busy','false');
  announce(error.message,true);
}
