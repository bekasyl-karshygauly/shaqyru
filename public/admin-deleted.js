import {element} from './order-components.js';
import {orderStatus,money} from './order-model.js';

// Заявки, которые удалили сами клиенты. Сервер хранит запись 30 дней или пока организатор её не уберёт.
export function mountDeletedOrders({api,fallback}){
  const host=element('details','','deleted-orders');host.id='admin-deleted';host.hidden=true;
  host.innerHTML='<summary><h2></h2></summary><p>Вместе с заявкой стёрты приглашение, контакты и ответы гостей, восстановить их нельзя. Запись исчезнет через 30 дней или сразу, если нажать «Убрать».</p><ul></ul><p class="order-error" role="alert"></p>';
  document.querySelector('#admin-orders').prepend(host);
  const list=host.querySelector('ul'),error=host.querySelector('.order-error'),dismissed=new Set();
  let items=[],shown='',request=0;
  const when=(at,time)=>new Date(at).toLocaleString('ru-RU',{dateStyle:'short',...time});
  function row(order){
    const item=element('li'),info=element('div'),button=element('button','Убрать','gh'),names=order.names||'Приглашение без имён';
    item.dataset.deleted=order.id;button.type='button';button.setAttribute('aria-label','Убрать запись: '+names);button.onclick=()=>dismiss(order.id,button);
    info.append(element('p','Клиент: '+(order.client||'имя не указано')),
      element('p','До удаления: '+orderStatus(order.status)+(order.archived?' · Архив':'')+(order.price===null?'':' · '+money(order.price))),
      element('p',(order.submittedAt?'Отправлено '+when(order.submittedAt)+' · ':'')+'Удалено '+when(order.deletedAt,{timeStyle:'short'})));
    item.append(element('h3',names),info,button);return item;
  }
  function render(next){
    items=next.filter(order=>!dismissed.has(order.id));
    // Список проверяется каждые 30 секунд: без изменений он остаётся на месте вместе с фокусом.
    const state=JSON.stringify(items);if(state===shown)return;shown=state;
    const focused=list.contains(document.activeElement)&&document.activeElement.closest('li').dataset.deleted;
    host.querySelector('h2').textContent=items.length===1?'Клиент удалил заявку':'Клиенты удалили заявки: '+items.length;
    list.replaceChildren(...items.map(row));error.textContent='';
    if(host.hidden)host.open=items.length<4;host.hidden=!items.length;
    if(focused)list.querySelector(`[data-deleted="${focused}"] button`)?.focus({preventScroll:true});
  }
  async function dismiss(id,button){
    button.disabled=true;error.textContent='';
    try{
      await api('/api/admin/deleted-orders/'+id,{method:'DELETE'});
      const index=items.findIndex(order=>order.id===id),here=[button,document.body].includes(document.activeElement);
      // Ответ на более раннюю проверку мог ещё содержать эту запись.
      dismissed.add(id);render(items);
      if(here)((list.children[index]||list.lastElementChild)?.querySelector('button')||fallback).focus({preventScroll:true});
    }catch(failure){error.textContent=failure.message;button.disabled=false;button.focus({preventScroll:true})}
  }
  return {
    async refresh(){const id=++request,result=await api('/api/admin/deleted-orders');if(id===request)render(result.items)},
    lock(){request++;render([])},
  };
}
