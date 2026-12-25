// Фото и музыка отправляются отдельными файлами, а в приглашении хранится адрес.
// Если сервер этого не поддерживает, фото остаются внутри приглашения.
let support;
export function uploadsReady(){
  return support??=fetch('/api/config').then(r=>r.json()).then(j=>j.mediaUploads===true).catch(()=>{support=undefined;return false});
}
export async function uploadFile(file,{type=file.type,query='',headers={}}={}){
  let response;
  try{response=await fetch('/api/media'+query,{method:'POST',headers:{'Content-Type':type,...headers},body:file,signal:AbortSignal.timeout(120000)})}
  catch{throw new Error('Не удалось загрузить файл. Проверьте подключение.')}
  const j=await response.json().catch(()=>({}));
  if(!response.ok||!j.url)throw new Error(j.error||'Не удалось загрузить файл. Попробуйте ещё раз.');
  return j.url;
}
const inline=v=>typeof v==='string'&&v.startsWith('data:image/');
function blobFrom(url){
  const comma=url.indexOf(','),text=atob(url.slice(comma+1)),bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
  return new Blob([bytes],{type:url.slice(5,url.indexOf(';'))});
}
export function relinkPhotos(state,urls){
  for(const key of ['photo','introPhoto'])if(urls.has(state[key]))state[key]=urls.get(state[key]);
  if(Array.isArray(state.story))for(const p of state.story)if(urls.has(p?.src))p.src=urls.get(p.src);
}
// Возвращает соответствие «фото внутри приглашения → адрес файла».
export async function uploadPhotos(state){
  const photos=[...new Set([state.photo,state.introPhoto,...(Array.isArray(state.story)?state.story:[]).map(p=>p?.src)].filter(inline))];
  if(!photos.length||!await uploadsReady())return new Map();
  return new Map(await Promise.all(photos.map(async photo=>[photo,await uploadFile(blobFrom(photo))])));
}
// Вместе с приглашением сервер удаляет его фото и музыку, а черновик или копия
// в браузере ещё хранит их адреса. Из-за кеша клиент видел бы фото, а гости — нет.
export async function dropDeletedFiles(state){
  const story=()=>Array.isArray(state.story)?state.story:[];
  const files=[...new Set([state.photo,state.introPhoto,state.mus,...story().map(p=>p?.src)].filter(v=>typeof v==='string'&&v.startsWith('/uploads/')))];
  const gone=await Promise.all(files.map(url=>fetch(url,{method:'HEAD',cache:'no-store'}).then(r=>r.status===404,()=>false)));
  const deleted=new Set(files.filter((_,n)=>gone[n]));if(!deleted.size)return false;
  for(const key of ['photo','introPhoto','mus'])if(deleted.has(state[key]))state[key]='';
  if(!state.mus)state.musTitle='';
  state.story=story().filter(p=>!deleted.has(p?.src));return true;
}
