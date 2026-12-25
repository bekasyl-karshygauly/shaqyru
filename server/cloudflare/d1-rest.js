// Сервер обращается к базе запросами в формате Supabase REST. Этот модуль
// выполняет используемое подмножество запросов в Cloudflare D1, поэтому правила
// заказов, доступа и версий остаются общими для обоих вариантов размещения.
// Неизвестная таблица, поле или фильтр отклоняется, а не игнорируется.
import {storeMedia} from './media.js';

const T={
  shq_invitations:{cols:'id edit_token data price paid paid_tier created',json:['data'],bool:['paid']},
  shq_guests:{cols:'code inv name status cnt note created updated details',json:['details'],bool:[]},
  shq_payments:{cols:'id inv amount tier provider_id checkout_url status created confirmed_at',json:[],bool:[]},
  shq_invitation_slugs:{cols:'inv slug created_at',json:[],bool:[]},
  shq_services:{cols:'id name_ru name_kz price enabled position version',json:[],bool:['enabled']},
  shq_reviews:{cols:'inv name rating text status version created_at published_at',json:[],bool:[]},
  shq_order_notifications:{cols:'id inv revision channel kind payload status attempts available_at locked_until lease provider_id last_error created_at sent_at',json:['payload'],bool:[]},
  shq_client_notifications:{cols:'id inv revision channel order_status recipient consented_at status attempts available_at locked_until lease provider_id last_error created_at sent_at',json:[],bool:[]},
  shq_deleted_orders:{cols:'id names client status archived price submitted_at deleted_at',json:[],bool:['archived']},
};
for(const t of Object.values(T))t.cols=new Set(t.cols.split(' '));
const bad=message=>Object.assign(new Error(message),{status:400});
const now=(shift=0)=>new Date(Date.now()+shift).toISOString();
const OPS={eq:'=',neq:'<>',lt:'<'};

// "data->_order->>status" → SQL и способ чтения значения.
function column(table,key){
  const parts=key.split(/(->>?)/),name=parts[0];
  if(!table.cols.has(name))throw bad('Unknown column '+name);
  if(parts.length===1)return {sql:`"${name}"`,json:table.json.includes(name),bool:table.bool.includes(name),name};
  const path=parts.slice(1).filter((_,i)=>i%2),last=parts.at(-2);
  if(!table.json.includes(name)||path.some(p=>!/^[A-Za-z_]\w*$/.test(p)))throw bad('Bad JSON path '+key);
  const literal=`'$${path.map(p=>`."${p}"`).join('')}'`;
  return last==='->>'?{sql:`json_extract("${name}",${literal})`,text:true}:{sql:`("${name}" -> ${literal})`,json:true};
}
function where(table,params,binds){
  const parts=[];
  for(const [key,filter]of params){
    if(['select','order','limit','offset','on_conflict'].includes(key))continue;
    const c=column(table,key),m=/^(eq|neq|lt)\.([\s\S]*)$/.exec(filter);
    if(filter==='is.null'||filter==='not.is.null')parts.push(`${c.text||!c.json?c.sql:`nullif(${c.sql},'null')`} IS ${filter==='is.null'?'':'NOT '}NULL`);
    else if(m){binds.push(c.bool?(m[2]==='true'?1:0):m[2]);parts.push(`${c.sql} ${OPS[m[1]]} ?${binds.length}`)}
    else throw bad('Unsupported filter '+key);
  }
  return parts.length?' WHERE '+parts.join(' AND '):'';
}
function selection(table,select){
  if(!select||select==='*')return [...table.cols].map(name=>({...column(table,name),as:name}));
  return select.split(',').map(part=>{const i=part.indexOf(':'),key=i<0?part:part.slice(i+1),as=i<0?part:part.slice(0,i);if(!/^\w+$/.test(as))throw bad('Bad alias');return {...column(table,key),as}});
}
function integer(value){if(!/^\d{1,9}$/.test(value))throw bad('Bad range');return Number(value)}
const read=(row,fields)=>Object.fromEntries(fields.map(f=>{const v=row[f.as];return [f.as,v===null||v===undefined?null:f.json?JSON.parse(v):f.bool?!!v:f.text?String(v):v]}));

