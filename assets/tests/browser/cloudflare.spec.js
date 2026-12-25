// Проверяет слой Cloudflare (D1, KV, очередь) через HTTP локального wrangler dev.
// Запуск: npm run test:cloudflare. Рабочая база не используется.
import {test,expect} from '@playwright/test';
import crypto from 'node:crypto';
const adminKey={'x-admin-key':'test-admin'};
const jpeg=size=>Buffer.concat([Buffer.from([255,216,255,224]),crypto.randomBytes(size)]);
const image=size=>'data:image/jpeg;base64,'+jpeg(size).toString('base64');
const bytesOf=photo=>Buffer.from(photo.split(',')[1],'base64');
const file=async url=>(await request.get(url)).body();
const upload=(data,type,{query='',headers={}}={})=>request.post('/api/media'+query,{headers:{'content-type':type,...headers},data});
let request;
test.beforeEach(async({request:r})=>{request=r;await r.post('/__test/reset')});
const sql=async(query,...binds)=>(await request.post('/__test/sql',{data:{sql:query,binds}})).json();
async function json(response,status=200){const body=await response.json();expect(response.status(),JSON.stringify(body).slice(0,300)).toBe(status);return body}
async function create(data={}){const j=await json(await request.post('/api/inv',{data:{data:{names:'Арман & Айгерім',lang:'ru',dsg:0,...data}}}));return {...j,headers:{'x-owner-token':j.tok}}}
async function publish(i){
  const o=await json(await request.post(`/api/inv/${i.id}/order`,{headers:i.headers,data:{version:i.version,contact:{name:'Тест',phone:'+77001234567'}}}));
  return json(await request.post(`/api/admin/orders/${i.id}/publish`,{headers:adminKey,data:{version:o.version}}));
}

test('photos above the D1 row limit survive saving, reading and approval copies',async()=>{
  const photo=image(1_500_000),story=[{src:image(900_000)},{src:photo}],i=await create({photo,story});
  const status=await json(await request.get(`/api/inv/${i.id}/status`,{headers:i.headers}));
  expect(status.data.photo).toMatch(/^\/uploads\/[a-f0-9]{64}\.jpg$/);expect(status.data.story[1].src).toBe(status.data.photo);
  expect((await file(status.data.photo)).equals(bytesOf(photo))).toBe(true);expect((await file(status.data.story[0].src)).equals(bytesOf(story[0].src))).toBe(true);
  const [row]=await sql('SELECT length(data) size FROM shq_invitations WHERE id=?1',i.id);expect(row.size).toBeLessThan(20000);
  expect((await sql('SELECT count(*) n FROM shq_media'))[0].n).toBeGreaterThanOrEqual(2);
  const o=await json(await request.post(`/api/inv/${i.id}/order`,{headers:i.headers,data:{version:i.version,contact:{name:'Тест',phone:'+77001234567'}}}));
  const q=await json(await request.post(`/api/admin/orders/${i.id}/quote`,{headers:adminKey,data:{version:o.version,amount:5000}}));
  const a=await json(await request.post(`/api/inv/${i.id}/order/accept`,{headers:i.headers,data:{version:q.version,quoteId:q.order.quote.id}}));expect(a.order.approval.current).toBe(true);
  const agreed=await json(await request.get(`/api/inv/${i.id}/order/agreement`,{headers:i.headers}));expect(agreed.data.photo).toBe(status.data.photo);
});

test('files are uploaded separately so an invitation with photos stays small',async()=>{
  const photo=jpeg(1_500_000),{url}=await json(await upload(photo,'image/jpeg'));expect((await json(await upload(photo,'image/jpeg'))).url).toBe(url);
  const got=await request.get(url);expect(got.headers()['content-type']).toBe('image/jpeg');expect(got.headers()['x-content-type-options']).toBe('nosniff');expect((await got.body()).equals(photo)).toBe(true);
  const i=await create({photo:url,introPhoto:url,story:[{src:url}]}),read=await request.get(`/api/inv/${i.id}/status`,{headers:i.headers});
  expect((await read.json()).data).toMatchObject({photo:url,introPhoto:url,story:[{src:url}]});expect((await read.body()).length).toBeLessThan(5000);
  expect((await request.get('/uploads/'+'a'.repeat(64)+'.jpg')).status()).toBe(404);
});

