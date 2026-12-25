import {createServer} from 'node:http';
import {httpServerHandler} from 'cloudflare:node';
import {env,waitUntil} from 'cloudflare:workers';
import {createApp} from '../server.js';
import {defaultCover} from '../public/media-tools.js';
import {createD1Rest} from './d1-rest.js';
import {isImageFile,removeOrphans,saveAudio,serveUpload,uploadMedia} from './media.js';

const PORT=8080,DATABASE='https://d1.internal';
// Полная стоимость scrypt (16384) в несколько раз превышает 10 мс процессора,
// отведённые запросу. Подбор пароля сдерживает счётчик GUARD.
const PASSWORD_COST=1024,FILE_HEADER='X-Shaqyru-File';
const asset=path=>env.ASSETS.fetch(new Request('https://assets.internal'+path));
const page=async name=>{const r=await asset('/'+name);if(!r.ok)throw new Error('Page is missing: '+name);return r.text()};
// Рисование PNG не укладывается в лимит процессора Workers, поэтому обложка
// ссылки — само фото приглашения. Имена, дата и место передаются в og-тегах.
async function shareCover(s){
  const source=s.photo||(s.cover==='none'?'':s.cover)||defaultCover(s.ev,s.dsg),inline=/^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(source);
  // Доступ проверяет сервер, а файл отдаёт Worker: пересылка через Express дорога.
  if(isImageFile(source))return {type:'jpeg',body:Buffer.from('-'),headers:{[FILE_HEADER]:source}};
  if(inline)return {type:inline[1],body:Buffer.from(inline[2],'base64')};
  const r=await asset(/^\/covers\/[\w-]+\.jpg$/.test(source)?source:defaultCover(s.ev,s.dsg));
  if(!r.ok)throw new Error('Cover is missing');return {type:'jpeg',body:Buffer.from(await r.arrayBuffer())};
}
const rest=createD1Rest(env);
function build(origin){
  const settings={...env,PUBLIC_URL:env.PUBLIC_URL||origin,TRUST_PROXY_HOPS:'1',SUPABASE_URL:DATABASE,SUPABASE_SERVICE_KEY:'sb_d1_binding',SUPABASE_ANON_KEY:''};
  return createApp({env:settings,page,share:{image:shareCover,sized:false},saveAudio:file=>saveAudio(env,file),mediaUploads:true,
    removeFiles:async()=>await removeOrphans(env)?'':'Фото и музыка удалятся автоматически в течение нескольких минут.',
    passwordCost:PASSWORD_COST,
    fetchImpl:(url,options)=>String(url).startsWith(DATABASE+'/')?rest(url,options):fetch(url,options)});
}
// Отправка продолжается после ответа клиенту; остальное повторит расписание.
function application(origin){
  const app=build(origin);
  for(const name of ['orderNotifications','clientNotifications'])app.locals[name].kick=()=>waitUntil(build(origin).locals[name].runOnce());
  return app;
}
let app;
createServer((req,res)=>app(req,res)).listen(PORT);
const handler=httpServerHandler({port:PORT});

export default {
  async fetch(request,bindings,context){
    const url=new URL(request.url),ip=request.headers.get('cf-connecting-ip')||'0.0.0.0';
    const upload=await serveUpload(env.MEDIA,request);if(upload)return upload;
    if(request.method==='POST'&&url.pathname==='/api/media')return uploadMedia(env,request,ip);
    // Счётчики Express живут в памяти одного экземпляра Worker, поэтому подбор
    // пароля приглашения дополнительно ограничивает счётчик Cloudflare.
    if(request.method==='POST'&&/^\/api\/i\/[^/]+\/unlock$/.test(url.pathname)){
      const {success}=await env.GUARD.limit({key:url.pathname+':'+ip});
      if(!success)return Response.json({error:'Слишком много запросов. Попробуйте позже.'},{status:429,headers:{'Retry-After':'60'}});
    }
    app??=application(url.origin);
    const headers=new Headers(request.headers);headers.set('x-forwarded-for',ip);headers.set('x-forwarded-proto',url.protocol.slice(0,-1));
    const response=await handler.fetch(new Request(request,{headers}),bindings,context),file=response.headers.get(FILE_HEADER);
    if(!file)return response;
    const image=await serveUpload(env.MEDIA,new Request(url.origin+file,{method:request.method}));
    const cover=new Response(image.body,image);cover.headers.set('Cache-Control','no-store');return cover;
  },
  async scheduled(){
    await removeOrphans(env);
    // Без PUBLIC_URL уведомления не отправляются: в них нужна ссылка на сайт.
    const {forgetDeletedOrders,orderNotifications,clientNotifications}=build(env.PUBLIC_URL).locals;
    await Promise.all([forgetDeletedOrders(),orderNotifications.runOnce(),clientNotifications.runOnce()]);
  },
};
