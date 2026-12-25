import {test,expect} from '@playwright/test';

const first='aaaaaaaa',second='bbbbbbbb';
const record=(id,names,extra={})=>({id,version:'version-1',guestPath:'/arman-aigerim',notifications:[],guests:{total:9,answered:7},review:null,...extra,
  data:{names,lang:'ru',date:'2099-07-15',time:'00:30',place:'Сад торжеств',anim:'fade',scene:'none',dsg:0,...extra.data},
  order:{status:'submitted',submittedAt:'2026-10-26T08:00:00Z',contact:{name:'Клиент',email:'client@example.com'},note:'',price:2490,services:[],revisions:[],history:[],needsAgreement:false,quote:null,approval:null,...extra.order}});
const published={status:'published',publishedAt:'2026-10-26T09:00:00Z'};

async function cabinet(page,records,{open=records[0].id,path='/admin'}={}){
  const state={records:new Map(records.map(r=>[r.id,r])),deletes:[],lists:[],answer:null};
  state.success=(route,r,note='')=>{state.records.delete(r.id);return route.fulfill({json:{deleted:true,note}})};
  await page.route(/fonts\.(?:googleapis|gstatic)\.com/,route=>route.abort());
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),id=/^\/api\/admin\/orders\/([a-f0-9]+)$/.exec(url.pathname)?.[1];
    if(url.pathname==='/api/admin/list'){
      const offset=Number(url.searchParams.get('offset')),all=[...state.records.values()];state.lists.push(offset);
      return route.fulfill({json:{items:all.slice(offset,offset+20).map(r=>({id:r.id,names:r.data.names,order:r.order})),nextOffset:all.length>offset+20?offset+20:null}});
    }
    if(url.pathname==='/api/admin/statistics')return route.fulfill({json:{total:state.records.size,published:0,archived:0,agreed_amount:0,by_status:state.records.size?{submitted:state.records.size}:{},designs:[]}});
    if(!id)return route.fulfill({json:{}});
    const r=state.records.get(id);
    if(request.method()==='DELETE'){state.deletes.push({id,...request.postDataJSON()});if(state.answer)return state.answer(route,r)}
    if(!r)return route.fulfill({status:404,json:{error:'Заявка не найдена'}});
    return request.method()==='DELETE'?state.success(route,r):route.fulfill({json:r});
  });
  await page.goto(path);await page.locator('#k').fill('test-admin');await page.locator('#ld').click();
  if(open){await page.locator(`[data-id="${open}"] button`).click();await expect(page.locator('#admin-detail')).toBeVisible()}
  return state;
}
const ask=page=>page.locator('#admin-delete').click(),confirm=page=>page.locator('#delete-confirm'),dialog=page=>page.locator('#delete-dialog');
const contents=page=>page.locator('#delete-contents li').allTextContents();

test.beforeEach(({page})=>page.emulateMedia({reducedMotion:'reduce'}));

test('The confirmation names everything that disappears and cancelling keeps the order',async({page})=>{
  const file=n=>`/uploads/${String(n).repeat(64)}.jpg`;
  const state=await cabinet(page,[record(first,'Арман & Айгерім',{review:'approved',order:{...published,approval:{price:5000}},data:{photo:file(1),introPhoto:file(2),cover:'/covers/1.jpg',story:[{src:file(1)},{src:file(3)}],mus:`/uploads/${first}_${'c'.repeat(16)}.mp3`}})]);
  await ask(page);await expect(dialog(page)).toBeVisible();await expect(page.locator('#delete-cancel')).toBeFocused();
  await expect(page.locator('#delete-title')).toHaveText('Удалить приглашение «Арман & Айгерім»?');
  expect((await contents(page)).map(line=>line.replace(/\s/g,' '))).toEqual(['заявка клиента и история согласования','согласованная стоимость в статистике: 5 000 ₸','ответы гостей: 7','гости без ответа: 2','фотографии: 3','загруженная музыка','отзыв о заказе, он исчезнет и с главной страницы','гостевая ссылка']);
  // Дата берётся по часовому поясу праздника, а не компьютера организатора.
  await expect(page.locator('#delete-upcoming')).toContainText('Праздник 15 июля 2099');
  await expect(page.locator('#delete-warning')).toContainText('перенесите его в архив');
  await page.keyboard.press('Escape');await expect(dialog(page)).toBeHidden();await expect(page.locator('#admin-detail')).toBeVisible();await expect(page.locator('#admin-delete')).toBeFocused();
  await ask(page);await page.locator('#delete-cancel').click();await expect(dialog(page)).toBeHidden();
  expect(state.deletes).toEqual([]);expect(state.records.size).toBe(1);
});

