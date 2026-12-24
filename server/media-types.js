// Формат определяется по содержимому файла: заявленному типу доверять нельзя.
const text=(b,start,end)=>String.fromCharCode(...b.subarray(start,end));
export const AUDIO_LIMIT=15*1024*1024;
const AUDIO={mpeg:'mp3',mp3:'mp3',wav:'wav','x-wav':'wav',m4a:'m4a','x-m4a':'m4a',mp4:'m4a',aac:'aac',ogg:'ogg',webm:'webm'};
const signature={
  mp3:b=>text(b,0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224),
  wav:b=>text(b,0,4)==='RIFF'&&text(b,8,12)==='WAVE',
  ogg:b=>text(b,0,4)==='OggS',
  webm:b=>b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163,
  m4a:b=>text(b,4,8)==='ftyp',
  aac:b=>b[0]===255&&(b[1]&246)===240,
};
export function audioExtension(type,bytes){const ext=Object.hasOwn(AUDIO,type)?AUDIO[type]:null;return ext&&signature[ext](bytes)?ext:null}
export function imageExtension(bytes){
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpg';
  if(bytes[0]===137&&text(bytes,1,8)==='PNG\r\n\x1a\n')return 'png';
  return text(bytes,0,4)==='RIFF'&&text(bytes,8,12)==='WEBP'?'webp':null;
}
