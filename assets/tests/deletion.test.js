import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {workflowFixture} from './workflow-fixture.js';
import {removeOrphans} from '../cloudflare/media.js';

async function fixture(){
  const {app,tables,storage}=workflowFixture(),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.on('listening',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,{method='GET',body,owner,admin,editor}={})=>{
    const r=await fetch(origin+path,{method,headers:{'Content-Type':'application/json',...(owner?{'x-owner-token':owner}:{}),...(editor?{'x-collaboration-token':editor}:{}),...(admin?{'x-admin-key':admin===true?'test-admin':admin}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  const ok=async(...args)=>{const r=await call(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body};
  const create=data=>ok('/api/inv',{method:'POST',body:{data:{names:'Арман & Айгерім',lang:'ru',dsg:0,...data}}});
  const order=i=>ok(`/api/inv/${i.id}/order`,{method:'POST',owner:i.tok,body:{version:i.version,contact:{name:'Клиент',phone:'+77001234567'}}});
  const publish=async i=>ok(`/api/admin/orders/${i.id}/publish`,{method:'POST',admin:true,body:{version:(await order(i)).version}});
  const music=async i=>(await ok('/api/upload-audio',{method:'POST',owner:i.tok,body:{inv:i.id,name:'song.wav',data:'data:audio/wav;base64,'+Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'),crypto.randomBytes(20)]).toString('base64')}})).url;
  const remove=(i,version,options={admin:true})=>call('/api/admin/orders/'+i.id,{method:'DELETE',body:{version},...options});
  return {app,call,ok,create,order,publish,music,remove,tables,storage,close:()=>new Promise(r=>server.close(r))};
}

test('only the organizer deletes an order and only its current version',async()=>{
  const f=await fixture();try{
    const i=await f.create(),draft=await f.remove(i,i.version);assert.equal(draft.status,404);
    const {version}=await f.order(i);
    for(const options of [{},{owner:i.tok},{admin:'wrong'}])assert.equal((await f.remove(i,version,options)).status,403);
    const stale=await f.remove(i,i.version);assert.equal(stale.status,409);assert.equal(stale.body.conflict,true);
    assert.equal((await f.remove(i)).status,409);
    assert.equal(f.tables.shq_invitations.length,1);
    assert.deepEqual((await f.remove(i,version)).body,{deleted:true,note:''});assert.equal(f.tables.shq_invitations.length,0);
  }finally{await f.close()}
});

test('answers, review, address and music leave with the invitation while others stay intact',async()=>{
  const f=await fixture();try{
    const i=await f.create(),shared=await f.music(i),replaced=await f.music(i),p=await f.publish(i);
    // Копия приглашения пользуется той же музыкой: этот файл должен остаться.
    const copy=await f.create({mus:shared}),other=await f.publish(copy);
    for(const id of [i.id,copy.id])await f.ok('/api/rsvp/'+id,{method:'POST',body:{name:'Гость',status:'yes',cnt:2,requestId:crypto.randomUUID()}});
    await f.ok(`/api/inv/${i.id}/guests`,{method:'POST',owner:i.tok,body:{names:['Асель','Данияр']}});
    await f.ok(`/api/inv/${i.id}/review`,{method:'POST',owner:i.tok,body:{name:'Айгерім',rating:5,text:'Спасибо',consent:true}});
    const detail=await f.ok('/api/admin/orders/'+i.id,{admin:true});assert.deepEqual(detail.guests,{total:3,answered:1});assert.equal(detail.review,'pending');

    assert.deepEqual((await f.remove(i,detail.version)).body,{deleted:true,note:''});
    for(const [name,rows]of Object.entries(f.tables))assert.equal(rows.filter(row=>row.inv===i.id||row.id===i.id).length,0,name);
    assert.equal(f.tables.shq_invitations.length,1);assert.equal(f.tables.shq_guests.length,1);
    assert.deepEqual([...f.storage].map(file=>shared.endsWith(file)),[true]);assert.ok(!f.storage.has(replaced.split('/shaqyru-audio/')[1]));

    for(const path of ['/api/i/'+i.id,'/i/'+i.id,p.guestPath])assert.equal((await f.call(path)).status,404,path);
    assert.equal((await f.call('/api/i/'+copy.id)).status,200);assert.equal((await f.call('/api/admin/orders/'+copy.id,{admin:true})).body.guestPath,other.guestPath);
    assert.equal((await f.remove(i,detail.version)).status,404);
  }finally{await f.close()}
});

test('the client deletes their own invitation at any stage, strangers and co-editors cannot',async()=>{
  const f=await fixture();try{
    const own=(i,version,options={owner:i.tok})=>f.call('/api/inv/'+i.id,{method:'DELETE',body:{version},...options});
    // Приглашение без заявки в кабинете не видно: удалить его может только сам клиент.
    const draft=await f.create();assert.deepEqual(await own(draft,draft.version),{status:200,body:{deleted:true}});assert.equal(f.tables.shq_invitations.length,0);

    const i=await f.create(),song=await f.music(i);await f.publish(i);
    await f.ok('/api/rsvp/'+i.id,{method:'POST',body:{name:'Гость',status:'yes',cnt:2,requestId:crypto.randomUUID()}});
    const before=await f.ok(`/api/inv/${i.id}/status`,{owner:i.tok}),editor=await f.ok(`/api/inv/${i.id}/collaborators`,{method:'POST',owner:i.tok,body:{version:before.version,role:'editor'}}),{version}=editor;
    for(const options of [{},{owner:'a'.repeat(48)},{editor:editor.token},{owner:editor.token},{admin:true}])assert.equal((await own(i,version,options)).status,403);
    for(const old of [before.version,undefined]){const stale=await own(i,old);assert.equal(stale.status,409);assert.equal(stale.body.conflict,true)}
    assert.equal(f.tables.shq_guests.length,1);assert.equal(f.storage.size,1);

    assert.deepEqual(await own(i,version),{status:200,body:{deleted:true}});
    for(const [name,rows]of Object.entries(f.tables))if(name!=='shq_deleted_orders')assert.equal(rows.filter(row=>row.inv===i.id||row.id===i.id).length,0,name);
    assert.equal(f.storage.size,0,song);assert.equal((await f.call('/api/i/'+i.id)).status,404);
    const again=await own(i,version);assert.equal(again.status,404);assert.equal(again.body.missing,true);
    // Организатор с открытой заявкой понимает, куда она делась.
    for(const [path,method]of [['','GET'],['/publish','POST'],['/quote','POST']]){const r=await f.call('/api/admin/orders/'+i.id+path,{method,admin:true,body:method==='GET'?undefined:{version,amount:5000}});assert.equal(r.status,404,path);assert.equal(r.body.error,'Клиент удалил эту заявку вместе с приглашением.',path)}
  }finally{await f.close()}
});

test('the organizer sees which order its client deleted, without the contacts, for 30 days',async()=>{
  const f=await fixture();try{
    const own=async i=>f.ok('/api/inv/'+i.id,{method:'DELETE',owner:i.tok,body:{version:(await f.ok(`/api/inv/${i.id}/status`,{owner:i.tok})).version}});
    const records=async()=>(await f.ok('/api/admin/deleted-orders',{admin:true})).items;
    // Черновик без заявки организатор не видел, а о своём удалении знает сам.
    await own(await f.create());const mine=await f.create();await f.remove(mine,(await f.order(mine)).version);assert.deepEqual(await records(),[]);

    const i=await f.create(),contact={name:'Айгерім',phone:'+7 700 123 45 67',email:'client@example.com'};
    const {version}=await f.ok(`/api/inv/${i.id}/order`,{method:'POST',owner:i.tok,body:{version:i.version,contact,note:'Перезвоните вечером'}});
    await f.ok(`/api/admin/orders/${i.id}/workflow`,{method:'POST',admin:true,body:{version,archived:true}});await own(i);
    const other=await f.create({names:''});await f.publish(other);await own(other);
    const [newest,{submittedAt,deletedAt,...record}]=await records();
    assert.deepEqual([newest.id,newest.names,newest.status],[other.id,'','published']);
    assert.deepEqual(record,{id:i.id,names:'Арман & Айгерім',client:'Айгерім',status:'submitted',archived:true,price:2490});
    assert.ok(Date.parse(submittedAt)<=Date.parse(deletedAt)&&Date.now()-Date.parse(deletedAt)<60000);
    assert.doesNotMatch(JSON.stringify(f.tables.shq_deleted_orders),/700|example\.com|Перезвоните/);

    for(const options of [{},{owner:i.tok},{admin:'wrong'}])for(const [path,method]of [['','GET'],['/'+i.id,'DELETE']])assert.equal((await f.call('/api/admin/deleted-orders'+path,{method,...options})).status,403);
    for(let n=0;n<2;n++)await f.ok('/api/admin/deleted-orders/'+i.id,{method:'DELETE',admin:true});
    assert.deepEqual((await records()).map(r=>r.id),[other.id]);
    assert.match((await f.call('/api/admin/orders/'+i.id,{admin:true})).body.error,/Возможно, клиент удалил/);

    const [kept]=f.tables.shq_deleted_orders,day=864e5;f.tables.shq_deleted_orders.push({...kept,id:'old',deleted_at:new Date(Date.now()-30*day-1000).toISOString()},{...kept,id:'recent',deleted_at:new Date(Date.now()-29*day).toISOString()});
    await f.app.locals.forgetDeletedOrders();assert.deepEqual(f.tables.shq_deleted_orders.map(r=>r.id),[other.id,'recent']);
  }finally{await f.close()}
});

test('without the table of deleted orders the client still deletes and the cabinet still opens',async()=>{
  const f=await fixture(),{error}=console,log=[];try{
    console.error=message=>log.push(message);f.tables.shq_deleted_orders=null;
    const i=await f.create(),{version}=await f.order(i);assert.deepEqual(await f.ok('/api/inv/'+i.id,{method:'DELETE',owner:i.tok,body:{version}}),{deleted:true});
    assert.equal(f.tables.shq_invitations.length,0);assert.equal(log.length,1);assert.match(log[0],/was not recorded/);
    assert.deepEqual(await f.ok('/api/admin/deleted-orders',{admin:true}),{items:[]});assert.match((await f.call('/api/admin/orders/'+i.id,{admin:true})).body.error,/Возможно, клиент удалил/);
    await f.app.locals.forgetDeletedOrders();
  }finally{console.error=error;await f.close()}
});

test('the owner of a deleted invitation learns that it is gone, a stranger does not',async()=>{
  const f=await fixture();try{
    const i=await f.create(),{version}=await f.order(i);await f.remove(i,version);
    const status=await f.call(`/api/inv/${i.id}/status`,{owner:i.tok});assert.equal(status.status,404);assert.equal(status.body.missing,true);assert.match(status.body.error,/больше нет на сервере/);
    assert.equal((await f.call('/api/inv/'+i.id,{method:'PUT',owner:i.tok,body:{version,data:{names:'Правка'}}})).body.missing,true);
    assert.equal((await f.call(`/api/inv/${i.id}/status`)).status,403);
    const mine=await f.create(),foreign=await f.call(`/api/inv/${mine.id}/status`,{owner:'a'.repeat(48)});assert.equal(foreign.status,403);assert.equal(foreign.body.missing,undefined);
  }finally{await f.close()}
});

test('a storage failure is reported but does not bring the invitation back',async()=>{
  const f=await fixture(),{error}=console;try{
    console.error=()=>{};f.storage.delete=()=>{throw new Error('storage is down')};
    const i=await f.create();await f.music(i);const {version}=await f.order(i),r=await f.remove(i,version);
    assert.equal(r.status,200);assert.equal(r.body.deleted,true);assert.match(r.body.note,/музыка осталась/);assert.equal(f.tables.shq_invitations.length,0);
  }finally{console.error=error;await f.close()}
});

test('on Cloudflare a file that could not be deleted stays listed for the next attempt',async()=>{
  const photo='a'.repeat(64)+'.jpg',song='b'.repeat(32)+'_'+'c'.repeat(16)+'.mp3',log=[],cleared=[],{error}=console;
  const DB={prepare:sql=>({sql,bind:(...binds)=>({sql,binds})}),batch:async list=>{if(list[0].binds)cleared.push(...list.map(q=>JSON.parse(q.binds[0])));return [{},{results:[photo,song,'просто текст'].map(file=>({file}))}]}};
  const MEDIA={delete:async key=>{log.push(key);if(key==='file/'+song)throw new Error('KV delete() limit exceeded for the day.')}};
  try{
    console.error=message=>log.push(message);
    assert.equal(await removeOrphans({DB,MEDIA}),false);
    assert.deepEqual(log.slice(0,2),['file/'+photo,'file/'+song]);assert.match(log[2],/limit exceeded/);
    for(const files of cleared)assert.deepEqual(files,[photo,'просто текст']);assert.equal(cleared.length,2);
    assert.equal(await removeOrphans({DB:{prepare:DB.prepare,batch:async()=>{throw new Error('no such table')}},MEDIA}),false);
  }finally{console.error=error}
});
