import {eventInstant} from './event-tools.js';
import {element} from './order-components.js';

// Подтверждение удаления, общее для кабинета и редактора: перечисляет, что исчезнет,
// и удаляет только показанную версию. Об успехе сообщает страница, открывшая окно.
export function mountDeletion({button,getCurrent,check,checkFirst=false,items,advice,remove,onDeleted,onCancel,lang=()=>'ru'}){
  const t=(ru,kz)=>lang()==='kz'?kz:ru,dialog=element('dialog','','order-dialog');
  dialog.id='delete-dialog';dialog.setAttribute('aria-labelledby','delete-title');dialog.setAttribute('aria-describedby','delete-warning');
  dialog.innerHTML='<h2 id="delete-title"></h2><p id="delete-upcoming" hidden></p><div role="status" aria-atomic="true"><p id="delete-intro"></p><ul id="delete-contents"></ul></div><p id="delete-warning"></p><div class="order-actions"><button class="go" id="delete-confirm" type="button"></button><button class="gh" id="delete-cancel" type="button"></button></div><p id="delete-error" class="order-error" role="alert"></p>';
  document.body.append(dialog);
  const part=name=>dialog.querySelector('#delete-'+name),confirm=part('confirm'),cancel=part('cancel'),error=part('error');
  let active=null,checked=false,working=false;
  const published=({order,paid})=>!!(order?.publishedAt||paid);
  function contents(current){
    const {id,data,guests,review}=current,photos=new Set([data.photo,data.introPhoto,...(data.story||[]).map(p=>p.src)].filter(src=>/^(?:\/uploads\/|data:)/.test(src||'')));
    return [...items(current),
      !guests?t('ответы гостей','қонақтардың жауаптары'):guests.answered&&t('ответы гостей: ','қонақтардың жауаптары: ')+guests.answered,
      guests?.total>guests?.answered&&t('гости без ответа: ','жауап бермеген қонақтар: ')+(guests.total-guests.answered),
      photos.size&&t('фотографии: ','фотолар: ')+photos.size,
      id&&String(data.mus).includes(id)&&t('загруженная музыка','жүктелген музыка'),
      review&&t('отзыв о заказе','тапсырыс туралы пікір')+(review==='approved'?t(', он исчезнет и с главной страницы',', ол басты беттен де жоғалады'):''),
      published(current)&&t('гостевая ссылка','қонақтарға арналған сілтеме')].filter(Boolean);
  }
  function render(){
    const {data}=active,timeZone=data.zone||'Asia/Almaty',event=data.date&&eventInstant(data.date,data.time||'23:59',timeZone),upcoming=part('upcoming');
    part('title').textContent=data.names?t('Удалить приглашение «'+data.names+'»?','«'+data.names+'» шақыруын өшіресіз бе?'):t('Удалить приглашение?','Шақыруды өшіресіз бе?');
    upcoming.hidden=!(checked&&published(active)&&event>new Date());
    if(!upcoming.hidden){
      // Казахских названий месяцев нет во многих браузерах: берём их из card.js.
      const [year,month,day]=data.date.split('-').map(Number);
      upcoming.textContent=lang()==='kz'?'Мереке әлі алда: '+year+' жылғы '+day+' '+MN.kz[month-1].toLowerCase()+'. Қонақтар шақыруды аша алмайды және жауап бере алмайды.':
        'Праздник '+event.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone})+' ещё впереди. Гости больше не смогут открыть приглашение и ответить.';
    }
    part('intro').textContent=checked?t('Навсегда исчезнут:','Біржола өшеді:'):t('Проверяем, что исчезнет…','Не өшетінін тексеріп жатырмыз…');
    part('contents').replaceChildren(...(checked?contents(active):[]).map(line=>element('li',line)));
    part('warning').textContent=checked?[t('Восстановить их будет нельзя.','Оларды қалпына келтіру мүмкін болмайды.'),advice(active)].filter(Boolean).join(' '):'';
    buttons();
  }
  function buttons(){confirm.disabled=working||!checked;cancel.disabled=working;confirm.textContent=working?t('Удаляем…','Өшіріп жатырмыз…'):t('Удалить навсегда','Біржола өшіру');confirm.setAttribute('aria-busy',String(working));cancel.textContent=t('Отмена','Болдырмау')}
  // Пока шла проверка, окно могли закрыть или открыть заново: такой ответ уже не нужен.
  async function refresh(){const opened=active,fresh=await check(opened);if(active!==opened)return;active=fresh;checked=true;render()}
  button.onclick=async()=>{
    active=getCurrent();if(!active)return;
    working=false;checked=!checkFirst;error.textContent='';render();dialog.showModal();cancel.focus();
    if(checked)return;
    const opened=active;try{await refresh()}catch(failure){if(active===opened){part('intro').textContent='';error.textContent=failure.status<500?failure.message:t('Не удалось проверить приглашение. Проверьте подключение, закройте это окно и попробуйте ещё раз.','Шақыруды тексеру мүмкін болмады. Байланысты тексеріп, осы терезені жабыңыз да, қайталап көріңіз.')}}
  };
  cancel.onclick=()=>dialog.close();
  // Запрос уже отправлен: закрытое окно создало бы впечатление, что удаление отменено.
  dialog.addEventListener('cancel',event=>{if(working)event.preventDefault()});
  dialog.addEventListener('close',()=>{if(working)return dialog.showModal();const cancelled=active;active=null;if(cancelled)onCancel?.()});
  confirm.onclick=async()=>{
    if(working||!checked||!active)return;
    const current=active;let done=null;working=true;error.textContent='';buttons();
    try{
      const result=await remove(current);if(result?.deleted!==true)throw new Error('No confirmation');done=result;
    }catch(failure){
      if(failure.status===404)done={already:true};
      else{
        // Без ответа неизвестно, успел ли сервер удалить запись. Повтор безопасен: второй раз удалять нечего.
        error.textContent=failure.status<500?failure.message:t('Сервер не подтвердил удаление. Нажмите «Удалить навсегда» ещё раз.','Сервер өшіруді растамады. «Біржола өшіру» түймесін қайта басыңыз.');
        if(failure.status===409)try{await refresh();error.textContent=t('Приглашение только что изменилось. Список выше обновлён: проверьте его и подтвердите удаление ещё раз.','Шақыру жаңа ғана өзгерді. Жоғарыдағы тізім жаңартылды: оны тексеріп, өшіруді қайта растаңыз.')}catch(reason){error.textContent=reason.message}
      }
    }
    if(done)return onDeleted(current,done,()=>{active=null;working=false;dialog.close()});
    working=false;buttons();confirm.focus();
  };
}
