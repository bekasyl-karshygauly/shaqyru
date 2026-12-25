import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createApp} from '../server.js';
import {invitationSlug,validInvitationSlug} from '../public/invitation-links.js';
import {workflowFixture} from './workflow-fixture.js';

const file=name=>new URL('../public/'+name,import.meta.url),read=name=>readFile(file(name),'utf8');
async function listen(app){
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.on('listening',r));const base='http://127.0.0.1:'+server.address().port;
  return {close:()=>new Promise(r=>server.close(r)),get:async(url,{accept='text/html,application/xhtml+xml,*/*;q=0.8',...options}={})=>{const r=await fetch(base+url,{headers:{Accept:accept},...options});return {status:r.status,type:r.headers.get('content-type')||'',robots:r.headers.get('x-robots-tag'),body:await r.text()}}};
}

test('open pages describe their link picture with absolute addresses',async()=>{
  const site=await listen(workflowFixture().app);try{
    for(const [url,address] of [['/','https://invite.example/'],['/create?lang=kz','https://invite.example/create'],['/privacy?lang=kz','https://invite.example/privacy']]){
      const {status,body}=await site.get(url);assert.equal(status,200);
      for(const tag of [`<link rel="canonical" href="${address}">`,`<meta property="og:url" content="${address}">`,'<meta property="og:image" content="https://invite.example/images/share.jpg">','<meta property="og:title" content="','<meta property="og:description" content="'])assert.equal(body.split(tag).length,2,url+' '+tag);
      assert.ok(!body.includes('SITE_META'));
    }
    assert.match((await site.get('/sitemap.xml')).body,/<loc>https:\/\/invite\.example\/privacy<\/loc>/);
  }finally{await site.close()}
  for(const PUBLIC_URL of ['','http://invite.example','https://user:secret@invite.example']){
    const local=await listen(createApp({env:{PUBLIC_URL}}));try{const {body}=await local.get('/');assert.ok(!body.includes('og:image'));assert.ok(!body.includes('canonical'));assert.ok(!body.includes('secret'));assert.ok(!body.includes('SITE_META'))}finally{await local.close()}
  }
});

test('the link picture suits messengers and every page has an icon',async()=>{
  const picture=await readFile(file('images/share.jpg'));assert.ok(picture.length<300*1024,'WhatsApp skips large pictures');
  let at=2;while(picture[at+1]!==0xc0&&picture[at+1]!==0xc2)at+=2+picture.readUInt16BE(at+2);
  assert.deepEqual([picture.readUInt16BE(at+7),picture.readUInt16BE(at+5)],[1200,630]);
  assert.equal((await readFile(file('favicon.ico'))).readUInt32BE(0),0x00000100);assert.equal((await readFile(file('apple-touch-icon.png'))).readUInt32BE(16),180);assert.match(await read('favicon.svg'),/^<svg /);
  const pages=(await readdir(file(''))).filter(name=>name.endsWith('.html'));assert.ok(pages.length>=10);
  for(const name of pages){const html=await read(name);for(const icon of ['/favicon.ico','/favicon.svg','/apple-touch-icon.png'])assert.ok(html.includes(`href="${icon}"`),name+' '+icon)}
});

test('a wrong address explains itself in both languages, programs still get JSON',async()=>{
  const {app,tables}=workflowFixture(),site=await listen(app);try{
    tables.shq_invitations.push({id:'0123456789abcdef0123456789abcdef',edit_token:'b'.repeat(48),data:{names:'Арман'},price:2490});
    for(const url of ['/arman-aigeri','/i/0123456789abcdef','/i/ffffffffffffffffffffffffffffffff','/some/deep/link','/images/none.png','/%D0']){
      const r=await site.get(url);assert.ok([400,404].includes(r.status),url+' '+r.status);assert.match(r.type,/text\/html/);assert.equal(r.robots,'noindex');
      assert.match(r.body,/Бет табылмады/);assert.match(r.body,/Страница не найдена/);assert.ok(!/Cannot GET|<pre>/.test(r.body));
    }
    assert.equal((await site.get('/i/0123456789abcdef0123456789abcdef')).status,200);
    for(const r of [await site.get('/api/none'),await site.get('/none',{accept:'application/json'}),await site.get('/none',{method:'POST'})]){assert.equal(r.status,404);assert.match(r.type,/json/);assert.ok(JSON.parse(r.body).error)}
  }finally{await site.close()}
});

test('a server failure is not presented as a wrong link',async()=>{
  const logged=console.error;console.error=()=>{};
  const site=await listen(createApp({env:{SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_KEY:'sb_secret_test'},fetchImpl:async()=>new Response('{}',{status:500})}));try{
    const r=await site.get('/arman-aigerim');assert.equal(r.status,503);assert.match(r.body,/Сайт временно не открывается/);assert.match(r.body,/Сайт уақытша ашылмай тұр/);assert.ok(!r.body.includes('миграци'));
    assert.match((await site.get('/arman-aigerim',{accept:'application/json'})).type,/json/);
  }finally{console.error=logged;await site.close()}
});

test('the data page says the same in both languages and every form links to it',async()=>{
  const html=await read('privacy.html'),[ru,kk]=['ru','kk'].map((lang,i,all)=>html.split(`<div lang="${lang}">`)[1].split(i?'</main>':`<div lang="${all[1]}">`)[0].split('data-support-contacts')[0]);
  for(const tag of ['<h1>','<h2 ','<li>','<p>','class="data-topic"'])assert.equal(ru.split(tag).length,kk.split(tag).length,tag);
  for(const [,label] of html.matchAll(/aria-labelledby="([^"]+)"/g))assert.ok(html.includes(`id="${label}"`),label);
  for(const name of ['index.html','create.html','library.html','order-client.js','view.html'])assert.match(await read(name),/\/privacy/,name);
  assert.equal(validInvitationSlug('privacy'),false);assert.equal(invitationSlug('Privacy'),'toi-privacy');
});