test('uploads accept only real photos and music of the owner',async()=>{
  await json(await upload('<svg xmlns="http://www.w3.org/2000/svg"/>','image/svg+xml'),400);await json(await upload('<script>1</script>','image/jpeg'),400);await json(await upload('x','text/html'),415);
  await json(await upload(jpeg(11*1024*1024),'image/jpeg'),413);
  const i=await create(),other=await create(),wav=Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'),crypto.randomBytes(100_000)]),query='?inv='+i.id;
  await json(await upload(wav,'audio/wav',{query}),403);await json(await upload(wav,'audio/wav',{query,headers:other.headers}),403);await json(await upload(Buffer.from('not music'),'audio/mpeg',{query,headers:i.headers}),400);
  const {url}=await json(await upload(wav,'audio/wav',{query,headers:i.headers}));expect((await file(url)).equals(wav)).toBe(true);
});

test('the editor sends photos as files and keeps undo history',async({page})=>{
  const saved=[];page.on('request',r=>{if(r.method()!=='GET'&&/\/api\/inv/.test(r.url()))saved.push(r.postData()||'')});
  await page.goto('/create?lang=ru');await page.getByRole('tab').nth(3).click();await page.locator('#photo').setInputFiles('public/covers/wedding.jpg');await page.locator('#photo-apply').click();await expect(page.locator('#photo-feedback')).toContainText('Фото добавлено');
  await page.locator('#buy').click();await page.locator('#order-name').fill('Клиент');await page.locator('#order-email').fill('client@example.com');await page.locator('#order-submit').click();await expect(page.locator('#client-workflow-status')).toContainText('Новая заявка');
  const photo=await page.evaluate(()=>JSON.parse(localStorage.getItem('shq')).photo);expect(photo).toMatch(/^\/uploads\/[a-f0-9]{64}\.jpg$/);expect(saved.length).toBeGreaterThan(0);expect(saved.join()).not.toContain('data:image');
  await page.keyboard.press('Escape');await page.reload();await expect(page.locator('#history-undo')).toBeEnabled();await expect(page.locator(`img[src="${photo}"]`).first()).toBeAttached();
});

test('a client cannot insert a reference to stored media',async()=>{
  const i=await create({names:{$media:'a'.repeat(64)},photo:{$media:'a'.repeat(64)}});
  const s=await json(await request.get(`/api/inv/${i.id}/status`,{headers:i.headers}));expect(s.data.photo).toBe('');expect(s.data.names).toBe('[object Object]');
});

test('concurrent saves keep exactly one winner',async()=>{
  const i=await create();
  const results=await Promise.all([1,2,3,4].map(n=>request.put('/api/inv/'+i.id,{headers:i.headers,data:{version:i.version,data:{names:'Вариант '+n}}})));
  expect(results.map(r=>r.status()).sort()).toEqual([200,409,409,409]);
});

test('same names receive separate addresses, link preview shows the photo',async()=>{
  const photo=image(3000),links=[];
  for(let n=0;n<3;n++)links.push((await publish(await create({photo,place:'Алтын сарай'}))).guestPath);
  expect(links).toEqual(['/arman-aigerim','/arman-aigerim-2','/arman-aigerim-3']);
  const html=await (await request.get(links[1])).text(),id=/shq-invitation-id" content="(\w+)"/.exec(html)[1];
  expect(html).toContain('Арман &amp; Айгерім');expect(html).toContain('Алтын сарай');expect(html).not.toContain('og:image:width');
  const cover=await request.get(`/share/${id}.png`);expect(cover.headers()['content-type']).toContain('image/jpeg');
  expect((await cover.body()).equals(Buffer.from(photo.split(',')[1],'base64'))).toBe(true);
});

