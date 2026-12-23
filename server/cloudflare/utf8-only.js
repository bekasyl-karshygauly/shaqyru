// Замена iconv-lite для Workers: Express использует её только для чтения тела
// запроса, а браузер всегда отправляет сюда UTF-8. Другая кодировка — ошибка 415.
import {StringDecoder} from 'node:string_decoder';
const utf8=name=>/^utf-?8$/i.test(name||'');
export const encodingExists=utf8;
export function getDecoder(name){if(!utf8(name))throw new Error('Encoding not recognized: '+name);return new StringDecoder('utf8')}
export function decode(buffer,name){if(!utf8(name))throw new Error('Encoding not recognized: '+name);return Buffer.from(buffer).toString('utf8')}
export default {encodingExists,getDecoder,decode};
