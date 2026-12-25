// Только для локальных проверок (wrangler dev). Не публикуется: wrangler.jsonc
// указывает на worker.js, в котором нет маршрутов /__test/.
import {env} from 'cloudflare:workers';
import worker from './worker.js';
export default {...worker,async fetch(request,bindings,context){
  const {pathname}=new URL(request.url);
  if(pathname==='/__test/reset'){
    await env.DB.batch([env.DB.prepare('DELETE FROM shq_invitations'),env.DB.prepare('DELETE FROM shq_invitation_files'),env.DB.prepare("UPDATE shq_services SET enabled=1,price=CASE id WHEN 'urgent' THEN 1500 WHEN 'text' THEN 1000 ELSE 2000 END")]);
    return Response.json({ok:true});
  }
  if(pathname==='/__test/schedule'){await worker.scheduled();return Response.json({ok:true})}
  if(pathname==='/__test/sql'){const {sql,binds=[]}=await request.json();return Response.json((await env.DB.prepare(sql).bind(...binds).all()).results)}
  return worker.fetch(request,bindings,context);
}};