test('open pages, icons and a wrong address are served by the Worker',async()=>{
  const headers={accept:'text/html'};
  for(const url of ['/','/create','/privacy']){
    const r=await request.get(url,{headers}),html=await r.text();expect(r.status(),url).toBe(200);
    expect(html).toContain('<meta property="og:image" content="https://invite.example/images/share.jpg">');expect(html).not.toContain('SITE_META');
  }
  for(const url of ['/images/share.jpg','/favicon.ico','/favicon.svg','/apple-touch-icon.png'])expect((await request.get(url)).status(),url).toBe(200);
  for(const url of ['/net-takogo','/i/'+'f'.repeat(32),'/cut/link']){const r=await request.get(url,{headers});expect(r.status(),url).toBe(404);expect(await r.text()).toContain('Страница не найдена')}
  expect((await json(await request.get('/api/none',{headers}),404)).error).toBeTruthy();
});

test('uploaded music plays with range requests used by Safari',async()=>{
  const i=await create(),wav=Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'),crypto.randomBytes(2_000_000)]);
  const {url}=await json(await request.post('/api/upload-audio',{headers:i.headers,data:{inv:i.id,name:'song.wav',data:'data:audio/wav;base64,'+wav.toString('base64')}}));
  const saved=await json(await request.put('/api/inv/'+i.id,{headers:i.headers,data:{version:i.version,data:{names:'Тест',mus:url}}}));expect(saved.version).toBeTruthy();
  expect((await json(await request.get(`/api/inv/${i.id}/status`,{headers:i.headers}))).data.mus).toBe(url);
  expect((await (await request.get(url)).body()).equals(wav)).toBe(true);
  const part=await request.get(url,{headers:{range:'bytes=0-1'}});expect(part.status()).toBe(206);expect(part.headers()['content-range']).toBe(`bytes 0-1/${wav.length}`);expect((await part.body()).toString()).toBe('RI');
  const tail=await request.get(url,{headers:{range:'bytes=-5'}});expect((await tail.body()).equals(wav.subarray(-5))).toBe(true);
  expect((await request.get(url,{headers:{range:`bytes=${wav.length}-`}})).status()).toBe(416);
  expect((await request.get('/uploads/'+'a'.repeat(32)+'_'+'b'.repeat(16)+'.mp3')).status()).toBe(404);
});

const remove=(i,version)=>request.delete('/api/admin/orders/'+i.id,{headers:adminKey,data:{version}});
const store=async()=>(await json(await upload(jpeg(3000),'image/jpeg'))).url;
const wav=()=>Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'),crypto.randomBytes(5000)]);
const gone=async(...urls)=>{for(const url of urls)expect((await request.get(url)).status(),url).toBe(404)};

test('deleting an invitation removes its photos and music, replaced ones included, but not shared files',async()=>{
  const [agreed,current,story,shared]=await Promise.all([store(),store(),store(),store()]),i=await create({photo:agreed,introPhoto:shared,story:[{src:story}]});
  const [oldSong,song]=await Promise.all([wav(),wav()].map(async data=>(await json(await upload(data,'audio/wav',{query:'?inv='+i.id,headers:i.headers}))).url));
  const o=await json(await request.post(`/api/inv/${i.id}/order`,{headers:i.headers,data:{version:i.version,contact:{name:'Тест',phone:'+77001234567'}}}));
  const q=await json(await request.post(`/api/admin/orders/${i.id}/quote`,{headers:adminKey,data:{version:o.version,amount:5000}}));
  const a=await json(await request.post(`/api/inv/${i.id}/order/accept`,{headers:i.headers,data:{version:q.version,quoteId:q.order.quote.id}}));
  // Согласованный вариант хранит прежнее фото, а клиент уже выбрал другое.
  const saved=await json(await request.put('/api/inv/'+i.id,{headers:i.headers,data:{version:a.version,data:{names:'Арман & Айгерім',photo:current,introPhoto:shared,mus:song}}}));
  const copy=await create({names:'Копия',photo:shared,text:song}),neighbour=await publish(copy);

  await json(await remove(i,a.version),409);expect((await request.get(current)).status()).toBe(200);
  expect(await json(await remove(i,saved.version))).toEqual({deleted:true,note:''});
  await gone(agreed,current,story,oldSong);await json(await request.get('/api/i/'+i.id),404);
  expect((await request.get(shared)).status()).toBe(200);await json(await request.get('/api/i/'+copy.id));
  expect(await sql('SELECT inv,file FROM shq_invitation_files')).toEqual(expect.arrayContaining([{inv:copy.id,file:shared.slice(9)}]));
  expect((await sql('SELECT count(*) n FROM shq_invitation_files WHERE inv IS NOT ?1',copy.id))[0].n).toBe(0);

  await json(await remove(copy,neighbour.version));await gone(shared,song);
  for(const table of ['shq_invitations','shq_invitation_files','shq_invitation_slugs','shq_order_notifications'])expect((await sql('SELECT count(*) n FROM '+table))[0].n,table).toBe(0);
});

