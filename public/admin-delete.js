import {eventInstant} from './event-tools.js';
import {element} from './order-components.js';
import {money} from './order-model.js';

// Удаление приглашения: кнопка внизу заявки и отдельное подтверждение, в котором
// перечислено, что именно исчезнет. Об успехе сообщает список заявок.
export function mountAdminDelete({getCurrent,remove,reload,onDeleted}){
  const $=s=>document.querySelector(s),dialog=$('#admin-delete-dialog'),confirm=$('#admin-delete-confirm'),cancel=$('#admin-delete-cancel'),error=$('#admin-delete-error');
  let working=false;
  const name=data=>data.names?' «'+data.names+'»':'';
  function contents({id,data,order,guests,review}){
    const photos=new Set([data.photo,data.introPhoto,...(data.story||[]).map(p=>p.src)].filter(src=>/^(?:\/uploads\/|data:)/.test(src||'')));
    return ['заявка клиента и история согласования',
      Number.isInteger(order.approval?.price)&&'согласованная стоимость в статистике: '+money(order.approval.price),
      !guests?'ответы гостей':guests.answered&&'ответы гостей: '+guests.answered,
      guests?.total>guests?.answered&&'гости без ответа: '+(guests.total-guests.answered),
      photos.size&&'фотографии: '+photos.size,
      String(data.mus).includes(id)&&'загруженная музыка',
      review&&'отзыв клиента'+(review==='approved'?', он исчезнет и с главной страницы':''),
      order.publishedAt&&'гостевая ссылка'].filter(Boolean);
  }
  function render(){
    const current=getCurrent(),{data,order}=current,timeZone=data.zone||'Asia/Almaty',event=data.date&&eventInstant(data.date,data.time||'23:59',timeZone);
    $('#admin-delete-title').textContent='Удалить приглашение'+name(data)+'?';
    const upcoming=$('#admin-delete-upcoming');upcoming.hidden=!(order.publishedAt&&event>new Date());
    upcoming.textContent=upcoming.hidden?'':'Праздник '+event.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone})+' ещё впереди. Гости больше не смогут открыть приглашение и ответить.';
    $('#admin-delete-contents').replaceChildren(...contents(current).map(line=>element('li',line)));
    $('#admin-delete-warning').textContent='Восстановить их будет нельзя.'+(order.archivedAt?'':' Если заказ ещё может понадобиться, перенесите его в архив.');
  }
  function busy(value){working=value;confirm.disabled=cancel.disabled=value;confirm.textContent=value?'Удаляем…':'Удалить навсегда';confirm.setAttribute('aria-busy',String(value))}
  $('#admin-delete').onclick=()=>{if(!getCurrent())return;error.textContent='';busy(false);render();dialog.showModal();cancel.focus()};
  cancel.onclick=()=>dialog.close();
  // Запрос уже отправлен: закрытие окна создало бы впечатление, что удаление отменено.
  dialog.addEventListener('cancel',e=>{if(working)e.preventDefault()});
  confirm.onclick=async()=>{
    const active=getCurrent();if(working||!active)return;
    busy(true);error.textContent='';let message;
    try{
      const result=await remove(active);if(result?.deleted!==true)throw new Error('No confirmation');
      message='Приглашение'+name(active.data)+' удалено.'+(result.note?' '+result.note:'');
    }catch(e){
      if(e.status===404)message='Приглашение'+name(active.data)+' уже было удалено.';
      else{
        // Без ответа неизвестно, успел ли сервер удалить запись. Повтор безопасен: второй раз удалять нечего.
        error.textContent=e.status<500?e.message:'Сервер не подтвердил удаление. Нажмите «Удалить навсегда» ещё раз.';
        if(e.conflict)try{await reload(active);render();error.textContent='Приглашение только что изменилось. Список выше обновлён: проверьте его и подтвердите удаление ещё раз.'}catch(failure){error.textContent=failure.message}
      }
    }
    busy(false);
    if(message){dialog.close();onDeleted(active,message)}else confirm.focus();
  };
}
