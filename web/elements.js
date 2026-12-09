export const stages = {
  reserved:'已预约', blocked:'需处理停场', visiting:'到访中', done:'全部已登记', cancelled:'已取消',
};
export const eventNames = {booked:'预约生效',cancelled:'取消',admitted:'站点到访',extra:'展馆加时接待',rebooked:'正式改约'};

export function tag(name,attributes,...children) {
  const node = document.createElement(name);
  for (const [key,value] of Object.entries(attributes ?? {})) {
    if (value !== null && value !== undefined) node.setAttribute(key,String(value));
  }
  node.append(...children.flat().filter(item => item !== undefined && item !== null));
  return node;
}

export function paragraph(text,attrs) {
  return tag('p',attrs,text);
}

export function button(text,call,attrs) {
  const element = tag('button',{type:'button',...attrs},text);
  if (call) element.addEventListener('click',call);
  return element;
}

export function options(items) {
  return items.map(([value,label]) => tag('option',{value},label));
}

export function select(label,name,items) {
  return tag('label',{},label,tag('select',{name},options(items)));
}

export function field(label,name,attrs) {
  return tag('label',{},label,tag('input',{name,required:'',...attrs}));
}

export function form(label,controls,submit) {
  const action = button(label,null,{type:'submit'});
  const form = tag('form',{class:'job'},tag('div',{class:'line'},controls,action));
  form.addEventListener('submit',async event => {
    event.preventDefault();
    action.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(form)));
    } finally {
      action.disabled = false;
    }
  });
  return form;
}

export function table(label,heading,rows) {
  const head = tag('thead',{},tag('tr',{},heading.map(value => tag('th',{scope:'col'},value))));
  const body = tag('tbody',{},rows.map(row => tag('tr',{},row.map(value => tag('td',{},value ?? '—')))));
  return tag('div',{class:'scroll',tabindex:'0',role:'region','aria-label':label},tag('table',{},head,body));
}

export function fold(title,node) {
  return tag('details',{},tag('summary',{},title),node);
}

export function minute(value) {
  return String(Math.floor(value / 60)).padStart(2,'0') + ':' + String(value % 60).padStart(2,'0');
}

export function timeValue(value) {
  if (!/^\d\d:\d\d$/.test(value)) throw new Error('请选择有效的时刻');
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}