test('the organizer deletes a published invitation in the cabinet',async({page})=>{
  const photo=await store(),i=await create({photo,date:'2099-07-15',time:'18:00'}),p=await publish(i),other=await create({names:'Соседнее приглашение'});await publish(other);
  await json(await request.post('/api/rsvp/'+i.id,{data:{name:'Асель',status:'yes',cnt:2,requestId:crypto.randomUUID()}}));
  await page.setViewportSize({width:390,height:844});await page.route(/fonts\./,route=>route.abort());
  await page.goto('/admin#order='+i.id);await page.fill('#k','test-admin');await page.click('#ld');
  await page.click('#admin-delete');await expect(page.locator('#admin-delete-contents')).toContainText('ответы гостей: 1');await expect(page.locator('#admin-delete-contents')).toContainText('фотографии: 1');await expect(page.locator('#admin-delete-upcoming')).toContainText('15 июля 2099');
  await page.click('#admin-delete-confirm');await expect(page.locator('.order-removed')).toHaveText('Приглашение «Арман & Айгерім» удалено.');
  await expect(page.locator('.order-item')).toHaveCount(1);await expect(page.locator('.order-item')).toContainText('Соседнее приглашение');
  await gone(photo,p.guestPath,'/i/'+i.id);expect(await sql('SELECT inv FROM shq_guests')).toEqual([]);
});

