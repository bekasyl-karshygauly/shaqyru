// Строка D1 ограничена 2 МБ, а фотографии приглашения могут занимать больше.
// Встроенные изображения хранятся в KV под SHA-256 своего содержимого; в JSON
// остаётся объект {"$media": hash}. clean() пропускает только строки, поэтому
// клиент не может подставить такую ссылку сам. Одинаковые фото хранятся один раз.
const INLINE_LIMIT=2000,KEY='img/';
const isImage=v=>typeof v==='string'&&v.length>INLINE_LIMIT&&v.startsWith('data:image/');
const isRef=v=>!!v&&typeof v==='object'&&typeof v.$media==='string';
const hex=buffer=>[...new Uint8Array(buffer)].map(b=>b.toString(16).padStart(2,'0')).join('');
function map(value,fn){
  const replaced=fn(value);if(replaced!==undefined)return replaced;
  if(Array.isArray(value))return value.map(v=>map(v,fn));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,map(v,fn)]));
  return value;
}

export async function storeMedia({DB,MEDIA},data){
  const images=new Map();map(data,v=>{if(isImage(v))images.set(v,null)});
  if(!images.size)return data;
  for(const image of images.keys())images.set(image,hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(image))));
  // Наличие проверяется в D1, а не в KV: KV кеширует отрицательные ответы.
  const known=new Set((await DB.prepare('SELECT hash FROM shq_media WHERE hash IN (SELECT value FROM json_each(?1))').bind(JSON.stringify([...images.values()])).all()).results.map(r=>r.hash));
  const fresh=[...images].filter(([,hash])=>!known.has(hash));
  await Promise.all(fresh.map(([image,hash])=>MEDIA.put(KEY+hash,image)));
  if(fresh.length)await DB.prepare('INSERT OR IGNORE INTO shq_media(hash) SELECT value FROM json_each(?1)').bind(JSON.stringify(fresh.map(([,hash])=>hash))).run();
  return map(data,v=>isImage(v)?{$media:images.get(v)}:undefined);
}

// Меняет переданные документы на месте. Если фото ещё не доступно, запрос
// завершается ошибкой: иначе редактор сохранил бы приглашение уже без фото.
export async function loadMedia(MEDIA,documents){
  const hashes=new Set();for(const d of documents)map(d,v=>{if(isRef(v)){hashes.add(v.$media);return v}});
  if(!hashes.size)return;
  const found=new Map(await Promise.all([...hashes].map(async hash=>{const v=await MEDIA.get(KEY+hash);if(v===null)throw Object.assign(new Error('Media is not available yet'),{status:503});return [hash,v]})));
  documents.forEach((d,i)=>{documents[i]=d;if(d)Object.assign(d,map(d,v=>isRef(v)?found.get(v.$media):undefined))});
}

const AUDIO=/^\/uploads\/([a-f0-9]{8,32}_[a-f0-9]{16}\.(mp3|wav|m4a|aac|ogg|webm))$/;
const TYPE={mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',ogg:'audio/ogg',webm:'audio/webm'};
export async function saveAudio(MEDIA,{invitation,id,ext,buffer}){
  const file=`${invitation}_${id}.${ext}`;await MEDIA.put('audio/'+file,buffer);return '/uploads/'+file;
}
// Safari проигрывает звук только при поддержке частичных запросов (Range).
export async function serveAudio(MEDIA,request){
  const match=AUDIO.exec(new URL(request.url).pathname);
  if(!match||!['GET','HEAD'].includes(request.method))return null;
  const bytes=await MEDIA.get('audio/'+match[1],'arrayBuffer');if(!bytes)return new Response('Not found',{status:404});
  const headers={'Content-Type':TYPE[match[2]],'Accept-Ranges':'bytes','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'};
  const size=bytes.byteLength,range=/^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range')||'');
  const body=part=>request.method==='HEAD'?null:part;
  if(!range||(!range[1]&&!range[2]))return new Response(body(bytes),{headers:{...headers,'Content-Length':String(size)}});
  const start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2])),end=range[1]&&range[2]?Math.min(Number(range[2]),size-1):size-1;
  if(start>end||start>=size)return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${size}`}});
  return new Response(body(bytes.slice(start,end+1)),{status:206,headers:{...headers,'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':String(end-start+1)}});
}
