import {test,expect} from '@playwright/test';

const id='abababababababababababababababab',tok='c'.repeat(48);
const draft={names:'Арман и Айгерім',lang:'ru',ev:0,dsg:0,date:'2027-06-12',time:'18:00',place:'Сад торжеств',scene:'none',anim:'none'};
const box=(page,selector)=>page.locator(selector).evaluate(node=>{const {top,bottom,left,right}=node.getBoundingClientRect();return {top:Math.round(top),bottom:Math.round(bottom),left:Math.round(left),right:Math.round(right)}});
async function open(page,{width,height,lang='ru',data=draft}){
  await page.setViewportSize({width,height});await page.route('https://fonts.g*/**',route=>route.abort());
  await page.addInitScript(value=>{if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('shq',JSON.stringify(value))}},{...data,lang});
  await page.goto('/create');await expect(page.locator('#app')).not.toHaveAttribute('inert');await expect(page.locator('#gal .g')).toHaveCount(30);
}

for(const [width,height,lang] of [[390,664,'ru'],[360,640,'kz'],[320,640,'kz']])test(`designs are on the first phone screen at ${width}x${height} (${lang})`,async({page})=>{
  await open(page,{width,height,lang});
  await expect(page.locator('#sec-dsg')).toBeVisible();expect(await page.evaluate(()=>scrollY)).toBe(0);
  const bar=await box(page,'.bar');
  // The first row of designs shows its artwork above the order bar.
  for(const card of await page.locator('#gal .g').all().then(cards=>cards.slice(0,2)))expect(await card.evaluate(node=>node.getBoundingClientRect().top)).toBeLessThan(bar.top-120);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const order=await page.evaluate(()=>['#editor-navigation','#gal','.editor-panel-navigation','.assistant-panel','#editor-history','#editor-delivery-panel','[data-support-contacts]','.data-link'].map(selector=>document.querySelector(selector)).every((node,i,all)=>!i||!!(all[i-1].compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING)));
  expect(order).toBe(true);
});

test('every step of the phone editor starts right below the tabs and preview returns to the same place',async({page})=>{
  await open(page,{width:390,height:664});
  const start=async selector=>{const tabs=await box(page,'#editor-navigation'),section=await box(page,selector);expect(section.top).toBeGreaterThanOrEqual(tabs.bottom);expect(section.top).toBeLessThan(tabs.bottom+40)};
  await page.locator('#editor-section-next').click();await expect(page.locator('#sec-data')).toBeVisible();await start('#sec-data');
  await page.locator('#tab-sec-dsg').click();await page.evaluate(()=>scrollTo({top:1500,behavior:'instant'}));
  await page.locator('#mt-prev').click();await expect(page.locator('#pv')).toBeVisible();await start('#pvw-col');
  await page.locator('#mt-edit').click();await expect(page.locator('#gal')).toBeVisible();expect(await page.evaluate(()=>scrollY)).toBe(1500);
  await page.locator('#mt-prev').click();await page.locator('#tab-sec-dsg').click();await expect(page.locator('#gal')).toBeVisible();
});

for(const [width,height] of [[1366,500],[1366,625],[844,390],[390,664]])test(`nothing covers the order button at ${width}x${height}`,async({page})=>{
  await open(page,{width,height});
  for(const top of [0,400,1e6]){
    await page.evaluate(top=>scrollTo({top,behavior:'instant'}),top);
    expect(await page.locator('#buy').evaluate(node=>{const {left,top,width,height}=node.getBoundingClientRect();return node.contains(document.elementFromPoint(left+width/2,top+height/2))}),`scroll ${top}`).toBe(true);
  }
  // At the very end the last link stays above the fixed bar.
  expect((await box(page,'.data-link a')).bottom).toBeLessThanOrEqual((await box(page,'.bar')).top);
});

for(const [lang,label,filtered] of [['ru','Поиск и сравнение','Поиск: 3 из 30'],['kz','Іздеу және салыстыру','Іздеу: 3 / 30']])test(`search and comparison are folded and an active filter stays visible (${lang})`,async({page})=>{
  await open(page,{width:1024,height:768,lang});const toggle=page.locator('#design-tools-toggle'),tools=page.locator('#design-tools');
  await expect(toggle).toHaveText(label);await expect(toggle).toHaveAttribute('aria-expanded','false');await expect(tools).toBeHidden();
  await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');await expect(tools).toBeVisible();
  // The name of the design counts, not the date inside its small picture.
  await page.locator('#template-search').fill('ретро');await expect(page.locator('#gal .g:visible>b')).toHaveText([/Ретро/,/Ретро/,/Ретро/]);
  await toggle.click();await expect(tools).toBeHidden();await expect(toggle).toHaveText(filtered);
});

test('the occasion can be changed beside the designs and is saved',async({page})=>{
  await open(page,{width:390,height:664});const select=page.getByLabel('Повод',{exact:true});
  await expect(select).toHaveValue('0');await select.selectOption({label:'Юбилей'});const value=await select.inputValue();
  await expect(page.locator(`#ev [data-i="${value}"]`)).toHaveClass(/\bon\b/);await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('shq')).ev)).toBe(Number(value));
  await page.locator('#tab-sec-ev').click();await page.locator('#ev [data-i="2"]').click();await page.locator('#tab-sec-dsg').click();await expect(select).toHaveValue('2');
});

test('the order card moves above the tabs only after an order, also before the server answers',async({page})=>{
  const above=()=>page.evaluate(()=>!!(document.querySelector('#editor-delivery-panel').compareDocumentPosition(document.querySelector('#editor-navigation'))&Node.DOCUMENT_POSITION_FOLLOWING));
  const order={status:'submitted',submittedAt:'2026-12-25T08:00:00Z',publishedAt:null,contact:{name:'Тест',phone:'+7 700 123 45 67',email:''},note:'',price:2490,services:[],revisions:[],history:[],quote:null,approval:null};
  let current=null,release,hold=null;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/status')){if(hold)await hold;return route.fulfill({json:{data:draft,order:current,paid:false,paidTier:0,version:'v1',guestPath:null}})}
    return route.fulfill({json:path==='/api/services'?[]:{}});
  });
  await open(page,{width:390,height:664,data:{...draft,id,tok,_dirty:false,_serverVersion:'v1'}});
  await expect(page.locator('#editor-delivery-panel')).toHaveAttribute('data-delivery-state','draft');expect(await above()).toBe(false);
  current=order;await page.reload();await expect(page.locator('#editor-delivery-panel')).toHaveAttribute('data-delivery-state','submitted');expect(await above()).toBe(true);
  hold=new Promise(resolve=>release=resolve);await page.reload();await expect(page.locator('#gal .g')).toHaveCount(30);expect(await above()).toBe(true);release();
  await expect(page.locator('#editor-delivery-panel')).toHaveAttribute('data-delivery-state','submitted');
});
