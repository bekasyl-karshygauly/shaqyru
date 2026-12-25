import {mountEditorNavigation} from './editor-tabs.js';
// Presentation and navigation only. Invitation data belongs to the editor.
export function mountDesignStudio({state}){
  const $=s=>document.querySelector(s),t=(ru,kz)=>state().lang==='kz'?kz:ru;
  const copy={editorTitle:['Здесь начинается ваш праздник','Мерекеңіз осы жерден басталады'],editorIntro:['Выберите дизайн, добавьте детали — и приглашение оживёт.','Дизайнды таңдап, мәліметтерді қосыңыз — шақыруыңыз дайын болады.'],preview:['Ваше приглашение','Сіздің шақыруыңыз'],live:['ПРЕДПРОСМОТР','АЛДЫН АЛА ҚАРАУ'],previewHint:['Изменения сразу видны здесь','Өзгерістер осы жерде бірден көрінеді'],empty:['Нет подходящих дизайнов. Попробуйте другое название или категорию.','Сәйкес дизайн табылмады. Басқа атауды немесе санатты таңдаңыз.']};
  const preview=document.createElement('div');preview.className='preview-heading';preview.innerHTML='<div><span class="eyebrow" data-copy="live"></span><h2 data-copy="preview"></h2></div><span class="live-dot" aria-hidden="true"></span>';$('#pvw-col').prepend(preview);
  const note=document.createElement('p');note.className='preview-note';note.dataset.copy='previewHint';$('#pv').after(note);
  const search=document.createElement('div');search.className='template-search';search.innerHTML='<label for="template-search"></label><div><input id="template-search" type="search" autocomplete="off"><span id="template-count" role="status"></span></div>';$('#design-tools').prepend(search);
  const empty=document.createElement('p');empty.className='template-empty';empty.dataset.copy='empty';empty.hidden=true;$('#gal').after(empty);
  const tools=$('#design-tools'),toolsToggle=$('#design-tools-toggle');
  toolsToggle.onclick=()=>{tools.hidden=!tools.hidden;toolsToggle.setAttribute('aria-expanded',String(!tools.hidden));filter()};
  const occasion=$('#template-occasion');occasion.onchange=()=>$('#ev').querySelector(`[data-i="${occasion.value}"]`).click();
  function syncOccasion(){
    const chips=[...$('#ev').querySelectorAll('[data-i]')],names=chips.map(b=>b.querySelector('.ev-lbl').textContent);
    if(names.some((name,i)=>occasion.options[i]?.text!==name))occasion.replaceChildren(...chips.map((b,i)=>new Option(names[i],b.dataset.i)));
    occasion.value=chips.find(b=>b.classList.contains('on'))?.dataset.i??'';
  }
  const navigation=mountEditorNavigation({state});
  const observers=[],galleryVisibility=new Map();
  const galleryObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{for(const entry of entries){galleryVisibility.set(entry.target,entry.isIntersecting);entry.target.toggleAttribute('data-motion-offscreen',document.hidden||!entry.isIntersecting)}},{rootMargin:'120px'});
  function watchGallery(){const current=new Set($('#gal').querySelectorAll('button.g'));for(const node of galleryVisibility.keys())if(!current.has(node)){galleryObserver?.unobserve(node);galleryVisibility.delete(node)}for(const node of current)if(!galleryVisibility.has(node)){galleryVisibility.set(node,!galleryObserver);if(galleryObserver){node.toggleAttribute('data-motion-offscreen',true);galleryObserver.observe(node)}}}
  const pageVisibility=()=>{for(const [node,visible]of galleryVisibility)node.toggleAttribute('data-motion-offscreen',document.hidden||!visible)};
  document.addEventListener('visibilitychange',pageVisibility);
  let favoriteFilter={only:false,ids:[]};$('#gal').addEventListener('favoriteschange',e=>{favoriteFilter=e.detail;filter()});
  function filter(){const query=$('#template-search').value.trim().toLocaleLowerCase();let count=0;$('#gal').querySelectorAll('button.g').forEach(b=>{b.hidden=!b.querySelector(':scope>b').textContent.toLocaleLowerCase().includes(query)||(favoriteFilter.only&&!favoriteFilter.ids.includes(Number(b.dataset.i)));if(!b.hidden)count++});const found=t(`${count} из 30`,`${count} / 30`);$('#template-count').textContent=found;empty.hidden=count>0;
    // A folded filter still says that it is on.
    if(tools.hidden&&(query||favoriteFilter.only))toolsToggle.textContent=t('Поиск: ','Іздеу: ')+found;else{const rest=document.createElement('span');rest.className='tools-rest';rest.textContent=t(' и сравнение',' және салыстыру');toolsToggle.replaceChildren(t('Поиск','Іздеу'),rest)}}
  $('#template-search').addEventListener('input',filter);const galleryChanges=new MutationObserver(()=>{filter();watchGallery()});galleryChanges.observe($('#gal'),{childList:true});observers.push(galleryChanges);watchGallery();
  function translate(){
    document.querySelectorAll('[data-copy]').forEach(el=>{const pair=copy[el.dataset.copy];if(pair)el.textContent=pair[state().lang==='kz'?1:0]});
    $('.skip-editor').textContent=t('К редактору','Редакторға өту');$('.editor-breadcrumb').textContent=t('← На главную','← Басты бетке');
    const nav=$('.editor-site-nav').children;['Главная|Басты бет','Мои приглашения|Менің шақыруларым','Создать приглашение|Шақыру жасау'].forEach((pair,i)=>nav[i].textContent=t(...pair.split('|')));
    search.querySelector('label').textContent=t('Найти свой дизайн','Өз дизайныңызды табыңыз');$('#template-search').placeholder=t('Название дизайна…','Дизайн атауы…');$('label[for="template-occasion"]').textContent=t('Повод','Мереке');navigation.translate();filter();try{localStorage.setItem('shq-language',state().lang)}catch{}
  }
  const languageChanges=new MutationObserver(translate);languageChanges.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});observers.push(languageChanges);
  for(const id of ['ev','fl','gal','covg','animg','fxg','top-lang','lg']){const group=$('#'+id),sync=()=>{group.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.classList.contains('on'))));if(id==='ev')syncOccasion()};const changes=new MutationObserver(sync);changes.observe(group,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});observers.push(changes);sync()}
  translate();
  const dispose=event=>{if(event?.persisted)return;galleryObserver?.disconnect();navigation.destroy();observers.forEach(value=>value.disconnect());document.removeEventListener('visibilitychange',pageVisibility);window.removeEventListener('pagehide',dispose)};window.addEventListener('pagehide',dispose);
  return {navigation,destroy:()=>dispose()};
}