test('Drafts and archived orders show only what they contain',async({page})=>{
  await cabinet(page,[record(first,'',{guests:{total:0,answered:0},order:{archivedAt:'2026-10-27T08:00:00Z'}}),record(second,'Другая',{guests:null})]);
  await ask(page);await expect(page.locator('#delete-title')).toHaveText('Удалить приглашение?');
  expect(await contents(page)).toEqual(['заявка клиента и история согласования']);
  await expect(page.locator('#delete-upcoming')).toBeHidden();await expect(page.locator('#delete-warning')).toHaveText('Восстановить их будет нельзя.');
  await page.locator('#delete-cancel').click();await page.locator('#admin-close').click();
  await page.locator(`[data-id="${second}"] button`).click();await ask(page);
  expect(await contents(page)).toEqual(['заявка клиента и история согласования','ответы гостей']);
});

test('One deletion is sent and its result takes the place of the order in the list',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const state=await cabinet(page,[record(second,'Другая заявка'),record(first,'Арман & Айгерім'),record('cccccccc','Третья заявка')],{open:first});
  let finish;const waiting=new Promise(done=>{finish=done});
  state.answer=async(route,r)=>{await waiting;return state.success(route,r,'Фото и музыка удалятся автоматически в течение нескольких минут.')};
  await ask(page);await confirm(page).evaluate(button=>{button.click();button.click()});
  await expect(confirm(page)).toHaveText('Удаляем…');await expect(confirm(page)).toBeDisabled();await expect(confirm(page)).toHaveAttribute('aria-busy','true');
  await page.keyboard.press('Escape');await expect(dialog(page)).toBeVisible();
  finish();await expect(dialog(page)).toBeHidden();await expect(page.locator('#admin-detail')).toBeHidden();
  const result=page.locator('.order-removed');
  await expect(result).toHaveText('Приглашение «Арман & Айгерім» удалено. Фото и музыка удалятся автоматически в течение нескольких минут.');
  await expect(page.locator('#admin-status')).toHaveText('Список обновлён');await expect(result).toBeFocused();await expect(result).toBeInViewport();
  expect(await page.locator('#ls>*').evaluateAll(rows=>rows.map(row=>row.dataset.id||'removed'))).toEqual([second,'removed','cccccccc']);
  expect(state.deletes).toEqual([{id:first,version:'version-1'}]);expect(new URL(page.url()).hash).toBe('');
  await expect(page.locator('#admin-statistics')).toContainText('2');await expect(page.locator('#admin-statistics-status')).toHaveText('Новая заявка: 2. Согласованная стоимость не означает получение оплаты.');
  await page.locator('#admin-refresh').click();await expect(result).toHaveCount(0);await expect(page.locator('.order-item')).toHaveCount(2);
});

test('An invitation changed meanwhile is shown again before it can be deleted',async({page})=>{
  const state=await cabinet(page,[record(first,'Арман & Айгерім',{order:published})]);
  await ask(page);const r=state.records.get(first);r.version='version-2';r.guests={total:10,answered:10};
  state.answer=(route,current)=>route.request().postDataJSON().version===current.version?state.success(route,current):route.fulfill({status:409,json:{error:'Конфликт',conflict:true}});
  await confirm(page).click();
  await expect(page.locator('#delete-error')).toContainText('Приглашение только что изменилось');await expect(page.locator('#delete-error')).toBeInViewport();
  expect(await contents(page)).toContain('ответы гостей: 10');expect(state.records.size).toBe(1);
  await confirm(page).click();await expect(page.locator('.order-removed')).toHaveText('Приглашение «Арман & Айгерім» удалено.');
  expect(state.deletes.map(d=>d.version)).toEqual(['version-1','version-2']);await expect(page.locator('#ls')).toContainText('Заявок пока нет');
});

