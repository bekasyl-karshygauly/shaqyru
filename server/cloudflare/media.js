// Фотографии и музыка хранятся в KV отдельными файлами, а в приглашении
// остаётся короткий адрес /uploads/…. Поэтому сохранение и открытие
// приглашения не пересылают мегабайты через JSON: на бесплатном тарифе Workers
// запросу отведено 10 мс процессорного времени (ошибка 1102).
import {AUDIO_LIMIT,audioExtension,imageExtension} from '../media-types.js';

const IMAGE_LIMIT=11*1024*1024,INLINE_LIMIT=2000,FILE='file/';
const INLINE=/^data:image\/(?:jpeg|png|webp);base64,/;
const isImage=v=>typeof v==='string'&&v.length>INLINE_LIMIT&&INLINE.test(v);
const hex=buffer=>[...new Uint8Array(buffer)].map(b=>b.toString(16).padStart(2,'0')).join('');
const problem=(status,error)=>Response.json({error},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function map(value,fn){
  const replaced=fn(value);if(replaced!==undefined)return replaced;
  if(Array.isArray(value))return value.map(v=>map(v,fn));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,map(v,fn)]));
  return value;
}

// Имя файла — SHA-256 содержимого: одинаковые фото хранятся один раз, а адрес
// нельзя подобрать. Наличие проверяется в D1: KV кеширует отрицательные ответы.
async function saveImage({DB,MEDIA},bytes,ext){
  const hash=hex(await crypto.subtle.digest('SHA-256',bytes)),url=`/uploads/${hash}.${ext}`;
  if(!await DB.prepare('SELECT hash FROM shq_media WHERE hash=?1').bind(hash).first()){
    await MEDIA.put(FILE+`${hash}.${ext}`,bytes);
    await DB.prepare('INSERT OR IGNORE INTO shq_media(hash) VALUES(?1)').bind(hash).run();
  }
  return url;
}

// Запасной путь для запросов, в которых фото передано внутри JSON. Редактор
// загружает фото заранее через uploadMedia: разбор больших JSON дорог.
export async function storeMedia(env,data){
  const images=new Map();map(data,v=>{if(isImage(v))images.set(v,null)});
  if(!images.size)return data;
  await Promise.all([...images.keys()].map(async image=>{
    const bytes=Buffer.from(image.slice(image.indexOf(',')+1),'base64'),ext=imageExtension(bytes);
    images.set(image,ext?await saveImage(env,bytes,ext):'');
  }));
  return map(data,v=>isImage(v)?images.get(v):undefined);
}

// POST /api/media: тело запроса — сам файл. Обрабатывается без Express и JSON.
export async function uploadMedia(env,request,ip){
  if(!(await env.UPLOADS.limit({key:ip})).success)return problem(429,'Слишком много загрузок. Попробуйте через минуту.');
  const url=new URL(request.url),[kind,type]=(request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase().split('/');
  if(kind!=='image'&&kind!=='audio')return problem(415,'Выберите фото или аудиофайл');
  const limit=kind==='image'?IMAGE_LIMIT:AUDIO_LIMIT,large=()=>problem(413,`Размер файла не должен превышать ${limit/1024/1024} МБ`);
  if(Number(request.headers.get('content-length'))>limit)return large();
  let inv;
  if(kind==='audio'){
    inv=url.searchParams.get('inv')||'';const token=request.headers.get('x-owner-token')||'';
    const owner=/^(?:[a-f0-9]{8}|[a-f0-9]{32})$/.test(inv)&&/^[a-f0-9]{48}$/.test(token)&&await env.DB.prepare('SELECT 1 FROM shq_invitations WHERE id=?1 AND edit_token=?2').bind(inv,token).first();
    if(!owner)return problem(403,'Нет доступа');
  }
  const bytes=new Uint8Array(await request.arrayBuffer());
  if(bytes.length>limit)return large();
  if(kind==='image'){
    const ext=imageExtension(bytes);if(!ext)return problem(400,'Выберите фото JPEG, PNG или WebP');
    return Response.json({url:await saveImage(env,bytes,ext)},{headers:{'Cache-Control':'no-store'}});
  }
  const ext=audioExtension(type,bytes);if(!ext)return problem(400,'Содержимое файла не соответствует аудиоформату');
  const id=hex(crypto.getRandomValues(new Uint8Array(8)));
  return Response.json({url:await saveAudio(env.MEDIA,{invitation:inv,id,ext,buffer:bytes})},{headers:{'Cache-Control':'no-store'}});
}

const UPLOAD=/^\/uploads\/((?:[a-f0-9]{64}\.(?:jpg|png|webp))|(?:[a-f0-9]{8,32}_[a-f0-9]{16}\.(?:mp3|wav|m4a|aac|ogg|webm)))$/;
const TYPE={jpg:'image/jpeg',png:'image/png',webp:'image/webp',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',ogg:'audio/ogg',webm:'audio/webm'};
export async function saveAudio(MEDIA,{invitation,id,ext,buffer}){
  const file=`${invitation}_${id}.${ext}`;await MEDIA.put(FILE+file,buffer);return '/uploads/'+file;
}
export async function readImage(MEDIA,path){
  const name=UPLOAD.exec(path)?.[1],type=TYPE[name?.split('.')[1]];if(!type?.startsWith('image/'))return null;
  const bytes=await MEDIA.get(FILE+name,'arrayBuffer');return bytes&&{type,body:Buffer.from(bytes)};
}
export async function serveUpload(MEDIA,request){
  const name=UPLOAD.exec(new URL(request.url).pathname)?.[1];
  if(!name||!['GET','HEAD'].includes(request.method))return null;
  const headers={'Content-Type':TYPE[name.split('.')[1]],'Accept-Ranges':'bytes','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'};
  const missing=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
  // Safari проигрывает звук только при поддержке частичных запросов (Range).
  const range=/^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range')||'');
  if(!range||(!range[1]&&!range[2])){
    const stream=await MEDIA.get(FILE+name,'stream');if(!stream)return missing();
    if(request.method==='HEAD'){await stream.cancel();return new Response(null,{headers})}
    return new Response(stream,{headers});
  }
  const bytes=await MEDIA.get(FILE+name,'arrayBuffer');if(!bytes)return missing();
  const size=bytes.byteLength,start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2])),end=range[1]&&range[2]?Math.min(Number(range[2]),size-1):size-1;
  if(start>end||start>=size)return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${size}`}});
  return new Response(request.method==='HEAD'?null:new Uint8Array(bytes,start,end-start+1),{status:206,headers:{...headers,'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':String(end-start+1)}});
}
