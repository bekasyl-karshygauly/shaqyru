// Иконка сайта и картинка для ссылок на главную страницу и редактор.
// Источники: контур цветка ниже и фотография public/images/celebration-hero.png.
// Запуск: npm run assets:brand (нужен Chromium и доступ к Google Fonts).
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';

const site=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../public');
const petal='M0-1.5C.9-4.7 4-6.9 4-10.9a4 4 0 0 0-8 0C-4-6.9-.9-4.7 0-1.5Z';
const flower=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -16 32 32"><g fill="#fa604b">${[0,60,120,180,240,300].map(angle=>`<path d="${petal}"${angle?` transform="rotate(${angle})"`:''}/>`).join('')}</g></svg>`;

// Файл .ico — контейнер: заголовок, список размеров, затем обычные PNG.
function ico(images){
  const head=Buffer.alloc(6+16*images.length);head.writeUInt16LE(1,2);head.writeUInt16LE(images.length,4);let offset=head.length;
  images.forEach(({size,png},i)=>{const at=6+16*i;head.writeUInt8(size,at);head.writeUInt8(size,at+1);head.writeUInt16LE(1,at+4);head.writeUInt16LE(32,at+6);head.writeUInt32LE(png.length,at+8);head.writeUInt32LE(offset,at+12);offset+=png.length});
  return Buffer.concat([head,...images.map(i=>i.png)]);
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined}),page=await browser.newPage();
async function icon(size,{background='transparent',scale=1}={}){
  await page.setViewportSize({width:size,height:size});
  await page.setContent(`<style>*{margin:0}body{width:${size}px;height:${size}px;display:grid;place-items:center;background:${background}}svg{width:${scale*100}%;height:${scale*100}%}</style>${flower}`);
  return page.screenshot({omitBackground:background==='transparent'});
}
writeFileSync(path.join(site,'favicon.svg'),flower);
const icons=[];for(const size of [16,32,48])icons.push({size,png:await icon(size)});
writeFileSync(path.join(site,'favicon.ico'),ico(icons));
writeFileSync(path.join(site,'apple-touch-icon.png'),await icon(180,{background:'#fffdf8',scale:.76}));

// Мессенджеры иногда обрезают картинку до квадрата, поэтому название стоит по центру.
const photo='data:image/png;base64,'+readFileSync(path.join(site,'images/celebration-hero.png')).toString('base64');
await page.setViewportSize({width:1200,height:630});
await page.setContent(`<link href="https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,600;1,800&display=block&subset=cyrillic,cyrillic-ext" rel="stylesheet"><style>
*{box-sizing:border-box;margin:0}body{position:relative;width:1200px;height:630px;overflow:hidden;color:#172039}
img{width:1200px;height:630px;object-fit:cover;object-position:50% 8%}
.label{position:absolute;left:308px;bottom:0;width:580px;padding:26px 0 30px;text-align:center;background:#fffdf8;border-radius:44px 44px 0 0}
.name{display:flex;align-items:center;justify-content:center;gap:18px;padding-right:8px;font:italic 800 88px/1 Montserrat;letter-spacing:-4.5px}
.name svg{width:86px;height:86px}.label p{margin-top:16px;font:600 32px/1.3 Montserrat;letter-spacing:-.4px}
</style><img src="${photo}"><div class="label"><div class="name">${flower}Шақыру</div><p>Онлайн-приглашения на той</p></div>`,{waitUntil:'networkidle'});
if(!await page.evaluate(async()=>{await document.fonts.ready;await document.images[0].decode();return document.fonts.check('italic 800 96px Montserrat','Шақыру')&&[...document.fonts].some(f=>f.status==='loaded')}))throw new Error('Шрифт Montserrat не загрузился: проверьте доступ к fonts.googleapis.com');
writeFileSync(path.join(site,'images/share.jpg'),await page.screenshot({type:'jpeg',quality:84}));
await browser.close();
console.log('Готово: '+pathToFileURL(site).pathname);