test('After a lost answer the same button finds out whether the invitation is gone',async({page})=>{
  const state=await cabinet(page,[record(first,'Арман & Айгерім'),record(second,'Другая заявка')]);
  state.answer=route=>{state.records.delete(first);return route.abort()};
  await ask(page);await confirm(page).click();
  await expect(page.locator('#delete-error')).toHaveText('Сервер не подтвердил удаление. Нажмите «Удалить навсегда» ещё раз.');await expect(confirm(page)).toBeFocused();
  state.answer=null;await confirm(page).click();await expect(page.locator('.order-removed')).toHaveText('Приглашение «Арман & Айгерім» уже было удалено.');await expect(page.locator('.order-item')).toHaveCount(1);
  await page.locator('.order-item button').click();await ask(page);await expect(page.locator('#delete-error')).toBeEmpty();
  state.answer=route=>route.fulfill({status:403,json:{error:'Нет доступа к кабинету'}});await confirm(page).click();await expect(page.locator('#delete-error')).toHaveText('Нет доступа к кабинету');await expect(page.locator('.order-removed')).toHaveCount(0);
  // Удалена последняя заявка: в пустом кабинете остаются понятные тексты.
  state.answer=null;await confirm(page).click();await expect(page.locator('.order-item')).toHaveCount(0);await expect(page.locator('#admin-statistics-status')).toHaveText('Согласованная стоимость не означает получение оплаты.');
});

test('An order deleted by the client is explained in its place instead of opening',async({page})=>{
  await page.setViewportSize({width:390,height:664});
  const state=await cabinet(page,[record(second,'Другая заявка'),record(first,'Арман & Айгерім'),record('cccccccc','Третья заявка')],{open:null});state.records.delete(first);
  await page.locator(`[data-id="${first}"] button`).click();const result=page.locator('.order-removed');
  await expect(result).toHaveText('Заявка не найдена');await expect(page.locator('#admin-status')).toHaveText('Список обновлён');await expect(result).toBeFocused();await expect(result).toBeInViewport();await expect(page.locator('#admin-detail')).toBeHidden();
  expect(await page.locator('#ls>*').evaluateAll(rows=>rows.map(row=>row.dataset.id||'removed'))).toEqual([second,'removed','cccccccc']);
  await page.locator(`[data-id="${second}"] button`).click();await expect(page.locator('#admin-detail')).toBeVisible();await expect(result).toHaveCount(0);
});

test('A notification link to a deleted order explains where it went',async({page})=>{
  await cabinet(page,[record(second,'Другая заявка')],{open:null,path:'/admin#order='+first});
  await expect(page.locator('.order-removed')).toHaveText('Заявка не найдена');await expect(page.locator('.order-item')).toHaveCount(1);await expect(page.locator('#admin-detail')).toBeHidden();
});

test('Deleting the only order of the second page returns to the first one',async({page})=>{
  const many=Array.from({length:21},(_,n)=>record((n+1).toString(16).padStart(8,'0'),'Заявка '+(n+1)));
  const state=await cabinet(page,many,{open:null});await page.locator('#admin-next').click();await expect(page.locator('.order-item')).toHaveCount(1);
  await page.locator('.order-item button').click();await ask(page);await confirm(page).click();
  await expect(page.locator('.order-item')).toHaveCount(20);await expect(page.locator('.order-removed')).toContainText('«Заявка 21» удалено');await expect(page.locator('#admin-range')).toHaveText('1–20');expect(state.lists.at(-1)).toBe(0);
});

test('The confirmation fits a narrow phone with long names',async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await cabinet(page,[record(first,'Н'.repeat(80),{order:published})]);await ask(page);
  expect(await dialog(page).evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(0);
  for(const id of ['#delete-confirm','#delete-cancel'])expect((await page.locator(id).boundingBox()).height).toBeGreaterThanOrEqual(44);
  await confirm(page).scrollIntoViewIfNeeded();await expect(confirm(page)).toBeInViewport();
});
