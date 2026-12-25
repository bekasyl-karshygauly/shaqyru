import {mountDeletion} from './invitation-delete.js';

// Удаление приглашения клиентом: запись на сервере, если она есть, и черновик в этом браузере.
export function mountClientDelete({button,state,saved,request,queue,pause,resume,forget}){
  const t=(ru,kz)=>state().lang==='kz'?kz:ru,address=()=>'/api/inv/'+state().id;
  const local=()=>({id:state().id,data:state(),guests:{total:0,answered:0}});
  // Автосохранение между проверкой и удалением сменило бы версию, а первое сохранение ещё и создало бы запись на сервере.
  const alone=task=>{pause();return queue(()=>{pause();return task()})};
  const unlessGone=error=>{if(error.status!==404)throw error;return null};
  async function check(){
    const latest=await alone(()=>saved()?request('GET',address()+'/status').catch(unlessGone):null);
    if(!latest)return local();
    const current={...local(),onServer:true,version:latest.version,order:latest.order,paid:latest.paid,data:{...latest.data,names:state().names}};
    if(!latest.paid)return current;
    const [guests,review]=await Promise.allSettled(['/guests','/review'].map(part=>request('GET',address()+part)));
    return {...current,guests:guests.value&&{total:guests.value.length,answered:guests.value.filter(guest=>guest.status).length},review:review.value?.status};
  }
  async function remove({onServer,version}){
    if(onServer){const result=await alone(()=>request('DELETE',address(),{version}).catch(unlessGone));if(result&&result.deleted!==true)throw new Error('No confirmation')}
    await forget();return {deleted:true};
  }
  mountDeletion({
    button,lang:()=>state().lang,getCurrent:local,check,checkFirst:true,remove,onCancel:resume,
    items:({order})=>[t('тексты и оформление вместе с черновиком в этом браузере','мәтіндер мен безендіру, осы браузердегі нобаймен бірге'),order&&t('заявка и история согласования','өтінім мен келісу тарихы')],
    advice:({order,paid,data})=>paid?(data.closed?'':t('Чтобы только закрыть доступ гостям, нажмите «Отмена» и отметьте «Закрыть приглашение для гостей».','Тек қонақтарға жабу үшін «Болдырмау» түймесін басып, «Қонақтарға шақыруды жабу» белгісін қойыңыз.')):
      order&&!order.archivedAt&&order.status!=='rejected'?t('Заявка исчезнет и у организатора. Если вы отменяете заказ, предупредите его.','Өтінім ұйымдастырушыда да жоғалады. Тапсырыстан бас тартсаңыз, оған хабарлаңыз.'):'',
    onDeleted:()=>location.replace('/library.html#deleted'),
  });
}
