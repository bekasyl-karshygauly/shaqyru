import {test,expect} from '@playwright/test';

const guest=lang=>({data:{lang,names:'Арман и Айгерім',date:'2027-07-24',time:'17:00',place:'Rixos',dsg:0,ev:0,anim:'none',scene:'none'},preview:false,guest:null});
test.beforeEach(async({page})=>{await page.route('https://fonts.g*/**',route=>route.abort())});

test('the data page follows the site language and switches on the spot',async({page})=>{
  await page.setViewportSize({width:360,height:640});await page.goto('/');await page.locator('[data-lang=kz]').click();
  await page.locator('.site-footer').getByRole('link',{name:'Деректер қалай сақталады'}).click();
  await expect(page.getByRole('heading',{level:1})).toHaveText('Деректер қалай сақталады');await expect(page).toHaveTitle('Деректер қалай сақталады — Шақыру');
  await page.getByRole('button',{name:'РУС'}).click();await expect(page.getByRole('heading',{level:1})).toHaveText('Как хранятся данные');await expect(page.locator('html')).toHaveAttribute('lang','ru');
  await expect(page.locator('[data-support-contacts] h2')).toHaveText('Нужна помощь?');await expect(page.getByRole('button',{name:'РУС'})).toHaveAttribute('aria-pressed','true');
  await page.reload();await expect(page.getByRole('heading',{level:1})).toHaveText('Как хранятся данные');
  // A guest arrives in the language of the invitation; their own choice stays as it was.
  await page.goto('/privacy?lang=kz');await expect(page.getByRole('heading',{level:1})).toHaveText('Деректер қалай сақталады');expect(await page.evaluate(()=>localStorage.getItem('shq-language'))).toBe('ru');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

test('a wrong nested address shows a complete page in both languages',async({page})=>{
  await page.setViewportSize({width:320,height:568});const response=await page.goto('/some/cut/link');expect(response.status()).toBe(404);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Бет табылмады Страница не найдена');
  expect(await page.locator('.lost-page>img').evaluate(image=>image.complete&&image.naturalWidth>0)).toBe(true);
  await expect(page.locator('[data-support-contacts] a')).toHaveText(['WhatsApp','Telegram']);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link',{name:'Басты бет / На главную'}).click();await expect(page).toHaveURL(/\/$/);
});

for(const [status,kk,ru,retry] of [[402,'Шақыру әлі жарияланбаған','Приглашение ещё не опубликовано',true],[404,'Шақыру табылмады','Приглашение не найдено',false],[410,'Шақыру жабылған','Приглашение закрыто',false],[500,'Шақыру ашылмады','Не удалось открыть приглашение',true]])test(`a guest understands why the invitation does not open: ${status}`,async({page})=>{
  await page.route('**/api/i/**',route=>route.fulfill({status,json:{error:'Внутренний текст'}}));await page.goto('/i/12345678');
  const message=page.getByRole('alert');await expect(message.locator('h1')).toHaveText(kk);await expect(message.locator('h2')).toHaveText(ru);await expect(message).not.toContainText('Внутренний текст');
  await expect(page.locator('a[href="/create"]')).toHaveCount(0);await expect(message.getByRole('button',{name:'Жаңарту / Обновить'})).toHaveCount(retry?1:0);
});

test('an outdated preview leads back to the editor',async({page})=>{
  await page.goto('/preview#old');await expect(page.getByRole('alert')).toContainText('Предпросмотр не открылся');await expect(page.getByRole('link',{name:'Редакторға / В редактор'})).toHaveAttribute('href','/create');
});

for(const [lang,text,link] of [['ru','Ответ увидят хозяева праздника.','Как хранятся данные'],['kz','Жауабыңызды той иелері көреді.','Деректер қалай сақталады']])test(`the answer form says who sees the answer (${lang})`,async({page})=>{
  await page.route('**/api/i/**',route=>route.fulfill({json:guest(lang)}));await page.goto('/i/12345678');
  const note=page.locator('.rsvp-data-note');await expect(note).toContainText(text);await expect(note.getByRole('link',{name:link})).toHaveAttribute('href','/privacy?lang='+lang);
});

test('the order form explains the contacts and keeps the entered data',async({page})=>{
  await page.goto('/create?lang=ru');await page.locator('#top-lang [data-l="ru"]').click();await page.locator('#buy').click();await page.locator('#order-name').fill('Айгерім');
  const link=page.locator('#order-contact-note').getByRole('link',{name:'Как хранятся данные'}),popup=page.waitForEvent('popup');await link.click();
  await expect((await popup).getByRole('heading',{level:1})).toHaveText('Как хранятся данные');await expect(page.locator('#order-name')).toHaveValue('Айгерім');
});