export function createD1Rest({DB,MEDIA}){
  const all=async(sql,...binds)=>(await DB.prepare(sql).bind(...binds).all()).results;
  const rows=(result,fields)=>result.map(r=>read(r,fields));
  async function encode(name,table,body){
    const out={};
    for(const [key,value]of Object.entries(body)){
      if(!table.cols.has(key))throw bad('Unknown column '+key);
      const v=name==='shq_invitations'&&key==='data'?await storeMedia({DB,MEDIA},value):value;
      out[key]=v===null||v===undefined?null:table.json.includes(key)?JSON.stringify(v):typeof v==='boolean'?Number(v):v;
    }
    if(!Object.keys(out).length)throw bad('Empty body');return out;
  }

  const rpc={
    async shq_allocate_invitation_slug({p_inv,p_base}){
      if(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p_base||'')||p_base.length<3||p_base.length>54)throw bad('Invalid invitation slug');
      const existing=async()=>(await all('SELECT slug FROM shq_invitation_slugs WHERE inv=?1',p_inv))[0]?.slug;
      let slug=await existing();
      for(let attempt=0;!slug&&attempt<8;attempt++){
        const taken=new Set((await all("SELECT slug FROM shq_invitation_slugs WHERE slug=?1 OR slug LIKE ?1||'-%'",p_base)).map(r=>r.slug));
        let candidate=p_base,n=2;while(taken.has(candidate))candidate=p_base+'-'+n++;
        // Уникальные ключи решают гонку: проигравший запрос перечитает адреса.
        await all('INSERT OR IGNORE INTO shq_invitation_slugs(inv,slug) VALUES(?1,?2)',p_inv,candidate);
        slug=await existing();
      }
      if(!slug)throw new Error('Slug allocation exhausted');return slug;
    },
    async shq_order_statistics(){
      const order="json_extract(data,'$._order.";
      const [totals,states,designs]=await DB.batch([
        DB.prepare(`SELECT count(*) total,count(${order}publishedAt')) published,count(${order}archivedAt')) archived,coalesce(sum(CASE WHEN typeof(${order}approval.price'))='integer' THEN ${order}approval.price') END),0) agreed_amount FROM shq_invitations WHERE json_extract(data,'$._order') IS NOT NULL`),
        DB.prepare(`SELECT ${order}status') state,count(*) count FROM shq_invitations WHERE json_extract(data,'$._order') IS NOT NULL GROUP BY 1`),
        DB.prepare(`SELECT cast(coalesce(json_extract(data,'$.dsg'),0) AS TEXT) design,count(*) count FROM shq_invitations WHERE json_extract(data,'$._order') IS NOT NULL GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 5`),
      ]);
      return [{...totals.results[0],by_status:Object.fromEntries(states.results.map(r=>[r.state,r.count])),designs:designs.results}];
    },
    async shq_claim_order_notifications({p_channels,p_limit=4,p_rsvp_whatsapp=false}){
      return claim('shq_order_notifications',p_limit,"AND channel IN (SELECT value FROM json_each(?4)) AND (kind<>'rsvp' OR channel<>'whatsapp' OR ?5)",[JSON.stringify(p_channels),p_rsvp_whatsapp?1:0]);
    },
    async shq_claim_client_notifications({p_limit=4}){
      await all("UPDATE shq_client_notifications SET status='skipped',last_error='EVENT_EXPIRED' WHERE status IN ('pending','retry') AND created_at<?1",now(-7*864e5));
      return claim('shq_client_notifications',p_limit,'',[]);
    },
  };
  // Один UPDATE выполняется в D1 атомарно, поэтому два процесса не получат одно задание.
  async function claim(name,limit,extra,binds){
    const t=now();
    await all(`UPDATE ${name} SET status='failed',last_error='LEASE_EXPIRED',lease=NULL,locked_until=NULL WHERE status='processing' AND locked_until<?1 AND attempts>=6`,t);
    const result=await all(`UPDATE ${name} SET status='processing',attempts=attempts+1,lease=lower(hex(randomblob(16))),locked_until=?2 WHERE id IN (SELECT id FROM ${name} WHERE attempts<6 AND ((status IN ('pending','retry') AND available_at<=?1) OR (status='processing' AND locked_until<?1)) ${extra} ORDER BY available_at,id LIMIT ?3) RETURNING *`,t,now(3e5),Math.max(1,Math.min(limit,10)),...binds);
    return rows(result,selection(T[name],'*'));
  }

  async function query(path,{method,body,prefer}){
    const url=new URL(path,'https://d1.internal'),name=url.pathname.replace('/rest/v1/','');
    if(name.startsWith('rpc/')){const fn=rpc[name.slice(4)];if(!Object.hasOwn(rpc,name.slice(4)))throw bad('Unknown function');return fn(body||{})}
    if(!Object.hasOwn(T,name))throw Object.assign(new Error('Unknown table '+name),{status:404});
    const table=T[name],q=url.searchParams,binds=[],returning=prefer.includes('return=representation');
    const fields=selection(table,q.get('select')),list=fields.map(f=>`${f.sql} AS "${f.as}"`).join(',');
    if(method==='GET'){
      let sql=`SELECT ${list} FROM ${name}${where(table,q,binds)}`;
      if(q.has('order'))sql+=' ORDER BY '+q.get('order').split(',').map(p=>{const [key,dir='asc']=p.split('.');if(!['asc','desc'].includes(dir))throw bad('Bad order');return column(table,key).sql+' '+dir}).join(',');
      if(q.has('limit')||q.has('offset'))sql+=` LIMIT ${q.has('limit')?integer(q.get('limit')):-1} OFFSET ${integer(q.get('offset')||'0')}`;
      return rows(await all(sql,...binds),fields);
    }
    if(method==='PATCH'){
      const values=await encode(name,table,body);
      const set=Object.entries(values).map(([key,v])=>{binds.push(v);return `"${key}"=?${binds.length}`}).join(','),filter=where(table,q,binds);
      if(!filter)throw bad('Refusing to update every row');
      const result=await all(`UPDATE ${name} SET ${set}${filter} RETURNING ${list}`,...binds);
      return returning?rows(result,fields):null;
    }
    if(method==='DELETE'){
      const filter=where(table,q,binds);if(!filter)throw bad('Refusing to delete every row');
      const result=await all(`DELETE FROM ${name}${filter} RETURNING ${list}`,...binds);
      return returning?rows(result,fields):null;
    }
    if(method==='POST'){
      const items=[];for(const item of Array.isArray(body)?body:[body])items.push(await encode(name,table,item));
      const keys=Object.keys(items[0]);
      // Одна привязка на весь список: у D1 ограничено число параметров запроса.
      let sql=`INSERT INTO ${name}(${keys.map(k=>`"${k}"`)}) SELECT ${keys.map(k=>`json_extract(value,'$."${k}"')`)} FROM json_each(?1) WHERE true`;
      if(items.length===1){sql=`INSERT INTO ${name}(${keys.map(k=>`"${k}"`)}) VALUES(${keys.map((_,i)=>'?'+(i+1))})`;binds.push(...Object.values(items[0]))}else binds.push(JSON.stringify(items));
      const target=q.get('on_conflict');
      if(target){
        const on=target.split(',').map(k=>column(table,k).sql).join(',');
        if(prefer.includes('merge-duplicates'))sql+=` ON CONFLICT(${on}) DO UPDATE SET ${keys.map(k=>`"${k}"=excluded."${k}"`)}`;
        else if(prefer.includes('ignore-duplicates'))sql+=` ON CONFLICT(${on}) DO NOTHING`;
      }
      const result=await all(sql+` RETURNING ${list}`,...binds);
      return returning?rows(result,fields):null;
    }
    throw bad('Unsupported method');
  }

  return async(url,{method='GET',headers={},body}={})=>{
    try{const result=await query(url,{method,prefer:headers.Prefer||'',body:body===undefined?undefined:JSON.parse(body)});return result===null?new Response(null,{status:204}):Response.json(result)}
    catch(e){
      const status=e.status||(/UNIQUE constraint/.test(e.message)?409:500);
      console.error(`Database request failed: ${method} ${new URL(url,'https://d1.internal').pathname} (${status}) ${String(e.message).slice(0,200)}`);
      return Response.json({error:'database'},{status});
    }
  };
}