test('the client learns that the invitation is gone and continues with the draft',async({page})=>{
  const song=wav(),i=await create({photo:await store(),story:[{src:await store()}],place:'Сад торжеств'}),{url:mus}=await json(await upload(song,'audio/wav',{query:'?inv='+i.id,headers:i.headers}));
  const p=await publish(i),opened=await json(await request.get(`/api/inv/${i.id}/status`,{headers:i.headers})),draft=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('shq')));
  await page.setViewportSize({width:390,height:664});await page.route(/fonts\./,route=>route.abort());await page.goto('/privacy');
  await page.evaluate(state=>localStorage.setItem('shq',JSON.stringify(state)),{...opened.data,mus,musTitle:'song',id:i.id,tok:i.tok,_dirty:false,_serverVersion:p.version});
  await page.goto('/create');await expect(page.locator('#save-status')).toContainText('Сохранено на сервере');await expect(page.locator('#invitation-missing')).toBeHidden();
  await json(await remove(i,p.version));

  // Открытый редактор узнаёт об этом при первом же сохранении, правка остаётся в браузере.
  const notice=page.locator('#invitation-missing'),down=()=>page.evaluate(()=>scrollTo({top:document.body.scrollHeight,behavior:'instant'}));
  // Сообщение целиком на экране и не закрыто меню, даже если страница была прокручена вниз.
  const seen=locator=>expect.poll(()=>locator.evaluate(el=>{const r=el.getBoundingClientRect();return [r.top+4,r.bottom-4].every(y=>el.contains(document.elementFromPoint(r.left+r.width/2,y)))})).toBe(true);
  await page.getByRole('tab',{name:/Данные/}).click();await page.locator('#names').fill('Асель & Данияр');await down();
  await expect(notice).toBeVisible();await seen(notice);await expect(page.locator('#save-status')).toContainText('Приглашения больше нет на сервере');await expect(page.locator('#editor-delivery-panel')).toBeHidden();
  await down();await page.reload();await expect(notice).toBeVisible();await seen(notice);await expect(page.locator('#editor-delivery-panel')).toBeHidden();expect(await draft()).toMatchObject({id:i.id,names:'Асель & Данияр'});
  await page.locator('#top-lang [data-l=kz]').click();await expect(notice).toContainText('Бұл шақыру серверде енді жоқ');await page.locator('#top-lang [data-l=ru]').click();

  await page.locator('#restart-draft').click();await expect(page.locator('#files-missing')).toBeVisible();await seen(page.locator('#files-missing'));await expect(notice).toBeHidden();
  const fresh=await draft();expect(fresh).toMatchObject({names:'Асель & Данияр',place:'Сад торжеств',photo:'',story:[],mus:'',musTitle:''});expect(fresh.id).toBeUndefined();expect(fresh.tok).toBeUndefined();
  await page.locator('#files-missing-close').click();await expect(page.locator('#files-missing')).toBeHidden();
  await page.locator('#buy').click();await page.locator('#order-name').fill('Клиент');await page.locator('#order-email').fill('client@example.com');await page.locator('#order-submit').click();await expect(page.locator('#client-workflow-status')).toContainText('Новая заявка');
  const sent=await draft();expect(sent.id).toMatch(/^[a-f0-9]{32}$/);expect(sent.id).not.toBe(i.id);expect((await sql('SELECT id FROM shq_invitations'))).toEqual([{id:sent.id}]);
  // В списке клиента одно приглашение, а не старое вместе с новым.
  await page.goto('/library.html');await expect(page.locator('.draft-item')).toHaveCount(1);await expect(page.locator('.draft-item h2')).toHaveText('Асель & Данияр');
});

test('a copy kept in the browser does not reuse deleted files but keeps shared ones',async({page})=>{
  const [lost,kept]=await Promise.all([store(),store()]),i=await create({photo:lost,introPhoto:kept}),p=await publish(i);await create({photo:kept});await json(await remove(i,p.version));
  await page.route(/fonts\./,route=>route.abort());await page.goto('/privacy');await page.evaluate(state=>localStorage.setItem('shq',JSON.stringify(state)),{names:'Копия',lang:'ru',dsg:0,photo:lost,introPhoto:kept,_dirty:true});
  await page.goto('/create');await expect(page.locator('#files-missing')).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('shq')))).toMatchObject({names:'Копия',photo:'',introPhoto:kept});
});

test('a deleted photo can be uploaded again and saving races with deletion have one winner',async()=>{
  const photo=jpeg(3000),{url}=await json(await upload(photo,'image/jpeg')),i=await create({photo:url}),p=await publish(i);
  const [saved,removed]=await Promise.all([request.put('/api/inv/'+i.id,{headers:i.headers,data:{version:p.version,data:{names:'Правка',photo:url}}}),remove(i,p.version)]);
  expect([saved.status(),removed.status()].filter(s=>s===200)).toHaveLength(1);
  if(removed.status()!==200)await json(await remove(i,(await saved.json()).version));
  await gone(url);expect((await json(await upload(photo,'image/jpeg'))).url).toBe(url);expect((await file(url)).equals(photo)).toBe(true);
});

