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
  await page.locator('#buy').evaluate(b=>b.click());await page.locator('#order-name').fill('Клиент');await page.locator('#order-email').fill('client@example.com');await page.locator('#order-submit').click();await expect(page.locator('#client-workflow-status')).toContainText('Новая заявка');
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
