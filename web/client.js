export async function request(name, args, settings) {
  const query = new URLSearchParams(Object.entries(args ?? {}).filter(([,value]) => value != null && value !== ''));
  const response = await fetch('/api/' + name + (query.size ? '?' + query : ''),settings);
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.message),{code:body.code,status:response.status});
  return body;
}

export function post(name, values, {signal,mutation=false} = {}) {
  const payload = mutation ? {request:'WEB-'+crypto.randomUUID().toUpperCase(),...values} : values;
  const settings = {
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal,
  };
  return request(name,null,settings).catch(error => {
    if (mutation && error instanceof TypeError) return request(name,null,settings);
    throw error;
  });
}
