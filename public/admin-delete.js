import {mountDeletion} from './invitation-delete.js';
import {money} from './order-model.js';

// Удаление заявки организатором. Кнопка стоит внизу заявки, об успехе сообщает список.
export function mountAdminDelete({getCurrent,remove,reload,onDeleted}){
  mountDeletion({
    button:document.querySelector('#admin-delete'),getCurrent,remove,
    check:async active=>{await reload(active);return getCurrent()},
    items:({order})=>['заявка клиента и история согласования',Number.isInteger(order.approval?.price)&&'согласованная стоимость в статистике: '+money(order.approval.price)],
    advice:({order})=>order.archivedAt?'':'Если заказ ещё может понадобиться, перенесите его в архив.',
    onDeleted(active,{already,note},close){
      const invitation='Приглашение'+(active.data.names?' «'+active.data.names+'»':'');close();
      onDeleted(active,already?invitation+' уже было удалено.':invitation+' удалено.'+(note?' '+note:''));
    },
  });
}