test('files left after a storage failure are removed by the schedule',async()=>{
  const urls=await Promise.all(Array.from({length:3},store)),used=urls.pop();await create({photo:used});
  // Так выглядит список, если хранилище не ответило: записи есть, приглашения уже нет.
  for(const url of [...urls,used,'/uploads/не файл, а текст'])await sql('INSERT INTO shq_invitation_files(file) VALUES(?1)',url.slice(9));
  await sql("INSERT INTO shq_invitation_files(file) SELECT 'строка '||value FROM json_each(?1)",JSON.stringify(Array.from({length:45},(_,n)=>n)));
  const rest=async()=>{await json(await request.post('/__test/schedule'));return (await sql('SELECT count(*) n FROM shq_invitation_files WHERE inv IS NULL'))[0].n};
  // За один запуск удаляется не больше 40 файлов, остальные — в следующий.
  expect(await rest()).toBe(8);expect(await rest()).toBe(0);
  await gone(...urls);expect((await request.get(used)).status()).toBe(200);
  expect(await sql('SELECT file FROM shq_invitation_files')).toEqual([{file:used.slice(9)}]);
  expect((await sql('SELECT count(*) n FROM shq_media WHERE hash=?1',urls[0].slice(9,73)))[0].n).toBe(0);
});

test('guest answers are stored once and queue one alert per change',async()=>{
  const i=await create({rsvpQuestions:['diet']}),p=await publish(i);
  await json(await request.post(`/api/admin/orders/${i.id}/workflow`,{headers:adminKey,data:{version:p.version,rsvpAlerts:true}}));
  const answer={name:'Гость',status:'yes',cnt:2,note:'Будем',details:{diet:'halal'},requestId:crypto.randomUUID()};
  for(const cnt of [2,2,3])await json(await request.post('/api/rsvp/'+i.id,{data:{...answer,cnt}}));
  const guests=await json(await request.get(`/api/inv/${i.id}/guests`,{headers:i.headers}));expect(guests).toHaveLength(1);expect(guests[0].cnt).toBe(3);expect(typeof guests[0].details).toBe('object');
  const jobs=await sql("SELECT channel,payload FROM shq_order_notifications WHERE kind='rsvp' ORDER BY channel");expect(jobs.map(j=>j.channel)).toEqual(['telegram','telegram','whatsapp','whatsapp']);
  expect(jobs.map(j=>JSON.parse(j.payload).cnt).sort()).toEqual([2,2,3,3]);
  expect((await sql("SELECT count(*) n FROM shq_order_notifications WHERE kind='order'"))[0].n).toBe(2);
  const names=Array.from({length:200},(_,n)=>'Гость '+n);await json(await request.post(`/api/inv/${i.id}/guests`,{headers:i.headers,data:{names}}));
  expect(await json(await request.get(`/api/inv/${i.id}/guests`,{headers:i.headers}))).toHaveLength(201);
});

test('password, closing and statistics work on D1',async()=>{
  const i=await create(),p=await publish(i);
  const set=await json(await request.put(`/api/inv/${i.id}/password`,{headers:i.headers,data:{version:p.version,password:'той2027'}}));
  await json(await request.get('/api/i/'+i.id),401);await json(await request.post(`/api/i/${i.id}/unlock`,{data:{password:'нет'}}),403);
  const {token}=await json(await request.post(`/api/i/${i.id}/unlock`,{data:{password:'той2027'}}));
  await json(await request.get('/api/i/'+i.id,{headers:{'x-guest-token':token}}));expect((await request.get(`/share/${i.id}.png`)).status()).toBe(404);
  await json(await request.put('/api/inv/'+i.id,{headers:i.headers,data:{version:set.version,data:{names:'Арман',closed:true}}}));await json(await request.get('/api/i/'+i.id),410);
  const stats=await json(await request.get('/api/admin/statistics',{headers:adminKey}));expect(stats).toMatchObject({total:1,published:1,archived:0,by_status:{published:1},designs:[{design:'0',count:1}]});
  const list=await json(await request.get('/api/admin/list?status=published',{headers:adminKey}));expect(list.items).toHaveLength(1);expect(list.items[0].order).toMatchObject({status:'published',price:2490,contact:{name:'Тест'}});
  expect((await json(await request.get('/api/admin/list?archived=true',{headers:adminKey}))).items).toHaveLength(0);
  await json(await request.get('/api/admin/list',{headers:{'x-admin-key':'wrong'}}),403);
});
