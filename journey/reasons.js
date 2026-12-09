import { inspect } from './compose.js';

export function explain(state, visit, slots) {
  const plan = inspect(state,visit,slots);
  const outcomes = plan.chosen.map((slot,index)=>{
    const step = plan.route[index];
    const messages = plan.issues.filter(issue=>issue.slot===slot.id);
    const type = messages.length ? messages.map(item=>item.reason) : ['ready'];
    return {slot:slot.id,site:slot.site,type,arrival:step.arrive,slack:step.slack,available:slot.free};
  });
  return {...plan, outcomes};
}
