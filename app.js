'use strict';
(() => {
const $=s=>document.querySelector(s), {sections,db,model}=Hybrid, {fields,keys,uid}=model;
const { groupMembers } = Hybrid.historyFacts;
const {validateDefinition,validateEditing,validateBackup}=Hybrid.backup;
const planImport=(backup,current)=>Hybrid.backup.planImport(backup,current,catalog,editingState());
const clone=x=>JSON.parse(JSON.stringify(x)), names=Object.fromEntries(fields.map(f=>[f[0],f]));
const rotationSwingId='kb-rotational-swing';
let history=[],draft=model.empty(),catalog=[],templates=[],legacySnapshot,ready=null,busy=false,pickerSection,pickerGroupId,editingGroupId,groupSectionId,editingWorkoutId,editingOriginalDraft,editingBase,pendingImport,waitingWorker,queue=Promise.resolve(),toastTimer,undoAction;
let writeBlocked=false, conflictCopy=null, conflictId=null, conflictSaved=false, conflictDownloaded=false, conflictPersistence=Promise.resolve();
const weeklyStorage=Hybrid.weeklyStorage;
let weeklyData={}, weeklyPending;

const collapsedExercises=new Set();let currentBlock=null;const circuitRounds=new Map();
const compactEntries=new WeakMap();
const workoutBlocks=new Set(['skill','lower','upper','capacity']);
const isWorkoutBlock=()=>workoutBlocks.has(currentBlock);
const blockStatus=(id,view=timerView())=>activeTimerBlock(view)===id?'running':
 view?.blocks[id]?.status==='finished'?'finished':timerBlockTotal(id,view)!==null?'paused':'idle';
const preparingWorkoutBlock=()=>isWorkoutBlock()&&!editingWorkoutId&&!draft.sectionTiming?.[currentBlock]?.firstStartedAt;
const workoutEntryBlocked=()=>preparingWorkoutBlock()||
 (isWorkoutBlock()&&!editingWorkoutId&&needsTimerRecovery());
const blockId=(id,exerciseId)=>id==='strength'?Hybrid.blockForExercise(exerciseId):id;
const sectionDefinition=id=>[...sections,...Hybrid.legacySections].find(section=>section.id===id);
const el=(tag,value='',className='')=>{const e=document.createElement(tag);e.textContent=value;e.className=className;return e};
const btn=(value,action,className='text-button',aria='')=>{const e=el('button',value,className);e.type='button';if(aria)e.setAttribute('aria-label',aria);e.onclick=action;return e};
function feedback(node,text,state=''){
 node.dataset.feedback=state;
 node.textContent=text;
}
const count=w=>w.sections.reduce((n,s)=>n+s.exercises.length,0),empty=w=>!count(w)&&!w.note&&!w.sessionRpe&&!Object.keys(w.sectionRpe||{}).length&&!(w.groups?.length)&&!Hybrid.timing.has(w);
const sorted=()=>[...history].sort((a,b)=>b.date.localeCompare(a.date)||b.completedAt.localeCompare(a.completedAt));
const dateLabel=s=>new Date(s+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
const fmt=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(n);
const formatResultNumber=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:20}).format;
const exerciseLabel=exercise=>Hybrid.exerciseDisplayName(exercise.exerciseId,exercise.name);
const matches=(w,id)=>w.sections.flatMap(s=>s.exercises).filter(e=>e.exerciseId===id);
function variantsFor(id,def){const seen=new Set(),values=[];for(const value of [...sorted().flatMap(workout=>matches(workout,id).map(exercise=>exercise.variant).filter(Boolean)),...(def.variants||[]),...(Hybrid.defaultVariants?.[id]||[])]){const key=value.toLocaleLowerCase('ru').trim();if(key&&!seen.has(key)){seen.add(key);values.push(value)}}return values}
function latest(id,variant=null){for(const w of sorted()){if(w.id===editingWorkoutId||w.date>(editingBase?.date||draft.date))continue;const found=matches(w,id).filter(e=>variant===null||(e.variant||'')===variant);if(found.length)return{workout:w,exercise:found[found.length-1]}}return null}
const basisNames={total:'вес общий',perHand:'вес на руку',perImplement:'вес на снаряд'};
const bodyweightNames={self:'свой вес',weighted:'с доп. весом',assisted:'с помощью'};
function result(r,profile=null){const parts=fields.filter(([key])=>r[key]!==undefined&&r[key]!=='').map(([key,label,unit])=>(key==='weightKg'&&profile?Hybrid.recording.weightLabel(profile).replace(', кг','').toLowerCase():label.toLowerCase())+' '+(key==='durationSec'?model.formatDuration(r[key]):fmt(Number(r[key])))+(key==='durationSec'?' мин:сек':unit?' '+unit:''));if(!profile&&r.weightKg!==undefined&&r.weightBasis)parts.push(basisNames[r.weightBasis]);if(r.bodyweightMode)parts.push(bodyweightNames[r.bodyweightMode]);if(r.sets!==undefined)parts.push('подходы '+fmt(model.setCount(r)));if(r.note)parts.push(r.note);if(r.circuitRound)parts.unshift('Круг '+r.circuitRound);return parts.join(' · ')||'Без параметров'}
function allProfiles(){return Hybrid.coach.profiles(catalog)}
function traitsFor(id){return allProfiles().find(p=>p.id===id)||null}
function traitText(id){const p=traitsFor(id);if(!p)return'';return [p.patterns.map(k=>Hybrid.traitLabels.patterns[k]).join(', '),p.primaryQualities.map(k=>Hybrid.traitLabels.qualities[k]).join(', ')].filter(Boolean).join(' · ')}
function choices(title,items,values=[]){const box=el('details','','profile-choices');box.append(el('summary',title));for(const [key,label] of items){const wrap=el('label'),input=document.createElement('input');input.type='checkbox';input.value=key;input.checked=values.includes(key);wrap.append(input,document.createTextNode(label));box.append(wrap)}return box}
function selected(box){return [...box.querySelectorAll('input:checked')].map(input=>input.value)}
function selectControl(label,items,value=''){const wrap=el('label',label,'profile-control'),input=document.createElement('select');items.forEach(([key,name])=>input.add(new Option(name,key)));input.value=value;wrap.append(input);return {wrap,input}}
function renderLibrarySettings(){const root=$('#personalization');if(!root)return;root.replaceChildren();
 const search=document.createElement('input');search.type='search';search.placeholder='Название упражнения';search.id='library-search';search.setAttribute('aria-label','Найти в библиотеке');root.append(search);const select=document.createElement('select');select.id='profile-exercise';select.setAttribute('aria-label','Упражнение для настройки');root.append(select);const editor=el('div');root.append(editor);
 const refill=()=>{const previous=select.value;select.replaceChildren(new Option('Выбери упражнение',''));Hybrid.activeExerciseIds.map(id=>Hybrid.exerciseProfiles[id]).filter(p=>p.name.toLocaleLowerCase('ru').includes(search.value.toLocaleLowerCase('ru'))).sort((a,b)=>a.name.localeCompare(b.name,'ru')).forEach(p=>select.add(new Option(p.name,p.id)));select.value=[...select.options].some(o=>o.value===previous)?previous:'';renderEditor()};
 function renderEditor(){editor.replaceChildren();if(!select.value)return;const p=allProfiles().find(p=>p.id===select.value),def=definition(p.id,p.name),form=document.createElement('form');form.id='profile-form';
 const status=selectControl('Видимость',[['main','Активное'],['hidden','Скрытое']],p.status==='hidden'?'hidden':'main');status.input.id='profile-status';form.append(status.wrap);
 const recordingHint={
  'interval-run':'Ускорения или интервальный таймер.',
  'trap-bar-farmer-carry':'Укажи суммарный вес всех переносимых снарядов.',
  press:'Укажи общий вес штанги вместе с грифом и число повторений.',
  'trap-bar-deadlift':'Укажи общий вес вместе с трэп-грифом.',
  [Hybrid.muscleUpId]:'Успешные повторения и дополнительный вес при наличии.',
  [Hybrid.explosiveLiftId]:'Общий вес штанги и успешные повторения.'
 }[p.id];
 const block=selectControl('Блок',[['','Не указывать'],...sections.map(s=>[s.id,s.title])],blockId(p.sectionId)||'');block.input.disabled=true;form.append(block.wrap);
 const entry=recordingHint?null:recordingEditor(def);
 form.append(entry?.root||el('p',recordingHint,'muted'));
 const variants=[...new Set([...variantsFor(def.id,def),def.defaultVariant].filter(v=>v&&!(def.id==='run'&&v==='Интервалы')))],variant=selectControl('Вариант',[['','Без уточнения'],...variants.map(v=>[v,v])],def.defaultVariant||'');variant.input.id='profile-variant';form.append(variant.wrap);
 const patterns=choices('Двигательные паттерны',Object.entries(Hybrid.traitLabels.patterns),p.patterns),primary=choices('Основные физические качества',Object.entries(Hybrid.traitLabels.qualities),p.primaryQualities);const advanced=el('details','','advanced-settings');advanced.append(el('summary','Классификация для статистики'),patterns,primary);form.append(advanced);
 form.append(el('p','Пустые характеристики остаются неизвестными. Изменение профиля меняет классификацию истории, но сохраняет сами результаты.','muted'));const save=el('button','Сохранить упражнение','secondary');save.type='submit';form.append(save);
 form.onsubmit=async event=>{event.preventDefault();if(!ready||busy)return;try{const next=validateDefinition({...def,...(entry?{recording:entry.value()}:{}),defaultVariant:variant.input.value,status:status.input.value,sectionId:block.input.value||null,profile:{...(def.profile||{}),patterns:selected(patterns),primaryQualities:selected(primary)}}),nextCatalog=catalog.map(d=>d.id===next.id?next:d);save.disabled=true;await enqueue(()=>db.catalog(nextCatalog));catalog=nextCatalog;renderToday();toast('Профиль сохранён. История не удалена.');refill()}catch(error){toast(error.message);save.disabled=false}};editor.append(form);
 }search.oninput=refill;select.onchange=renderEditor;refill();
}
function recordingEditor(def){
 const api=Hybrid.recording,p=api.resolve(def),root=el('fieldset','','recording-editor');root.append(el('legend','Запись упражнения'));
 const type=selectControl('Тип',Object.entries(api.types),p.type),equipment=selectControl('Инвентарь',Object.entries(api.equipment),p.equipment),weight=selectControl('Вес',[],p.weight),unit=selectControl('Дистанция',[['m','Метры'],['km','Километры']],p.distanceUnit);
 type.input.id='recording-type';equipment.input.id='recording-equipment';weight.input.id='recording-weight';unit.input.id='recording-unit';
 const count=el('label','Снарядов'),number=document.createElement('input');number.id='recording-count';number.type='number';number.min='1';number.max='10';number.step='1';number.value=p.implements;count.append(number);
 const distance=el('label'),distanceInput=document.createElement('input');distanceInput.id='recording-distance';distanceInput.type='checkbox';distanceInput.checked=p.distance;distance.append(distanceInput,document.createTextNode('Записывать дистанцию'));
 const time=el('label'),timeInput=document.createElement('input');timeInput.id='recording-time';timeInput.type='checkbox';timeInput.checked=p.time;time.append(timeInput,document.createTextNode('Записывать время'));
 root.append(type.wrap,equipment.wrap,weight.wrap,count,distance,time,unit.wrap);
 const allowed={weighted:['total','implement'],bodyweight:['added'],repetitions:['none','added'],hold:['none','total','implement'],carry:['total','implement','plates'],cardio:['none']};
 function update(reset=false){const previous=reset?'':weight.input.value||p.weight;weight.input.replaceChildren();for(const key of allowed[type.input.value])weight.input.add(new Option(api.weights[key],key));weight.input.value=allowed[type.input.value].includes(previous)?previous:allowed[type.input.value][0];count.hidden=weight.input.value!=='implement';number.required=!count.hidden;distance.hidden=type.input.value!=='cardio';time.hidden=!['carry','repetitions'].includes(type.input.value);unit.wrap.hidden=!['cardio','carry'].includes(type.input.value);if(reset){distanceInput.checked=type.input.value==='cardio';timeInput.checked=false}}
 type.input.onchange=()=>update(true);weight.input.onchange=()=>update();update();
 return {root,value:()=>api.validate({version:1,type:type.input.value,weight:weight.input.value,equipment:equipment.input.value,implements:weight.input.value==='implement'?Number(number.value):1,distanceUnit:unit.input.value,distance:type.input.value==='carry'||type.input.value==='cardio'&&distanceInput.checked,time:['carry','repetitions'].includes(type.input.value)&&timeInput.checked})};
}
function timeInput(record,onChange,label='Время, сек или мин:сек'){
 const input=document.createElement('input');input.type='text';input.inputMode='text';input.placeholder='0:30';input.setAttribute('aria-label',label);input.value=model.formatDuration(record.durationSec);
 input.oninput=()=>{try{const seconds=model.parseDuration(input.value);input.setCustomValidity('');if(seconds===null)delete record.durationSec;else record.durationSec=seconds;onChange()}catch(error){input.setCustomValidity(error.message)}};return input;
}
function confirmControl(record,label='Подтвердить выполнение'){
 const button=workoutEntryAction(record.pending?label:'Выполнено ✓',()=>{if(record.pending){const invalid=[...button.parentElement.querySelectorAll('input')].find(input=>!input.checkValidity());if(invalid){invalid.reportValidity();return}delete record.pending;record.marked=true;saveDraft();renderToday()}});
 button.classList.add('confirm-record');button.disabled||=!record.pending;return button;
}
function workoutEntryAction(label,action){
 const button=btn(label,()=>{if(ready&&!busy&&!writeBlocked&&!workoutEntryBlocked())action()},'secondary small');
 button.disabled=workoutEntryBlocked();
 return button;
}
async function deleteRecord(exercise,index){
 if(!ready||busy||writeBlocked)return;
 const removed=clone(exercise.records[index]),workout=draft;
 exercise.records.splice(index,1);
 if(!await saveDraft()||draft!==workout||writeBlocked)return;
 renderToday();
 toast('Запись удалена. Вернуть можно в течение 10 секунд.',async operationId=>{
  if(!ready||busy||writeBlocked)return;
  if(draft!==workout||!draft.sections.some(s=>s.exercises.includes(exercise))){toast('Отмена недоступна: тренировка или упражнение изменены.');return}
  if(exercise.records.length>=500){toast('Нельзя вернуть: достигнут предел записей.');return}
  exercise.records.splice(Math.min(index,exercise.records.length),0,removed);
  const saving=saveDraft();
  renderToday();
  const saved=await saving;
  if(saved&&undoAction?.id===operationId)toast('Запись восстановлена.');
 },10000);
}

function toast(message,action=null,timeout=5000){
 clearTimeout(toastTimer);
 const operation={id:Symbol(),action};
 undoAction=operation;
 const root=$('#toast');
 root.replaceChildren(el('span',message));
 if(action)root.append(btn('Вернуть',()=>{
  if(!ready||busy||writeBlocked||undoAction!==operation)return;
  const restore=operation.action;
  operation.action=null;
  clearTimeout(toastTimer);
  if(restore)restore(operation.id);
 },'text-button undo-button'));
 root.hidden=false;
 toastTimer=setTimeout(()=>{
  if(undoAction!==operation)return;
  operation.action=null;
  root.replaceChildren(el('span',action?'Отмена удаления больше недоступна.':message));
  toastTimer=setTimeout(()=>{if(undoAction===operation)root.hidden=true},2000);
 },timeout);
}

function conflictBackup(data, revision, exportedAt){
 if(!hasV3Workouts(data)&&!weeklyStorage.keys.some(key=>Object.hasOwn(data,key)))return Hybrid.backup.buildExport(data,exportedAt);
 const {history,lastBackup,legacySnapshot,...settings}=data;
 if(lastBackup!=null)settings.backup=lastBackup;
 if(legacySnapshot!=null)settings.legacySnapshot=legacySnapshot;
 // Preserve local edits even if an unfinished input cannot currently be validated.
 const archive={app:'hybrid-training',schemaVersion:9,kind:'conflict',exportedAt,sourceRevision:revision??0,history,settings,conflicts:[]};
 const protocol=Hybrid.fullBackup.requiredProtocol(archive);
 if(protocol)archive.storageVersion=protocol;
 return archive;
}
function localBackup(){
 const exportedAt=new Date().toISOString();
 return conflictBackup({
  history:clone(history),draft:clone(timerConflictDraft()),editing:editingState(),catalog:clone(catalog),
  templates:clone(templates),...clone({...weeklyData,...weeklyPending}),lastBackup:null,legacySnapshot:legacySnapshot!=null?clone(legacySnapshot):legacySnapshot
 },db.revision(),exportedAt);
}
function downloadBackup(data,label='hybrid-training-',text=JSON.stringify(data,null,2)){const blob=new Blob([text],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=label+model.today()+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
function freezeEditing(value){document.querySelectorAll('main .view,.dock-shell,.data-link').forEach(node=>node.inert=value);const notice=$('#storage-error');if(value){const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);if(dialog){dialog.prepend(notice);notice.dataset.inDialog='true';dialog.querySelectorAll('button:not(#storage-error button)').forEach(button=>{button.dataset.blockedDisabled=String(button.disabled);button.disabled=true});dialog.addEventListener('cancel',preventBlockedClose)}}else{document.querySelector('main').prepend(notice);delete notice.dataset.inDialog;document.querySelectorAll('dialog button[data-blocked-disabled]').forEach(button=>{button.disabled=button.dataset.blockedDisabled==='true';delete button.dataset.blockedDisabled});document.querySelectorAll('dialog').forEach(dialog=>dialog.removeEventListener('cancel',preventBlockedClose))}}
function preventBlockedClose(event){if(writeBlocked)event.preventDefault()}
function refreshAfterRecovery(){
 document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
 pendingImport=null;
 const preview=$('#import-preview');
 preview.replaceChildren();
 preview.hidden=true;
 renderToday();
 const activeView=$('[data-view][aria-current="page"]')?.dataset.view||'today';
 switchView(activeView);
}
function showStorageFailure(e){
 const root=$('#storage-error');root.replaceChildren();root.append(el('p',(e?.code==='REVISION_CONFLICT'?'Данные изменились в другой вкладке. ':'Ошибка хранения. ')+'Запись остановлена. Не закрывай страницу, пока не сохранишь копию. '+(e?.message||'')));
 if(root.dataset.inDialog)root.append(el('p','Незавершённые поля открытой формы не входят в JSON. Скопируй их вручную перед закрытием формы или страницы.'));
 const status=el('p',conflictSaved?'Отдельная копия сохранена в браузере.':'Копия пока только в памяти страницы. Скачай её, чтобы сохранить.');status.id='conflict-status';root.append(status);
 root.append(btn('Скачать мои данные',()=>{downloadBackup(conflictCopy,'hybrid-training-conflict-');conflictDownloaded=true;status.textContent=conflictSaved?'Копия сохранена в браузере; файл подготовлен.':'Файл подготовлен. Убедись, что он сохранён.'},'secondary'));
 const restore=btn('Загрузить актуальные данные',async()=>{
  restore.disabled=true;
  try {
   await conflictPersistence;
   await queue;
   if(!conflictSaved&&!conflictDownloaded){status.textContent='Сначала скачай копию: сохранить её в браузере не удалось.';return}
   if(!confirm('Загрузить актуальные данные? Убедись, что скачанный файл сохранён, если копию не удалось сохранить в браузере.'))return;
   let data=await db.read();
   if(!editableSnapshot(data))return;
   if(data.editing){
    const session=validateEditing(data.editing, model.validateStored),rawBase=data.history.find(w=>w.id===session.workoutId);
    const base=rawBase?model.validateStored(rawBase,true):null;
    if(JSON.stringify(base)!==JSON.stringify(session.base)){
     const exportedAt=new Date().toISOString();
     const preserved=conflictBackup({history:clone(data.history),draft:clone(data.draft||model.empty()),
      editing:clone(data.editing),catalog:clone(data.catalog||[]),templates:clone(data.templates||[]),
      ...weeklyStorage.settings(data),lastBackup:data.backup,legacySnapshot:data.legacySnapshot},data.revision,exportedAt);
     await db.saveConflict(uid(),preserved);
     applyLoadedData({...data,editing:null});
     await db.editing(null,data.revision);
     data=await db.read();
    }
   }
   if(!adoptLoadedState(data))return;
   writeBlocked=false;conflictCopy=null;conflictId=null;
   freezeEditing(false);setBusy(false);storageOK();refreshAfterRecovery();
   await renderConflictCopies();
  } catch(error) {
   if(ready)storageError(error);
   status.textContent='Не удалось загрузить данные: '+error.message;
  } finally {restore.disabled=false}
 },'secondary');
 root.append(restore);
 root.hidden=false;
}
async function persistConflict(){if(!conflictCopy||conflictSaved)return;try{await db.saveConflict(conflictId,conflictCopy);conflictSaved=true;const status=$('#conflict-status');if(status)status.textContent='Отдельная копия сохранена в браузере.'}catch(error){console.error(error)}}
function storageError(error,preserveLocal=!!ready){
 if(error.code==='WRITE_BLOCKED')return;
 console.error(error);
 ready=null;
 if(!writeBlocked){
  writeBlocked=true;
  freezeEditing(true);
  conflictSaved=false;conflictDownloaded=false;conflictId=null;conflictCopy=null;
  if(preserveLocal){
   conflictId=uid();conflictCopy=localBackup();showStorageFailure(error);
   conflictPersistence=persistConflict();
  }else{
   const root=$('#storage-error');
   root.textContent='Не удалось открыть данные. '+(error.message||'');
   const retry=el('a','Загрузить актуальные данные');retry.href='./index.html';
   root.append(' ',retry);root.hidden=false;
  }
 }
 setBusy(false);
 $('#save-state').textContent='Не сохранено';
}
function failedStorageRead(error){storageError(error);throw error}
function storageOK(){if(!ready)return;$('#storage-error').hidden=true;$('#save-state').textContent=compactEntries.get(draft)?.pendingWrites?'Сохраняю…':'Черновик сохранён'}
// Each applied snapshot owns its queued writes. A later load revokes them.
function enqueue(fn){
 const owner=ready;
 const task=queue.then(async()=>{
  if(!owner||owner!==ready)throw Object.assign(new Error('Запись остановлена до загрузки актуальных данных.'),{code:'WRITE_BLOCKED'});
  try{return await fn()}
  catch(error){if(error.code!=='RESTORE_OCCUPIED')storageError(error);throw error}
 });
 queue=task.catch(()=>{});
 return task;
}
async function storeWeekly(change){
 if(!change)return false;
 const owner=ready;
 weeklyPending=change;
 try{
  const protocol=fullBackup.planProtocol(change);
  if(protocol)await requireProtocolRecovery(protocol);
  await db.weekly(change);
  if(owner!==ready)return false;
  weeklyData={...weeklyData,...change};
  if(!$('#plan-view').hidden||!$('#data-view').hidden)weeklyView.render();
  weeklyView.renderHint(currentBlock);
  return true;
 }catch(error){
  if(owner===ready&&error.code!=='PROTOCOL_RECOVERY_UNAVAILABLE')storageError(error);
  throw error;
 }finally{weeklyPending=undefined}
}
function activateWeekly(){
 if(!supportsTimers())return false;
 const current=Hybrid.weeklyPlan.weekStart();
 return storeWeekly(weeklyStorage.activate(weeklyData,history,current));
}
function syncWeekly(){
 if(!ready||busy||writeBlocked||!supportsTimers()||
    !weeklyStorage.due(weeklyData.plans,weeklyData.references,Hybrid.weeklyPlan.weekStart()).length) return;
 enqueue(activateWeekly).catch(()=>{});
}
function confirmWeekly(start,sessions,goals){
 return enqueue(async()=>{
  let change;
  try{
   change=weeklyStorage.confirm({...weeklyData,catalog},start,sessions,goals,history,model.today(),uid,new Date().toISOString());
  }catch(error){return {error:error.message}}
  return {saved:await storeWeekly(change)};
 });
}
function importWeekly(file,expectedRevision){
 return enqueue(async()=>{
  let change;
  try{
   change=weeklyStorage.importPlan({...weeklyData,catalog},file,expectedRevision,history,model.today(),uid,new Date().toISOString());
  }catch(error){return {error:error.message}}
  return change?{saved:await storeWeekly(change)}:{unchanged:true};
 });
}
function deleteWeekly(start,id,revisionId){
 return enqueue(async()=>{
  let change;
  try{change=weeklyStorage.removePlan(weeklyData,start,id,revisionId)}
  catch(error){return {error:error.message}}
  return {saved:await storeWeekly(change)};
 });
}
function setWeeklyHint(collapsedHint){
 return enqueue(()=>weeklyData.preferences?.collapsedHint===collapsedHint?false:storeWeekly({preferences:{collapsedHint}}));
}
async function renderConflictCopies(){const root=$('#conflict-copies');if(!root)return;root.replaceChildren();try{const copies=await db.readConflicts();if(!copies.length)return;root.append(el('h3','Сохранённые конфликтные копии'));for(const copy of copies){const row=el('div');row.append(el('span',copy.value.exportedAt||'Копия'));row.append(btn('Скачать',()=>downloadBackup(copy.value,'hybrid-training-conflict-'),'secondary'));try{appendRestoreActions(row,copy.value.schemaVersion===9?fullBackup.validateConflict(copy.value).settings:validateBackup(copy.value))}catch(error){row.append(el('p','Эту копию можно скачать, но автоматически восстановить её не удалось.'))}row.append(btn('Удалить копию',async()=>{if(ready&&!busy&&confirm('Удалить эту копию? Сначала убедись, что сохранил её в файл.')){await enqueue(()=>db.deleteConflict(copy.id));await renderConflictCopies()}},'text-button'));root.append(row)}}catch(error){storageError(error);root.append(el('p','Не удалось прочитать сохранённые конфликтные копии.'))}}
function appendRestoreActions(root,backup){
 const recoverable=workout=>workout?.schemaVersion!==3||timerSession.controlled(workout);
 if(backup.draft&&!empty(backup.draft)&&recoverable(backup.draft))
  root.append(btn('Восстановить черновик из копии',()=>restoreBackupDraft(backup.draft),'secondary'));
 if(backup.editing&&recoverable(backup.editing.workout))
  root.append(btn('Восстановить правку истории как черновик',()=>restoreBackupDraft(backup.editing.workout,true),'secondary'));
 for(const {plan,revision} of weeklyStorage.recoverable(weeklyData,backup,Hybrid.weeklyPlan.weekStart())){
  root.append(btn('Открыть план · '+Hybrid.weeklyView.title(plan.weekStart),()=>{
   if(!ready||busy||writeBlocked)return;
   switchView('plan');
   weeklyView.restore(plan,revision);
  },'secondary'));
 }
}
async function restoreBackupDraft(source,fromHistory=false){if(!ready||busy||writeBlocked)return;if(editingWorkoutId){toast('Сначала сохрани или отмени текущее редактирование истории.');return}if(!confirm('Восстановить выбранную запись как текущий черновик? Текущий черновик будет сохранён отдельной копией в браузере. История не изменится.'))return;let next;try{
 const copy=clone(source);
 if(fromHistory&&timerSession.controlled(copy)){
  const {timerVersion,elapsedMs,elapsedIncomplete}=copy.lifecycle;
  copy.lifecycle={timerVersion,sessionId:uid(),state:'paused',elapsedMs,
   checkpointAt:new Date(Date.now()).toISOString(),...(elapsedIncomplete?{elapsedIncomplete}:{})};
  delete copy.id;delete copy.completedAt;
 }
 if(copy.lifecycle?.sessionId&&history.some(item=>item.id===copy.lifecycle.sessionId))
  throw Error('Эта тренировка уже есть в истории.');
 next=model.validate(copy,false,true);
 }catch(error){toast('Невозможно восстановить черновик: '+error.message);return}setBusy(true);try{
  const archive=localBackup();
  const protocol=Math.max(Hybrid.fullBackup.workoutProtocol(next),Hybrid.fullBackup.requiredProtocol(archive));
  await requireProtocolRecovery(protocol);
  await enqueue(async()=>{if(protocol)await db.enableProtocol(protocol);await db.restoreDraft(next,uid(),archive)});
  draft=next;loadDraftTimer();$('#import-preview').hidden=true;renderToday();switchView('today');storageOK();toast('Черновик восстановлен. Предыдущий сохранён отдельной копией.');await renderConflictCopies()
 }catch(error){if(error.code==='PROTOCOL_RECOVERY_UNAVAILABLE')toast(error.message);else storageError(error)}finally{setBusy(false)}}
function applyLoadedData(data){const nextWeekly=weeklyStorage.settings(data),nextHistory=data.history.map(w=>model.validateStored(w,true)),nextDraft=data.draft?model.validateStored(data.draft,false,true):model.empty(),nextCatalog=(data.catalog??[]).map(validateDefinition),nextTemplates=(data.templates??[]).map(model.templateStored);let session;if(nextDraft.lifecycle?.timerVersion===1&&nextHistory.some(workout=>workout.id===nextDraft.lifecycle.sessionId))throw Error('Черновик уже присутствует в истории.');if(data.editing){session=validateEditing(data.editing, model.validateStored);const base=nextHistory.find(w=>w.id===session.workoutId);if(JSON.stringify(base)!==JSON.stringify(session.base))throw Error('Конфликт сохранённой правки истории.')}weeklyData=nextWeekly;history=nextHistory;draft=session?session.workout:nextDraft;catalog=nextCatalog;templates=nextTemplates;legacySnapshot=data.legacySnapshot;editingWorkoutId=session?.workoutId;editingOriginalDraft=session?clone(nextDraft):undefined;editingBase=session?.base}
function editingState(){return editingWorkoutId?{workoutId:editingWorkoutId,base:clone(editingBase),workout:clone(draft)}:null}
const timerSession=Hybrid.timerSession;
let workoutTimer=null,stagedTimerDraft=null;
let intervalTick,runningBusy,runningPageSuspended=false;
let backgroundClock, resumeClockPending=false, timerMonoOffset=0;
const supportsTimers=()=>db.version()>=3;
const timerSample=()=>({mono:Math.round(performance.now())+timerMonoOffset,wall:Date.now()});
const activeDraft=()=>editingWorkoutId?editingOriginalDraft:draft;
const needsTimerRecovery=(workout=draft)=>workout?.lifecycle?.state==='recoveryRequired';
const timerView=()=>!ready||editingWorkoutId?null:timerSession.project(workoutTimer,timerSample());
const activeTimerBlock=(view=timerView())=>timerSession.controlled(draft)?view?.activeBlock??null:Hybrid.timing.activeBlock(draft);
function timerBlockTotal(id,view=timerView()){
 return timerSession.controlled(draft)?timerSession.blockTotal(draft,workoutTimer,view,id):Hybrid.timing.blockTotal(draft,id);
}
function loadDraftTimer(){
 workoutTimer=null;
 syncIntervalTick();
 if(!supportsTimers())return;
 const workout=activeDraft();
 Object.assign(workout,timerSession.recoveredDraft(workout,uid));
}
function timerConflictDraft(){
 const workout=activeDraft();
 if(stagedTimerDraft)return stagedTimerDraft;
 if(runningPageSuspended&&workoutTimer?.running)return timerSession.recoveredDraft(workout);
 if(!workoutTimer||busy&&(workoutTimer.interval||workoutTimer.running))return workout;
 const sample=timerSample();
 return timerSession.checkpoint(workout,workoutTimer,sample).workout;
}
function showTimerRecovery(){
 const pending=!editingWorkoutId&&needsTimerRecovery();
 $('#timer-recovery').hidden=!pending;
 if(pending){
  const {activeBlock,checkpointAt}=draft.lifecycle;
  const target=activeBlock?sectionDefinition(activeBlock).title:'Тренировка';
  $('#recovery-checkpoint').textContent=target+' · последняя отметка '+new Date(checkpointAt).toLocaleString('ru-RU');
 }
 $('#recovery-duration').disabled=!pending||!ready||busy;
 $('#discard-gap').disabled=!ready||busy;
}
async function commitTimer(change){
 const owner=ready,workout=activeDraft();
 const snapshot=model.validate(change.workout,false,true);
 const measurementField=document.activeElement?.closest('#interval-measure-form :is(input,select)');
 let committedEvents;
 stagedTimerDraft=snapshot;
 setBusy(true);
 try{
  const protocol=Hybrid.fullBackup.workoutProtocol(snapshot);
  await requireProtocolRecovery(protocol);
  await enqueue(async()=>{if(protocol)await db.enableProtocol(protocol);await db.draft(snapshot)});
  if(ready!==owner||activeDraft()!==workout)return false;
  Object.assign(workout,change.workout);
  workoutTimer=change.runtime;
  storageOK();
  committedEvents=change.intervalEvents;
  return true;
 }catch(error){
  if(error.code==='PROTOCOL_RECOVERY_UNAVAILABLE')throw error;
  storageError(error);return false;
 }finally{
  stagedTimerDraft=null;setBusy(false,committedEvents);
  if(ready===owner&&measurementField?.offsetParent&&!measurementField.disabled&&document.activeElement===document.body){
   measurementField.focus({preventScroll:true});
  }
 }
}
function refreshTimerCheckpoint(save=false,sample=timerSample(),observation=!document.hidden){
 if(!ready||busy||!workoutTimer||runningPageSuspended||backgroundClock)return;
 const workout=activeDraft(),view=timerSession.project(workoutTimer,sample);
 const persist=save&&view&&workoutTimer.elapsedMs+view.elapsedMs!==workout.lifecycle.elapsedMs;
 const change=timerSession.checkpoint(workout,workoutTimer,sample,persist,observation);
 if(change.workout!==workout)return commitTimer(change).catch(storageError);
 workoutTimer=change.runtime;
}
function syncIntervalTick(){
 clearTimeout(intervalTick);
 if(!ready||busy||backgroundClock||!workoutTimer?.interval||activeDraft().intervalRuns.at(-1)?.status!=='running')return;
 const view=timerSession.intervalView(workoutTimer,timerSample());
 intervalTick=setTimeout(()=>{
  try{refreshTimerCheckpoint()}catch(error){storageError(error)}
  intervalUI.refresh();
  syncIntervalTick();
 },Math.max(1,Math.min(100,view?.remainingMs??100)));
}
function suspendBlockClock(){
 if(backgroundClock){
  resumeClockPending=false;
  return true;
 }
 if((!workoutTimer&&stagedTimerDraft?.lifecycle?.state!=='running')||workoutTimer?.running||
    stagedTimerDraft?.runningRuns?.at(-1)?.status==='running')return false;
 const sample=timerSample(), wasBusy=busy;
 const workout=activeDraft(), current=workout.intervalRuns?.at(-1);
 refreshTimerCheckpoint(true,sample,true);
 const staged=stagedTimerDraft?.intervalRuns?.at(-1);
 const samePhase=current?.id===staged?.id&&current?.phaseId===staged?.phaseId&&current?.status==='running';
 const enteringWork=!samePhase&&staged?.phases[Number(staged.phaseId)]?.kind==='work';
 backgroundClock={sample,workout,enteringWork,canObserveInterval:!enteringWork&&(!wasBusy||samePhase)};
 resumeClockPending=false;
 clearTimeout(intervalTick);
 return true;
}
function reconcileBlockClock(){
 const sample=timerSample();
 const gap=timerSession.suspensionGap(backgroundClock.sample,sample);
 timerMonoOffset+=gap;
 backgroundClock.sample={mono:sample.mono+gap,wall:sample.wall};
 return backgroundClock.sample;
}
function resumeBlockClock(){
 if(!backgroundClock)return false;
 if(document.hidden)return true;
 if(busy){resumeClockPending=true;return true}
 const resume=workoutTimer&&!workoutTimer.running&&backgroundClock.workout===activeDraft();
 const sample=resume?reconcileBlockClock():null;
 const enteringWork=backgroundClock.enteringWork;
 backgroundClock=null;
 resumeClockPending=false;
 if(sample){
  if(enteringWork&&timerSession.project(workoutTimer,sample))
   workoutTimer=timerSession.releaseInterval(activeDraft(),workoutTimer,sample).runtime;
  refreshTimerCheckpoint(true,sample,'background');
  syncIntervalTick();
 }
 return true;
}
function guardTimerClock(){
 if(runningPageSuspended||backgroundClock)return true;
 if(workoutTimer&&!timerSession.project(workoutTimer,timerSample()))return refreshTimerCheckpoint();
}
function timerCommands(runsKey, commands, apply, view, makeId=uid) {
 const tickets=new WeakMap();
 return Object.freeze({
  read(){
   if(!ready||busy||editingWorkoutId||runningPageSuspended||!supportsTimers())return null;
   const token=Object.freeze({});
   const runs=draft[runsKey];
   tickets.set(token,{owner:ready,workout:draft,runs,clock:workoutTimer?.engineState});
   return {token,run:runs?.length?clone(runs.at(-1)):null,view:view(timerSample()),recoveryRequired:needsTimerRecovery()};
  },
  async command(token,type,config){
   const ticket=tickets.get(token);
   tickets.delete(token);
   if(!ticket||ticket.owner!==ready||ticket.workout!==draft||ticket.runs!==draft[runsKey]||
      ticket.clock!==workoutTimer?.engineState||busy||editingWorkoutId||runningPageSuspended||!supportsTimers()||needsTimerRecovery()){
    throw Error('Команда таймера устарела.');
   }
   if(!commands.includes(type))throw Error('Неизвестная команда таймера.');
   const recovery=guardTimerClock();
   if(recovery){
    await recovery;
    throw Error('Сначала подтверди время прерванной тренировки.');
   }
   const change=apply(draft,workoutTimer,type,timerSample(),makeId,config);
   return change.workout===draft?false:commitTimer(change);
  }
 });
}
Hybrid.intervals=timerCommands('intervalRuns',['start','pause','resume','skip','finish'],timerSession.intervalCommand,
 sample=>timerSession.intervalView(workoutTimer,sample));
Hybrid.running=timerCommands('runningRuns',['start','pause','resume','setSpeed','finish','correct'],timerSession.runningCommand,
 sample=>timerSession.runningView(draft,workoutTimer,sample));
const intervalExerciseNames=new Map(sections.flatMap(section=>section.exercises));
const intervalCanMeasure=id=>id!=='interval-run'&&(intervalExerciseNames.has(id)||id.startsWith('custom:'));
const intervalName=id=>intervalExerciseNames.get(id)||catalog.find(entry=>entry.id===id)?.name||
 matches(draft,id)[0]?.name||(id.startsWith('custom:')?history.flatMap(workout=>matches(workout,id))[0]?.name:null)||id;
const intervalSection=()=>draft.sections.find(section=>section.id==='anaerobic');
const intervalRecordedExercise=id=>intervalSection().exercises.find(item=>
 item.exerciseId===id&&!item.groupId&&!item.variant&&item.recording);
function intervalMeasurementProfile(id){
 if(!intervalCanMeasure(id))return null;
 const def=catalog.find(entry=>entry.id===id);
 return intervalRecordedExercise(id)?.recording||Hybrid.recording.resolve(def||{
  id,equipment:Hybrid.equipment[id],bodyweight:Hybrid.bodyweightIds.includes(id)
 });
}
function newIntervalMeasurement(runId, phase, values){
 return {id:Hybrid.historyFacts.intervalMeasurementId(runId,phase.id,uid()),
  note:'Контрольный замер · раунд '+(phase.round??'—'),...values};
}
async function saveIntervalMeasurement(runId,phaseId,values){
 if(!ready||busy||writeBlocked||editingWorkoutId||needsTimerRecovery()||guardTimerClock())return false;
 const owner=draft,run=draft.intervalRuns?.at(-1);
 const phase=run?.phases[Number(phaseId)];
 if(run?.id!==runId||phase?.id!==phaseId||phase.kind!=='work'||!intervalCanMeasure(phase.exerciseId)||
    !run.results.some(result=>result.phaseId===phaseId&&result.durationMs>0)){
  throw Error('Рабочий интервал больше недоступен.');
 }
 // Keep explicit measurements in the ordinary journal and interval facts in W4.2.
 const section=intervalSection(),existing=intervalRecordedExercise(phase.exerciseId);
 const recording=intervalMeasurementProfile(phase.exerciseId);
 const fields=Hybrid.recording.fields(recording);
 if(!Object.keys(values).length||Object.keys(values).some(key=>!fields.includes(key))){
  throw Error('Проверь поля контрольного замера.');
 }
 const exercise=existing||{id:uid(),exerciseId:phase.exerciseId,name:intervalName(phase.exerciseId).slice(0,100),
  note:'',recording,records:[]};
 const record=newIntervalMeasurement(runId,phase,values);
 const order=draft.order??flowItems(draft).map(item=>item.token);
 const nextExercise={...exercise,records:[...exercise.records,record]};
 const nextOrder=existing?order:[...order,'e:'+exercise.id];
 const exercises=existing?section.exercises.map(item=>item===exercise?nextExercise:item):[...section.exercises,nextExercise];
 model.validate({...draft,order:nextOrder,sections:draft.sections.map(item=>item===section?{...section,exercises}:item)},false,true);
 exercise.records.push(record);
 if(!existing)section.exercises.push(exercise);
 draft.order=nextOrder;
 const saved=await saveDraft();
 if(saved&&ready&&!busy&&owner===draft)renderToday();
 return saved;
}
function updateIntervalEdit(fact,key,value){
 if(!ready||busy||writeBlocked||!editingWorkoutId)return false;
 const {run,phase,result,linkedRecords}=fact;
 const assign=(object,field,next)=>{if(next===undefined)delete object[field];else object[field]=next};
 if(key==='speeds'){
  assign(phase,'speeds',value);
 }else if(key==='restDurationMs'){
  assign(fact.restResult,'correction',value===undefined?undefined:{durationMs:Math.round(value*1000)});
 }else if(key==='status'||key==='durationMs'){
  const correction={...result.correction};
  assign(correction,key,key==='durationMs'&&value!==undefined?Math.round(value*1000):value);
  assign(result,'correction',Object.keys(correction).length?correction:undefined);
 }else if(key==='weight'){
  const weights=linkedRecords.flatMap(({record})=>['weightKg','addedWeightKg']
   .filter(field=>Object.hasOwn(record,field)).map(field=>({record,field})));
  if(!weights.length||value===undefined)assign(phase,'weightKg',value);
  for(const {record,field} of weights){
   assign(record,field,value);
   if(field==='addedWeightKg'&&value>0&&record.bodyweightMode)record.bodyweightMode='weighted';
  }
 }else{
  const measured=linkedRecords.filter(({record})=>Object.hasOwn(record,'reps'));
  if(draft.intervalVersion!==1)assign(result,'reps',value);
  if(value===undefined||draft.intervalVersion===1){
   for(const {record} of measured)assign(record,'reps',value);
  }
  if(draft.intervalVersion===1&&value!==undefined&&!measured.length){
   const entry=linkedRecords[0];
   if(entry)entry.record.reps=value;
   else{
    const section=intervalSection();
    let exercise=intervalRecordedExercise(phase.exerciseId);
    if(!exercise||exercise.records.length>=500){
     if(count(draft)>=100){toast('Максимум 100 упражнений.');return false}
     exercise={id:uid(),exerciseId:phase.exerciseId,name:intervalName(phase.exerciseId).slice(0,100),
      note:'',recording:intervalMeasurementProfile(phase.exerciseId),records:[]};
     section.exercises.push(exercise);
     ensureDraftOrder();
    }
    const record=newIntervalMeasurement(run.id,phase,{reps:value,note:''});
    exercise.records.push(record);
    linkedRecords.push({exercise,record});
   }
  }
 }
 saveDraft();
 return true;
}
function renderIntervalEdit(){
 const facts=editingWorkoutId&&currentBlock==='anaerobic'&&draft.intervalRuns?.length
  ? [...Hybrid.historyFacts.trainingFacts(draft)].filter(fact=>fact.source==='interval'&&fact.phase.kind==='work') : [];
 Hybrid.renderIntervalEdit($('#interval-edit'),facts,{
  nameFor:intervalName,profileFor:intervalMeasurementProfile,update:updateIntervalEdit,el
 });
}
const entryMode=$('#interval-entry-mode');
const modeKey='hybrid:interval-entry:'+new URL('.',location.href).pathname;
try{if(localStorage.getItem(modeKey)==='timer')entryMode.value='timer'}catch{}
entryMode.onchange=()=>{
 try{localStorage.setItem(modeKey,entryMode.value)}catch{}
 renderToday();
};
function showIntervalEntry(){
 const visible=currentBlock==='anaerobic'&&!!ready;
 const run=draft.intervalRuns?.at(-1);
 const locked=run&&run.status!=='finished';
 const timer=locked||entryMode.value==='timer';
 $('#interval-entry').hidden=!visible||!!locked||!!editingWorkoutId;
 $('#sprint-form').hidden=!!timer;
 $('#block-workspace').toggleAttribute('data-sprints',visible&&!timer&&!editingWorkoutId);
 return visible&&timer&&!editingWorkoutId&&supportsTimers();
}
$('#sprint-form').onsubmit=event=>{
 event.preventDefault();
 if(!ready||busy||writeBlocked||editingWorkoutId||needsTimerRecovery()||currentBlock!=='anaerobic')return;
 if(!Hybrid.catalogExerciseIds('anaerobic',catalog).includes('interval-run'))return toast('Упражнение скрыто в каталоге.');
 const section=intervalSection(), input=$('#sprint-reps');
 let exercise=section.exercises.find(item=>item.exerciseId==='interval-run'&&!item.groupId&&item.recording?.type==='repetitions');
 if(!exercise){
  if(count(draft)>=100)return toast('Максимум 100 упражнений.');
  exercise={id:uid(),exerciseId:'interval-run',name:intervalName('interval-run'),variant:'Ускорения',
   note:'',recording:Hybrid.recording.create('repetitions',{equipment:'bodyweight'}),records:[]};
  section.exercises.push(exercise);
  ensureDraftOrder();
 }
 if(exercise.records.length>=500)return toast('Максимум 500 записей.');
 exercise.records.push(makeRecord({reps:input.valueAsNumber}));
 input.value='';
 saveDraft();
 renderToday();
};
const intervalUI=Hybrid.createIntervalView({
 read:Hybrid.intervals.read,
 command:Hybrid.intervals.command,
 snapshot:()=>({
  visible:showIntervalEntry(),
  enabled:!!ready&&!busy&&!writeBlocked,
  waiting:busy&&!!ready,
  run:!editingWorkoutId?draft.intervalRuns?.at(-1):null,
  view:timerSession.intervalView(workoutTimer,timerSample()),
  recoveryRequired:needsTimerRecovery()
 }),
 entries:()=>approvedExercises('anaerobic'),
 nameFor:intervalName,
 measurementProfile:intervalMeasurementProfile,
 measure:saveIntervalMeasurement
});
const runningUI=Hybrid.createRunningView({
 read:Hybrid.running.read,
 command:Hybrid.running.command,
 snapshot:()=>{
  const joined=draft.runningVersion===1;
  const visible=currentBlock==='endurance'&&!editingWorkoutId&&supportsTimers()&&(joined||!draft.runningRuns);
  const enabled=!!ready&&!busy&&!writeBlocked;
  return {visible,enabled,run:joined?draft.runningRuns.at(-1):null,
   recoveryRequired:needsTimerRecovery(),
   view:visible&&enabled&&!runningPageSuspended?timerSession.runningView(draft,workoutTimer,timerSample()):null};
 }
});
const runningLockSiblings=[
 ...$('#today-view').children,
 ...$('#block-workspace').children
].filter(node=>node.id!=='block-workspace'&&node.id!=='running-workspace');
function changeBlockTimer(command='toggle'){
 if(!ready||busy||!currentBlock||editingWorkoutId||needsTimerRecovery())return;
 if(!supportsTimers()){
  if(command==='toggle'||activeTimerBlock()===currentBlock)Hybrid.timing.toggleBlock(draft,currentBlock);
  saveDraft();renderToday();return;
 }
 if(guardTimerClock())return;
 try{commitTimer(timerSession.transition(draft,workoutTimer,command,currentBlock,timerSample(),uid)).catch(error=>toast(error.message))}
 catch(error){toast(error.message)}
}
async function resolveTimerGap(discard){
 if(!ready||busy||editingWorkoutId||!needsTimerRecovery())return;
 const error=$('#timer-recovery-error');
 error.textContent='';
 try{
  const seconds=discard?0:model.parseDuration($('#recovery-duration').value);
  if(seconds===null)throw Error('Введи длительность или исключи интервал.');
  if(seconds>86400)throw Error('Допустимая длительность — до 24 часов.');
  const workout=timerSession.resolve(draft,Math.round(seconds*1000),timerSample());
  await commitTimer({workout,runtime:null});
  if(!needsTimerRecovery())$('#recovery-duration').value='';
 }catch(problem){error.textContent=problem.message}
}
function setManualTimer(){
 const input=$('#manual-time');
 if(!ready||busy||!currentBlock||(!editingWorkoutId&&needsTimerRecovery()))return;
 try{
  if(currentBlock==='endurance'&&draft.runningVersion===1)throw Error('Откорректируй время в результатах пробежки.');
  const seconds=model.parseDuration(input.value);
  input.setCustomValidity('');
  if(supportsTimers()&&!editingWorkoutId){
   if(guardTimerClock())return;
   commitTimer(timerSession.setBlock(draft,workoutTimer,currentBlock,seconds,timerSample(),uid)).catch(error=>toast(error.message));
  }else{
   Hybrid.timing.setBlock(draft,currentBlock,seconds);
   saveDraft();updateTimerDisplay();updateTotal();
  }
 }catch(error){input.setCustomValidity(error.message)}
}
async function saveDraft(){
 if(!ready||busy||writeBlocked)return false;
 const editing=!!editingWorkoutId;
 const snapshot=editing?editingState():clone(draft);
 const state=compactState();
 state.pendingWrites++;
 $('#save-state').textContent=editing?'Редактирование истории':'Сохраняю…';
 try{await enqueue(async()=>{
  if(!editing)return db.draft(snapshot);
  const protocol=fullBackup.settingsProtocol({editing:snapshot});
  await requireProtocolRecovery(protocol);
  return db.editing(snapshot);
 })}
 catch(error){storageError(error);return false}
 finally{state.pendingWrites--}
 if(!editing)storageOK();
 syncWeekly();
 weeklyView.renderHint(currentBlock);
 return true;
}
function saveCatalog(){if(!ready)return;const snapshot=clone(catalog);enqueue(()=>db.catalog(snapshot)).catch(storageError)}
function saveTemplates(){if(!ready)return;const snapshot=clone(templates);enqueue(()=>db.templates(snapshot)).catch(storageError)}
function plural(n,words){return words[n%10===1&&n%100!==11?0:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?1:2]}
// The timer owns one exercise even if it runs several series without journal rows.
function draftExerciseCount(){
 const runningIntervals=draft.intervalRuns?.some(run=>run.phases.some(phase=>phase.kind==='work'&&phase.exerciseId==='interval-run'));
 return count(draft)+(runningIntervals&&!intervalSection().exercises.some(e=>e.exerciseId==='interval-run')?1:0);
}
function updateTotal(){const n=draftExerciseCount(),editing=!!editingWorkoutId;$('#exercise-total').textContent=n+' '+plural(n,['упражнение','упражнения','упражнений']);$('#finish').disabled=!ready||busy||!!compactEntries.get(draft)?.saving||(!editing&&needsTimerRecovery())||(!n&&!(draft.groups||[]).length&&!Hybrid.timing.has(draft));$('#finish').toggleAttribute('data-editing',editing);$('#finish').textContent=editing?'Сохранить изменения':'Завершить тренировку';$('#clear-draft').textContent=editing?'Отменить редактирование':'Очистить черновик';$('#clear-draft').disabled=!ready||busy||(editing?false:empty(draft))}
function setBusy(v,intervalEvents){
 let runningRecovery;
 if(v&&!busy&&workoutTimer?.running)runningBusy={active:workoutTimer.running,sample:timerSample()};
 if(!v&&busy){
  if(ready&&workoutTimer?.running){
   const workout=activeDraft(),active=workoutTimer.running;
   const from=runningBusy?.active===active?runningBusy.sample:active.sample;
   const released=runningPageSuspended?{workout:timerSession.recoveredDraft(workout),runtime:null}:
    timerSession.releaseRunning(workout,workoutTimer,from,timerSample());
   if(released.workout!==workout){
    Object.assign(workout,released.workout);
    runningRecovery={owner:ready,workout,change:released};
   }
   workoutTimer=released.runtime;
  }
  runningBusy=null;
  runningPageSuspended=false;
 }
 if(!v&&busy&&ready&&workoutTimer?.interval){
  const workout=activeDraft();
  // Keep the interval phase on hold while its checkpoint is being written.
  const background=backgroundClock?.workout===workout?backgroundClock:null;
  if(!background?.canObserveInterval){
   const sample=background?reconcileBlockClock():timerSample();
   const released=timerSession.releaseInterval(workout,workoutTimer,sample);
   if(released.workout!==workout)Object.assign(workout,released.workout);
   workoutTimer=released.runtime;
  }
 }
 busy=v;
 if(!v&&resumeClockPending)queueMicrotask(resumeBlockClock);
 if(intervalEvents&&ready&&!needsTimerRecovery(activeDraft()))intervalUI.publish(intervalEvents);
 const locked=v||!ready;
 const keepRunningControls=v&&!!ready&&!writeBlocked&&runningUI.pending()&&currentBlock==='endurance';
 document.querySelectorAll('main .view,.dock-shell,.data-link').forEach(node=>{
  node.inert=locked&&!(keepRunningControls&&node.id==='today-view');
 });
 runningLockSiblings.forEach(node=>node.inert=keepRunningControls);
 if(locked){
  $('#training-dock').disabled=true;
  document.querySelectorAll('#today-view input,#today-view textarea,#today-view select,#today-view button,#data-view button:not(#weekly-export,#weekly-export-all,#analytics-export),#import-file,#confirm-import').forEach(e=>{
   if(!e.closest('#interval-entry,#interval-workspace,#running-workspace'))e.disabled=true;
  });
  if(workoutTimer?.interval||!ready)intervalUI.refresh();
  runningUI.refresh();
 }else{
  document.querySelectorAll('#today-view button,#data-view button:not(#weekly-export,#weekly-export-all,#analytics-export),#confirm-import').forEach(e=>{
   if(!e.closest('#interval-entry,#interval-workspace,#running-workspace'))e.disabled=false;
  });
  renderToday();renderTemplates();
  $('#workout-date').disabled=false;$('#workout-note').disabled=false;$('#import-file').disabled=false;
 }
 syncIntervalTick();
 updateTotal();
 if(runningRecovery)queueMicrotask(()=>{
  if(ready===runningRecovery.owner&&activeDraft()===runningRecovery.workout&&!busy)
   commitTimer(runningRecovery.change).catch(storageError);
 });
}
function definition(id,name){let d=catalog.find(x=>x.id===id);if(!d){d={id,name,sectionId:null,fields:Hybrid.presets[id]||['weightKg','reps'],distanceUnit:'m',volumeEnabled:false,bodyweight:Hybrid.bodyweightIds.includes(id),equipment:Hybrid.equipment[id]||'',favorite:false,variants:[]};catalog.push(d);saveCatalog()}return d}
function visible(d){return d.fields.filter(k=>keys.includes(k))}
function makeRecord(source){const r={id:uid(),note:source?.note||''};keys.forEach(k=>{if(source?.[k]!==undefined&&source[k]!=='')r[k]=source[k]});for(const key of ['weightBasis','bodyweightMode','sets'])if(source?.[key])r[key]=source[key];return r}
const dismissedBlockReminders=new WeakMap();

function renderBlockReminder(){
 const root=$('#block-reminder');
 root.replaceChildren();
 root.hidden=!currentBlock||!ready;
 if(root.hidden||!draft.date){root.hidden=true;return}

 const previous=sorted().filter(workout=>workout.date<=draft.date&&
  (!editingBase||workout.date<editingBase.date||
   (workout.date===editingBase.date&&workout.completedAt<editingBase.completedAt))&&workout.id!==editingWorkoutId);
 const workout=previous[0];
 if(!workout){root.hidden=true;return}

 const block=currentBlock;
 const dismissed=dismissedBlockReminders.get(draft)||new Set();
 dismissedBlockReminders.set(draft,dismissed);
 if(dismissed.has(block)){
  root.append(btn('Показать прошлую тренировку',()=>{dismissed.delete(block);renderBlockReminder()}));
  return;
 }

 const card=el('aside','','block-reminder-card');
 const head=el('div','','block-reminder-head');
 head.append(el('strong','Прошлая тренировка · '+dateLabel(workout.date)),
  btn('×',()=>{dismissed.add(block);renderBlockReminder()},'icon-button','Скрыть подсказку блока'));
 card.append(head);

 const exercises=workout.sections.flatMap(section=>section.exercises.filter(exercise=>
  blockId(section.id,exercise.exerciseId)===block&&exercise.records.some(model.isActual)));
 if(!exercises.length)card.append(el('p','В этой тренировке блок пропустили.'));
 for(const exercise of exercises){
  const metrics=model.metrics(exercise);
  const details=[];
  const weighted=exercise.records.filter(record=>model.isActual(record)&&record.weightKg!=null&&
   (Hybrid.attemptExerciseIds.includes(exercise.exerciseId)?model.attemptOutcome(exercise,record).successful>0: true));
  const bases=new Set(weighted.map(record=>Hybrid.recording.key(exercise,record)));
  if(metrics.weightKgMax!==undefined&&bases.size===1){
   const weightLabel=exercise.recording?Hybrid.recording.weightLabel(exercise.recording).replace(', кг',''):'Макс. вес';
   details.push(weightLabel+' '+fmt(metrics.weightKgMax)+' кг');
  }
  if(metrics.addedWeightKgMax!==undefined)details.push('Доп. вес до '+fmt(metrics.addedWeightKgMax)+' кг');
  if(metrics.repsSum!==undefined)details.push(fmt(metrics.repsSum)+' повт.');
  if(metrics.distanceMSum!==undefined)details.push(fmt(metrics.distanceMSum)+' м');
  if(metrics.durationSecSum!==undefined)details.push('Время '+model.formatDuration(metrics.durationSecSum));
  if(metrics.totalAttempts)details.push(metrics.successfulAttempts+'/'+metrics.totalAttempts+' удачных');
  else if(metrics.setsCount)details.push(metrics.setsCount+' '+plural(metrics.setsCount,['подход','подхода','подходов']));
  const line=el('p');
  line.append(el('strong',exerciseLabel(exercise)+(exercise.variant?' · '+exercise.variant:'')));
  if(details.length)line.append(document.createTextNode(' · '+details.join(' · ')));
  card.append(line);
 }

 const frequency=Hybrid.simpleStats.frequency(previous,draft.date);
 const selected=new Map();
 for(const section of draft.sections)for(const exercise of section.exercises){
  if(blockId(section.id,exercise.exerciseId)===block)selected.set(exercise.exerciseId,exerciseLabel(exercise));
 }
 for(const [id,name] of selected){
  const last=frequency.get(id);
  if(last?.lastDate===workout.date&&exercises.some(exercise=>exercise.exerciseId===id))continue;
  card.append(el('p',name+' · '+(last?'последний раз '+dateLabel(last.lastDate):'ещё нет записей'),'muted exercise-last-done'));
 }

 const choices=libraryEntries(block);
 if(choices.length>1){
  const entries=choices
   .map(item=>({...item,count:frequency.get(item.id)?.count28??0}));
  const highest=Math.max(0,...entries.map(item=>item.count));
  const lessOften=entries.filter(item=>highest-item.count>=2&&item.count*2<=highest);
  if(lessOften.length){
   const names=lessOften.map(item=>item.name+' ('+item.count+')');
   card.append(el('p','Реже за 28 дней: '+names.join(', ')+' · максимум в блоке: '+highest,'muted'));
  }
 }
 root.append(card);
}

function renderToday(){
 $('#workout-date').value=draft.date;$('#workout-note').value=draft.note;
 $('#add-exercise').hidden=$('#add-group').hidden=currentBlock==='anaerobic';
 const workout=isWorkoutBlock();
 const preparing=preparingWorkoutBlock();
 $('#block-workspace').toggleAttribute('data-workout-entry',workout);
 $('#block-workspace').toggleAttribute('data-preparing',preparing);
 $('#workout-preparation').hidden=!preparing;
 renderQuickChoices();renderFlow();renderIntervalEdit();renderBlockTimer();renderBlockReminder();weeklyView.renderHint(currentBlock);
 $('#block-home').hidden=!!currentBlock;$('#block-workspace').hidden=!currentBlock;$('.session-start').hidden=!!currentBlock;$('.session-heading').hidden=!!currentBlock;
 renderCompactEntry();
 $('#repeat-last').disabled=!ready||busy||!history.length;$('#save-template').disabled=!ready||busy||!count(draft);
 showTimerRecovery();updateTimerDisplay();updateTotal()
}

const draftExercises=()=>draft.sections.flatMap((section,index)=>section.exercises.map(exercise=>({exercise,section:sectionDefinition(section.id)})));
function groupResultText(group){const parts=[];if(group.result&&model.filled(group.result))parts.push('Итог: '+result(group.result));if(group.roundResults?.length)parts.push(group.roundResults.map(round=>'Круг '+round.round+': '+result(round)).join(' · '));return parts.join(' · ')}
function flowItems(workout){
 const items=[...(workout.groups||[]).map(group=>({type:'group',token:'g:'+group.id,group})),...workout.sections.flatMap((section,index)=>section.exercises.map((exercise,position)=>({type:'exercise',token:'e:'+exercise.id,exercise,section,index,position})).filter(item=>!item.exercise.groupId))];
 const byToken=new Map(items.map(item=>[item.token,item])),ordered=(workout.order||[]).map(token=>byToken.get(token)).filter(Boolean);
 for(const item of items)if(!ordered.includes(item))ordered.push(item);
 return ordered;
}
function ensureDraftOrder(){draft.order=flowItems(draft).map(item=>item.token)}
function syncDraftOrder(){ensureDraftOrder();saveDraft();renderToday()}
function groupSection(group){return blockId(group.sectionId||groupMembers(draft,group)[0]?.section.id||'capacity',groupMembers(draft,group)[0]?.exercise.exerciseId)}
function visibleFlow(){
 return flowItems(draft).filter(item=>!currentBlock||
  (item.type==='exercise'?blockId(item.section.id,item.exercise.exerciseId):groupSection(item.group))===currentBlock);
}
function workspaceEntries(flow){
 return flow.flatMap(item=>item.type==='exercise'?[item]:
  groupMembers(draft,item.group).map(member=>({...member,group:item.group})));
}
function selectedWorkspaceEntry(entries,state=compactState()){
 return entries.find(item=>item.exercise.id===state.selected.get(currentBlock))||entries.at(-1);
}
function renderFlow(){
 const root=$('#group-list');root.replaceChildren();const flow=visibleFlow();
 if(!flow.length){root.append(el('p',currentBlock==='anaerobic'?'':isWorkoutBlock()?'Записей пока нет':'Добавь упражнение или комплекс.','flow-empty'));return}
 const selected=isWorkoutBlock()&&!$('#block-workspace').hasAttribute('data-preparing')?
  selectedWorkspaceEntry(workspaceEntries(flow)):null;
 for(const item of flow){
  if(item.type==='exercise'){
   if(!selected||selected.exercise===item.exercise)root.append(renderExercise(item.exercise,item.section,item.position));
   continue;
  }
  root.append(renderGroup(item.group));
 }
 if(!root.children.length)root.append(el('p','Добавь упражнение или комплекс.','flow-empty'));
}
function renderGroup(group){
 const card=el('section','','group-card'),members=groupMembers(draft,group),head=el('div','','group-card-head');card.dataset.group=group.id;
 const flow=flowItems(draft),position=flow.findIndex(item=>item.token==='g:'+group.id);
 const up=btn('↑',()=>moveFlowItem('g:'+group.id,-1),'icon-button','Поднять комплекс '+group.name),down=btn('↓',()=>moveFlowItem('g:'+group.id,1),'icon-button','Опустить комплекс '+group.name);up.disabled=position===0;down.disabled=position===flow.length-1;
 const menu=el('details','','group-menu');menu.append(el('summary','⋯'));menu.firstChild.setAttribute('aria-label','Настройки комплекса');menu.append(btn('Изменить',()=>openGroup(group),'text-button'),up,down,btn('Удалить',()=>removeGroup(group),'text-button'));head.append(el('strong',group.name),menu);card.append(head);
 if(group.entryMode==='rounds'){renderCircuit(card,group,members);return card}
 const info=[group.rounds?group.rounds+' '+plural(group.rounds,['круг','круга','кругов']):'',group.restSec!==undefined?'отдых '+fmt(group.restSec)+' сек':''].filter(Boolean);
 if(info.length)card.append(el('p',info.join(' · '),'muted'));if(group.note)card.append(el('p',group.note,'muted note-text'));
 if(group.plannedRounds)card.append(el('p','План: '+group.plannedRounds+' кругов.','pending-label'),workoutEntryAction('Выполнены все '+group.plannedRounds+' кругов',()=>{group.rounds=group.plannedRounds;delete group.plannedRounds;saveDraft();renderToday()}));
 card.append(renderGroupResults(group));
 members.forEach(({exercise,index,position})=>card.append(renderExercise(exercise,draft.sections[index],position,group)));
 card.append(btn('+ Упражнение в комплекс',()=>openPicker(sections.find(s=>s.id===currentBlock)||null,group.id),'secondary group-add'));return card;
}
function renderCircuit(card,group,members){
 const rounds=[...new Set([1,...members.flatMap(({exercise:e})=>e.records.map(r=>r.circuitRound||1))])].sort((a,b)=>a-b);
 let current=circuitRounds.get(group.id)||rounds.at(-1);if(!rounds.includes(current))current=rounds.at(-1);circuitRounds.set(group.id,current);
 const toolbar=el('div','','circuit-toolbar'),select=document.createElement('select');select.setAttribute('aria-label','Круг комплекса');for(const n of rounds)select.add(new Option('Круг '+n,n));select.value=current;select.onchange=()=>{circuitRounds.set(group.id,Number(select.value));renderToday()};toolbar.append(select);
 const repeatRound=workoutEntryAction('Повторить круг',()=>{
  const invalid=[...card.querySelectorAll('input')].find(i=>!i.checkValidity());if(invalid){invalid.reportValidity();return}
  const source=members.map(({exercise:e})=>({e,r:e.records.find(r=>(r.circuitRound||1)===current)}));
  if(!source.length||source.some(({r})=>!r||!model.isActual(r))){toast('Заполни упражнения текущего круга.');return}
  if(rounds.at(-1)>=500||members.some(({exercise:e})=>e.records.length>=500)){toast('Максимум 500 кругов.');return}
  const next=rounds.at(-1)+1;source.forEach(({e,r})=>{const copy=clone(r);copy.id=uid();copy.circuitRound=next;delete copy.pending;delete copy.attempts;copy.note='';e.records.push(copy)});circuitRounds.set(group.id,next);saveDraft();renderToday();
 });
 toolbar.append(repeatRound);
 if(rounds.length>1)toolbar.append(btn('×',async()=>{
  if(!ready||busy||writeBlocked)return;
  const snapshot=members.map(({exercise:e})=>({e,records:clone(e.records)})),workout=draft;
  const edits=compactEntries.get(draft)?.edits;
  const affected=[...(edits?.keys()||[])].filter(key=>{
   const [,groupId,round]=JSON.parse(key);
   return groupId===group.id&&round>=current;
  });
  if(!confirm('Удалить круг '+current+'?'+(affected.length?' Незаписанные значения в затронутых кругах будут сброшены.':'')))return;
  for(const key of affected)edits.delete(key);
  members.forEach(({exercise:e})=>{e.records=e.records.filter(r=>(r.circuitRound||1)!==current);e.records.forEach(r=>{if(r.circuitRound>current)r.circuitRound--})});const after=members.map(({exercise:e})=>JSON.stringify(e.records));circuitRounds.delete(group.id);
  const saving=saveDraft();
  renderToday();
  if(!await saving||draft!==workout||writeBlocked)return;
  toast('Круг удалён.',async()=>{if(!ready||busy||writeBlocked)return;if(draft!==workout||snapshot.some(({e},i)=>!draftExercises().some(item=>item.exercise===e)||JSON.stringify(e.records)!==after[i])){toast('Круг уже изменён, отмена недоступна.');return;}for(const {e,records} of snapshot)e.records=records;const saving=saveDraft();renderToday();await saving},10000);
 },'icon-button','Удалить круг'));
 card.append(toolbar);
 for(const {exercise:e,section,index} of members){
  const row=el('div','','circuit-exercise'),head=el('div','','circuit-exercise-head');head.append(el('strong',e.name+(e.variant?' · '+e.variant:'')+(e.recording&&Hybrid.recording.description(e.recording)?' · '+Hybrid.recording.description(e.recording):'')),btn('×',()=>{if(!confirm('Убрать «'+e.name+'» из всех кругов?'))return;section.exercises=section.exercises.filter(item=>item.id!==e.id);group.order=(group.order||[]).filter(id=>id!==e.id);saveDraft();renderToday()},'icon-button','Убрать '+e.name));row.append(head);
  const record=e.records.find(r=>(r.circuitRound||1)===current);
  const def=definition(e.exerciseId,e.name);
  row.append(record?renderRecordTable(e,def,[record],true):el('p','Нет записи в этом круге','muted'));
  row.append(renderExerciseSettings(e,section,def));card.append(row);
 }
 if(members.some(({exercise:e})=>e.records.some(r=>r.pending&&(r.circuitRound||1)===current)))card.append(workoutEntryAction('Круг выполнен',()=>{
  const invalid=[...card.querySelectorAll('input')].find(input=>!input.checkValidity());
  if(invalid){invalid.reportValidity();return}
  members.forEach(({exercise:e})=>e.records.filter(r=>(r.circuitRound||1)===current).forEach(r=>{delete r.pending;r.marked=true}));
  saveDraft();renderToday();
 }));
 card.append(btn('+ Упражнения',()=>openPicker(sections.find(s=>s.id===groupSection(group)),group.id),'secondary group-add'));
}
function renderGroupResults(group){
 const panel=el('details','','group-results');panel.append(el('summary','Результат комплекса и кругов'));
 const hint=el('p','Необязательно. Здесь можно отметить общий итог и время или заметку по каждому кругу.','muted');panel.append(hint);
 const overall=group.result||{id:uid(),note:''},fieldsWrap=el('div','','group-result-fields');if(overall.pending)fieldsWrap.classList.add('pending-record');
 for(const [key,label,unit] of fields){const wrap=el('label',label+(key==='durationSec'?' · сек / мин:сек':unit?' · '+unit:''));if(key==='durationSec'){wrap.append(timeInput(overall,()=>{group.result=overall;saveDraft()}));fieldsWrap.append(wrap);continue}const input=document.createElement('input');input.type='number';input.min='0';input.step=key==='reps'||key==='rounds'?'1':'any';input.inputMode=key==='reps'||key==='rounds'?'numeric':'decimal';input.placeholder='—';input.value=overall[key]===undefined?'':String(key==='durationSec'?Number(overall[key])/60:overall[key]);input.oninput=()=>{group.result=overall;if(input.value==='')delete overall[key];else overall[key]=String(key==='durationSec'?Number(input.value)*60:Number(input.value));saveDraft()};wrap.append(input);fieldsWrap.append(wrap)}
 panel.append(el('h4','Общий итог'),fieldsWrap);if(overall.pending)panel.append(el('p','Итог — неподтверждённая заготовка','pending-label'),confirmControl(overall,'Подтвердить общий итог'));
 const rounds=group.roundResults||[];const roundList=el('div','','round-result-list');rounds.forEach(round=>{const row=el('div','','round-result'),head=el('div','','round-result-head');head.append(el('strong','Круг '+round.round),btn('×',()=>{group.roundResults=rounds.filter(item=>item.id!==round.id);saveDraft();renderToday()},'icon-button','Удалить результат круга '+round.round));row.append(head);const time=el('label','Время · сек / мин:сек'),roundTime=timeInput(round,saveDraft);time.append(roundTime);if(round.pending){row.classList.add('pending-record');row.append(confirmControl(round,'Подтвердить круг '+round.round))}row.append(time);roundList.append(row)});panel.append(el('h4','Отдельные круги'),roundList);
 const nextRound=()=>{const used=new Set(rounds.map(item=>item.round));for(let n=1;n<=1000;n++)if(!used.has(n))return n;return null};const add=workoutEntryAction('+ Отметить круг',()=>{const round=nextRound();if(!round)return;group.roundResults??=[];group.roundResults.push({id:uid(),round,note:'',marked:true});saveDraft();renderToday()});if(group.rounds&&rounds.length>=group.rounds)add.disabled=true;panel.append(add);
 if(workoutEntryBlocked())panel.querySelectorAll('input').forEach(input=>{input.disabled=true});
 return panel;
}
function openGroup(group=null,section=null){
 if(!ready||busy||(!group&&(draft.groups||[]).length>=30))return;
 editingGroupId=group?.id||null;groupSectionId=group?groupSection(group):section?.id||'capacity';$('#group-title').textContent=group?'Изменить комплекс':'Новый комплекс';$('#group-section').value=groupSectionId||'';$('#group-name').value=group?.name||'Комплекс';$('#group-numbers').hidden=!group||group.entryMode==='rounds';$('#group-rounds').value=group?.rounds??'';$('#group-rest').value=group?.restSec??'';$('#group-error').hidden=true;$('#group-members-field').hidden=!count(draft);
 const root=$('#group-member-options');root.replaceChildren();flowItems(draft).flatMap(item=>item.type==='group'?groupMembers(draft,item.group):[item]).forEach(({exercise,section})=>{const label=el('label','','group-member'),input=document.createElement('input');input.type='checkbox';input.value=exercise.id;input.checked=!!group&&exercise.groupId===group.id;label.append(input,document.createTextNode(sectionDefinition(section.id).number+' · '+exerciseLabel(exercise)));root.append(label)});
 $('#group-dialog').showModal();
}
function removeGroup(group){
 if(!confirm('Удалить связку «'+group.name+'»? Упражнения и записи останутся.'))return;
 ensureDraftOrder();const members=groupMembers(draft,group).map(item=>'e:'+item.exercise.id),position=draft.order.indexOf('g:'+group.id);draft.order.splice(position,1,...members);draft.groups=draft.groups.filter(item=>item.id!==group.id);draftExercises().forEach(({exercise})=>{if(exercise.groupId===group.id)delete exercise.groupId});syncDraftOrder();
}
function moveFlowItem(token,delta){ensureDraftOrder();const i=draft.order.indexOf(token),j=i+delta;if(i<0||j<0||j>=draft.order.length)return;[draft.order[i],draft.order[j]]=[draft.order[j],draft.order[i]];saveDraft();renderToday()}
function moveGroupMember(group,exercise,delta){const order=groupMembers(draft,group).map(item=>item.exercise.id),i=order.indexOf(exercise.id),j=i+delta;if(j<0||j>=order.length)return;[order[i],order[j]]=[order[j],order[i]];group.order=order;saveDraft();renderToday()}
function copyLastRecord(exercise){
 if(!ready||busy||writeBlocked||workoutEntryBlocked()||!exercise.records.length)return;
 if(exercise.records.length>=500){toast('Максимум 500 записей.');return}
 const record=makeRecord({...exercise.records.at(-1),note:''});
 if(definition(exercise.exerciseId,exercise.name).bodyweight&&!record.bodyweightMode)record.bodyweightMode='self';
 exercise.records.push(record);
 collapsedExercises.delete(exercise.id);
 saveDraft();
 renderToday();
 focusLogRecord(record.id);
}

function renderExerciseSettings(exercise,section,def){
 const settings=el('details','','exercise-settings');settings.append(el('summary','⋯'));settings.firstChild.setAttribute('aria-label','Настройки упражнения');
 const context=selectControl('Блок',sections.map(s=>[s.id,s.title]),blockId(section.id,exercise.exerciseId));context.input.className='exercise-context';context.input.onchange=()=>{const owner=draft.sections.find(s=>s.id===section.id),target=draft.sections.find(s=>s.id===context.input.value);owner.exercises=owner.exercises.filter(e=>e.id!==exercise.id);target.exercises.push(exercise);saveDraft();renderToday()};settings.append(context.wrap);return settings
}
function renderExercise(exercise,section,index,group=null){
 const card=el('article','','exercise');card.dataset.item=exercise.id;const def=definition(exercise.exerciseId,exercise.name);
 const head=el('div','','exercise-title');head.append(el('h3',exerciseLabel(exercise)+(exercise.recording&&Hybrid.recording.description(exercise.recording)?' · '+Hybrid.recording.description(exercise.recording):'')));
 const peers=group?groupMembers(draft,group).map(item=>item.exercise):flowItems(draft).map(item=>item.type==='exercise'?item.exercise:item.group),peerIndex=peers.indexOf(exercise);
 const up=btn('↑',()=>group?moveGroupMember(group,exercise,-1):moveFlowItem('e:'+exercise.id,-1),'icon-button','Поднять '+exerciseLabel(exercise)),down=btn('↓',()=>group?moveGroupMember(group,exercise,1):moveFlowItem('e:'+exercise.id,1),'icon-button','Опустить '+exerciseLabel(exercise));up.disabled=peerIndex===0;down.disabled=peerIndex===peers.length-1;
 const remove=btn('Убрать упражнение',()=>{if((exercise.records.some(model.filled)||exercise.note)&&!confirm('Убрать «'+exerciseLabel(exercise)+'»?'))return;const owner=draft.sections.find(s=>s.id===section.id);owner.exercises=owner.exercises.filter(e=>e.id!==exercise.id);if(group?.order)group.order=group.order.filter(id=>id!==exercise.id);syncDraftOrder()},'text-button','Убрать '+exerciseLabel(exercise));card.append(head);const body=el('div','','exercise-body');const folded=collapsedExercises.has(exercise.id);body.hidden=folded;const actual=exercise.records.filter(model.isActual),lastActual=actual.at(-1),summary=el('p',actual.reduce((n,r)=>n+model.setCount(r),0)+' подходов записано'+(exercise.records.some(r=>r.pending)?' · '+exercise.records.filter(r=>r.pending).length+' заготовок':'')+(lastActual?' · последний: '+result(lastActual,exercise.recording):''),'collapsed-summary');summary.hidden=!folded;const toggle=btn(folded?'Развернуть':'Свернуть',()=>{const completedRecords=exercise.records.filter(model.isActual);summary.textContent=completedRecords.reduce((n,r)=>n+model.setCount(r),0)+' подходов записано'+(exercise.records.some(r=>r.pending)?' · '+exercise.records.filter(r=>r.pending).length+' заготовок':'')+(completedRecords.length?' · последний: '+result(completedRecords.at(-1),exercise.recording):'');const collapsed=!body.hidden;body.hidden=collapsed;summary.hidden=!collapsed;toggle.textContent=collapsed?'Развернуть':'Свернуть';toggle.setAttribute('aria-expanded',String(!collapsed));if(collapsed)collapsedExercises.add(exercise.id);else collapsedExercises.delete(exercise.id)},'text-button collapse-exercise');toggle.setAttribute('aria-expanded',String(!folded));head.append(toggle);card.append(summary,body);const cardRoot=card;
 if(exercise.variant)body.append(el('p',exercise.variant,'group-tag'));
 const preparing=$('#block-workspace').hasAttribute('data-preparing');
 if(preparing){
  const prior=previousWorkoutRecords(exercise).at(-1);
  body.append(el('p',prior?'Последнее: '+workoutRecordText(prior.exercise,prior.record):'Нет предыдущих записей','preparation-result muted'));
 }
 const settings=renderExerciseSettings(exercise,section,def);head.append(settings);
 if(isWorkoutBlock()&&!preparing){
  const metrics=model.metrics(exercise);
  if(exercise.recording?.type==='carry'&&metrics.distanceMSum!==undefined){
   const caption=el('div','','workout-log-caption carry-totals');
   const distance=el('div','Дистанция сегодня'),sets=el('div','Подходы');
   distance.append(el('strong',fmt(metrics.distanceMSum)+' м'));
   sets.append(el('strong',String(metrics.setsCount)));
   caption.append(distance,sets);
   body.append(caption);
  }else if(!Hybrid.attemptExerciseIds.includes(exercise.exerciseId)&&metrics.repsSum!==undefined){
   const caption=el('div','','workout-log-caption');
   caption.append(el('strong','Сегодня'),el('span',metrics.setsCount+' подх. · '+fmt(metrics.repsSum)+' повт.'));
   body.append(caption);
  }
 }
 if(!preparing||exercise.records.some(record=>model.isActual(record)||record.pending)){
  body.append(renderRecordTable(exercise,def,preparing?exercise.records.filter(record=>model.isActual(record)||record.pending):exercise.records));
 }
 const copy=btn('Копировать',()=>copyLastRecord(exercise),'text-button');
 copy.disabled=workoutEntryBlocked()||!exercise.records.length;
 settings.append(up,down,copy,remove);
 return cardRoot
}
function recordFields(exercise,def){
 return exercise.recording?Hybrid.recording.fields(exercise.recording):[...new Set([
  ...visible(def),...exercise.records.flatMap(record=>keys.filter(key=>record[key]!==undefined))
 ])];
}
function recordDistanceInKm(exercise,def){
 return (exercise.recording?.distanceUnit||def.distanceUnit)==='km';
}
function recordCaption(exercise,def,key,record){
 if(key==='reps'&&exercise.exerciseId==='interval-run')return 'Ускорения';
 if(key==='reps'&&Hybrid.powerReps(exercise.exerciseId))return 'Успешные повторы';
 if(key==='sets')return 'Подходов';
 if(key==='durationSec')return 'Время';
 if(key==='weightKg'){
  if((exercise.exerciseId==='press'||exercise.exerciseId==='trap-bar-deadlift'||exercise.exerciseId===Hybrid.explosiveLiftId)&&exercise.recording?.weight==='total')return 'Общий вес, кг';
  return exercise.recording?Hybrid.recording.weightLabel(exercise.recording)
   :record?'Вес, кг · '+(basisNames[record.weightBasis]||'как записано'):'Вес, кг';
 }
 const [,label,unit]=names[key];
 return label+(unit?', '+(key==='distanceM'&&recordDistanceInKm(exercise,def)?'км':unit):'');
}

function renderRecordFields(root,exercise,r,def,onChange){
 const profile=exercise.recording;
 const shown=recordFields(exercise,def);
 function field(key){
  if(key==='durationSec'){
   const wrap=el('label','Время, сек / мин:сек');
   const input=timeInput(r,onChange,root.id==='compact-fields'
    ?'Время результата, сек или мин:сек':'Время, сек или мин:сек');
   input.dataset.field=key;
   wrap.append(input);
   return wrap;
  }
  const factor=key==='distanceM'&&recordDistanceInKm(exercise,def)?1000:1;
  const wrap=el('label',recordCaption(exercise,def,key,r)),input=document.createElement('input');
  input.type='number';
  input.dataset.field=key;
  input.min='0';
  input.step=key==='reps'||key==='rounds'?'1':'any';
  input.inputMode=input.step==='1'?'numeric':'decimal';
  input.placeholder=key==='reps'&&Hybrid.attemptExerciseIds.includes(exercise.exerciseId)?'0 — неудачно':'—';
  input.value=r[key]===undefined||r[key]===''?'':String(Number(r[key])/factor);
  input.oninput=()=>{
   if(input.value==='')delete r[key];else r[key]=String(Number(input.value)*factor);
   if(key==='weightKg'&&profile){
    if(input.value==='')delete r.weightBasis;else r.weightBasis=profile.weight==='implement'?'perImplement':'total';
   }
   if(key==='addedWeightKg'&&(profile?.weight==='added'||def.bodyweight)){
    r.bodyweightMode=input.value&&Number(input.value)>0?'weighted':'self';
   }
   onChange();
  };
  wrap.append(input);
  return wrap;
 }
 shown.forEach(key=>root.append(field(key)));
 const groupedSets=exercise.exerciseId===rotationSwingId||Hybrid.powerReps(exercise.exerciseId)||
  draft.sections.some(s=>['lower','upper','strength'].includes(s.id)&&s.exercises.includes(exercise));
 if(r.sets!==undefined||groupedSets&&!r.circuitRound){
  if(shown.length===2)root.classList.add('with-sets');
  const wrap=el('label','Подходы'),input=document.createElement('input');input.type='number';input.dataset.field='sets';input.min='1';input.max='500';input.step='1';input.inputMode='numeric';input.required=true;input.className='set-count';input.value=String(model.setCount(r));input.oninput=()=>{if(input.value==='')delete r.sets;else r.sets=Number(input.value);onChange()};wrap.append(input);root.append(wrap);
 }
 const columns=root.querySelectorAll('label').length;
 root.style.setProperty('--record-columns',Math.max(1,columns));
 root.classList.toggle('wide-record',columns>3);
}

function compactState(){
 if(!compactEntries.has(draft))compactEntries.set(draft,{
  selected:new Map(),edits:new Map(),retained:new Map(),details:new Map(),inputRevision:0,pendingWrites:0
 });
 return compactEntries.get(draft);
}

function previousCompactRecord(exercise){
 const current=exercise.records.findLast(model.isActual);
 if(current)return current;
 const profile=JSON.stringify(exercise.recording);
 for(const workout of sorted()){
  const previous=workout.sections.flatMap(section=>section.exercises).find(item=>
   item.exerciseId===exercise.exerciseId&&item.variant===exercise.variant&&JSON.stringify(item.recording)===profile);
  const record=previous?.records.findLast(model.isActual);
  if(record)return record;
 }
}

function previousWorkoutRecords(exercise){
 for(const workout of sorted()){
  if(workout.id===editingWorkoutId||workout.date>draft.date||
   (editingBase&&workout.date===editingBase.date&&workout.completedAt>=editingBase.completedAt))continue;
  const records=matches(workout,exercise.exerciseId).filter(item=>(item.variant||'')===(exercise.variant||''))
   .flatMap(item=>item.records.filter(model.isActual).map(record=>({exercise:item,record})));
  if(records.length)return records;
 }
 return [];
}

function workoutWeight(exercise,record){
 const {weightKg,weightBasis}=record;
 if(weightKg==null||weightKg==='')return '—';
 const profile=exercise.recording;
 const count=profile?.weight==='implement'&&(!weightBasis||weightBasis==='perImplement')?profile.implements:1;
 return (count>1?count+' × ':'')+formatResultNumber(weightKg)+' кг';
}

function workoutRecordText(exercise,record){
 const parts=[];
 const profile=exercise.recording;
 if(record.weightKg!=null){
  parts.push(workoutWeight(exercise,record));
  if(!profile)parts.push(basisNames[record.weightBasis]||'база веса не указана');
 }
 if(record.reps!=null&&(!Hybrid.attemptExerciseIds.includes(exercise.exerciseId)||record.reps>0))parts.push(formatResultNumber(record.reps)+' повт.');
 if(profile?.type==='bodyweight'||record.addedWeightKg!=null){
  parts.push(record.addedWeightKg>0?'+'+formatResultNumber(record.addedWeightKg)+' кг':record.bodyweightMode==='assisted'?'с помощью':'свой вес');
 }
 if(record.distanceM!=null)parts.push(formatResultNumber(record.distanceM)+' м');
 if(record.durationSec!=null)parts.push(model.formatDuration(record.durationSec));
 if(model.setCount(record)>1)parts.push(model.setCount(record)+' подх.');
 const outcome=Hybrid.attemptExerciseIds.includes(exercise.exerciseId)&&model.attemptOutcome(exercise,record);
 if(outcome&&(outcome.successful||outcome.failed))parts.push(outcome.successful+' из '+(outcome.successful+outcome.failed)+' удачно');
 return parts.join(' · ')||'Запись без измерений';
}

function renderWorkoutPrevious(exercise,state){
 const root=$('#workout-previous');
 root.replaceChildren();
 root.hidden=!exercise;
 if(!exercise)return;
 const records=previousWorkoutRecords(exercise);
 const detail=el('details','','workout-surface workout-previous');
 detail.open=state.details.get(exercise.id)===true;
 const title=el('summary','Последнее выполнение');
 title.append(el('strong',records.length?workoutRecordText(records.at(-1).exercise,records.at(-1).record):'Нет предыдущих записей'));
 detail.append(title);
 if(records.length>1){
  const list=el('ul');
  for(const entry of records)list.append(el('li',workoutRecordText(entry.exercise,entry.record)));
  detail.append(list);
 }
 detail.ontoggle=()=>state.details.set(exercise.id,detail.open);
 root.append(detail);
}

function addInputSteppers(input,step){
 const wrapper=input.parentElement;
 const label=el('label',wrapper.textContent);
 const id='compact-value-'+input.dataset.field;
 input.id=id;
 label.htmlFor=id;
 const field=el('div','','workout-number');
 const control=el('span','','workout-stepper');
 wrapper.replaceWith(field);
 field.append(label,control);
 const change=direction=>{
  const value=Number(input.value)||0;
  input.value=String(Math.max(Number(input.min),Math.round((value+direction*step)*100)/100));
  input.dispatchEvent(new Event('input',{bubbles:true}));
 };
 control.append(btn('−',()=>change(-1),'secondary','Уменьшить: '+label.textContent),input,
  btn('+',()=>change(1),'secondary','Увеличить: '+label.textContent));
}

function renderCompactEntry(){
 const form=$('#compact-entry'),select=$('#compact-exercise'),fields=$('#compact-fields');
 const save=$('#compact-save'),repeat=$('#compact-repeat'),roundLabel=$('#compact-round'),status=$('#compact-status');
 const heading=$('.compact-entry-heading'),choice=$('#workout-exercise-choice');
 const fail=$('#compact-fail'),score=$('#attempt-score'),groupFields=$('#compact-group'),undo=$('#compact-undo');
 const workout=isWorkoutBlock();
 form.noValidate=workout;
 const preparing=$('#block-workspace').hasAttribute('data-preparing');
 const state=compactState();
 form.toggleAttribute('data-saving',!!(state.entryCooldown||state.saving));
 if(workout&&heading.parentNode!==choice)choice.append(heading);
 else if(!workout&&heading.parentNode!==form)form.prepend(heading);
 const entries=currentBlock&&ready&&!busy&&!writeBlocked&&$('#interval-edit').hidden?workspaceEntries(visibleFlow()):[];
 form.hidden=!entries.length||workoutEntryBlocked();
 heading.hidden=!entries.length||preparing;
 select.disabled=!entries.length;
 fail.hidden=score.hidden=groupFields.hidden=undo.hidden=true;
 if(!entries.length||preparing){renderWorkoutPrevious(null);syncVisualViewport();return}
 const entry=selectedWorkspaceEntry(entries,state);
 const {exercise,group}=entry;
 select.replaceChildren(...entries.map((item,index)=>{
  const label=exerciseLabel(item.exercise)+(item.group?' · '+item.group.name:'')+(item.exercise.variant?' · '+item.exercise.variant:'');
  return new Option((entries.length>1?(index+1)+'. ':'')+label,item.exercise.id);
 }));
 select.value=exercise.id;
 renderWorkoutPrevious(workout?exercise:null,state);
 select.onchange=()=>{
  state.selected.set(currentBlock,select.value);
  if(workout)renderFlow();
  renderCompactEntry();
  select.focus({preventScroll:true});
 };
 const round=group?.entryMode==='rounds'?(circuitRounds.get(group.id)||1):null;
 const existing=round?exercise.records.find(record=>(record.circuitRound||1)===round):null;
 const blank=!round&&exercise.records.findLast(record=>!model.filled(record)&&!record.pending&&record.sets===undefined);
 const previous=previousCompactRecord(exercise);
 const def=definition(exercise.exerciseId,exercise.name);
 const candidate=existing?clone(existing):makeRecord(previous);
 if(!existing){candidate.note='';delete candidate.sets}
 if(round)candidate.circuitRound=round;
 if((exercise.recording?.type==='bodyweight'||def.bodyweight)&&!candidate.bodyweightMode)candidate.bodyweightMode='self';
 const attempts=workout&&!round&&Hybrid.attemptExerciseIds.includes(exercise.exerciseId);
 form.toggleAttribute('data-attempts',attempts);
 const journal=$('#block-workspace .group-panel');
 if(attempts&&form.nextElementSibling!==journal)journal.before(form);
 if(!attempts&&journal.nextElementSibling!==form)journal.after(form);
 if(attempts&&!(Number(candidate.reps)>0))candidate.reps=1;
 roundLabel.hidden=!round;
 roundLabel.textContent=round?'Круг '+round:'';
 const recorded=!!existing&&(model.filled(existing)||existing.pending);
 fields.hidden=recorded;
 save.hidden=recorded;
 repeat.hidden=!!round;
 status.hidden=!recorded;
 status.textContent=existing?.pending?'План круга можно открыть в журнале.':'Результат круга в журнале.';
 if(recorded){
  fields.replaceChildren();
  form.onsubmit=event=>event.preventDefault();
  syncVisualViewport();
  return;
 }
 const key=JSON.stringify([exercise.id,group?.id,round,existing?.id]);
 const retained=state.retained.get(key);
 const edits=state.edits.get(key);
 fields.replaceChildren();
 fields.classList.remove('with-sets');
 renderRecordFields(fields,exercise,candidate,def,()=>{});
 const inputs=[...fields.querySelectorAll('input')];
 const setsInput=inputs.find(input=>input.dataset.field==='sets');
 const groupEntry=workout&&!round&&!attempts&&!!setsInput;
 const groupButton=$('#compact-save-group');
 groupFields.querySelector('label')?.remove();
 if(groupEntry)groupButton.before(setsInput.parentElement);
 groupFields.hidden=!groupEntry;
 if(!groupEntry||groupFields.dataset.exercise!==exercise.id)groupFields.open=false;
 groupFields.dataset.exercise=exercise.id;
 fields.classList.toggle('with-sets',!groupEntry&&fields.classList.contains('with-sets'));
 if(groupEntry)fields.style.setProperty('--record-columns',inputs.length-1);
 const initialValues=new Map();
 for(const input of inputs){
  const field=input.dataset.field;
  if(retained?.has(field)){input.value=retained.get(field);input.oninput()}
  initialValues.set(field,input.value);
  if(edits?.has(field)){input.value=edits.get(field).value;input.oninput()}
  if(workout&&!round&&['reps','addedWeightKg','weightKg'].includes(field)&&exercise.recording?.type!=='carry'){
   addInputSteppers(input,field==='reps'?1:2.5);
  }
 }
 save.textContent=attempts?'✓ Удачно':workout?'Записать подход':'✓';
 save.setAttribute('aria-label',attempts?'Удачно':workout?'Записать подход':'Записать');
 save.title=save.getAttribute('aria-label');
 fail.hidden=score.hidden=!attempts;
 const updateScore=()=>{
  if(!attempts)return;
  const rows=model.attemptBreakdown([exercise]);
  const weight=candidate.weightKg;
  const totals=rows.filter(row=>weight!=null&&row.weight===Number(weight)&&
   (row.basis===(candidate.weightBasis||'')||(!row.basis&&exercise.recording)))
   .reduce((sum,row)=>({successful:sum.successful+row.successful,total:sum.total+row.total}),{successful:0,total:0});
  score.textContent=totals.total?totals.successful+' из '+totals.total+' · '+fmt(totals.successful/totals.total*100)+'% удачно':
   weight==null?'Укажи рабочий вес':'На этом весе пока нет попыток';
 };
 updateScore();
 const updateRepeat=()=>{repeat.hidden=!!round||workout;repeat.disabled=!previous||state.edits.has(key)};
 updateRepeat();
 form.oninput=event=>{
  if(!inputs.includes(event.target))return;
  const {dataset:{field},value}=event.target;
  const changes=new Map(state.edits.get(key));
  // A pending write can change the defaults when it redraws the panel.
  if(workout&&!state.pendingWrites&&initialValues.get(field)===value)changes.delete(field);
  else changes.set(field,{value,revision:++state.inputRevision});
  if(changes.size)state.edits.set(key,changes);else state.edits.delete(key);
  updateRepeat();
  updateScore();
 };
 const undoId=exercise.records.findLast(model.isActual)?.id;
 undo.hidden=!workout||!undoId||!!round;
 undo.onclick=async()=>{
  const index=exercise.records.findIndex(record=>record.id===undoId);
  if(!ready||busy||writeBlocked||state.saving||index<0)return;
  state.saving=true;
  updateTotal();
  try{await deleteRecord(exercise,index)}
  finally{
   state.saving=false;
   if(!state.entryCooldown&&compactEntries.get(draft)===state)form.removeAttribute('data-saving');
   updateTotal();
  }
 };
 const original=JSON.stringify(existing);
 async function commit(record,action){
  if(!ready||busy||writeBlocked||form.hidden||workoutEntryBlocked())return;
  if(workout&&(state.saving||state.entryCooldown))return;
  const invalid=workout&&inputs.find(input=>{
   if(groupEntry&&input===setsInput&&action!==groupButton)return false;
   if(attempts&&action===fail&&input.dataset.field==='reps')return false;
   return !input.checkValidity();
  });
  if(invalid){invalid.reportValidity();return}
  if(existing&&original!==JSON.stringify(existing)){
   renderCompactEntry();
   toast('Запись круга изменилась в журнале. Проверь значения.');
   return;
  }
  const replace=existing||(blank&&!model.filled(blank)&&blank.sets===undefined?blank:null);
  if(!replace&&exercise.records.length>=500){toast('Максимум 500 записей.');return}
  if(!existing){
   const visibleFields=new Set(inputs.map(input=>input.dataset.field));
   for(const field of keys)if(!visibleFields.has(field))delete record[field];
  }
  if(attempts){
   if(record.weightKg==null||action!==fail&&!(Number(record.reps)>0)){
    toast('Укажи вес и число повторений. Для неудачи достаточно веса.');
    return;
   }
   if(action===fail)record.reps=0;
  }
  if(groupEntry&&action===save)delete record.sets;
  if(groupEntry&&action===groupButton&&!(record.sets>=2)){toast('Укажи не менее двух одинаковых подходов.');return}
  if(workout&&exercise.recording?.type==='carry'&&
   (record.weightKg==null||!(Number(record.distanceM)>0))){
   toast('Укажи вес снаряда и фактически пройденную дистанцию.');
   return;
  }
  if(!keys.some(field=>record[field]!==undefined&&record[field]!=='')){
   toast('Введи результат подхода.');
   return;
  }
  const valid=validateLogRecord(exercise,record);
  if(valid!==true){toast(valid);return}
  if(replace){
   record.id=replace.id;
   exercise.records[exercise.records.indexOf(replace)]=record;
  }else exercise.records.push(record);
  const savedFields=workout&&!round?new Map(inputs.map(input=>[input.dataset.field,input.value])):null;
  const submittedRevision=state.inputRevision;
  if(workout){
   state.saving=true;
   state.entryCooldown=true;
   form.setAttribute('data-saving','');
   updateTotal();
   setTimeout(()=>{
    state.entryCooldown=false;
    if(compactState()===state&&!state.saving)form.removeAttribute('data-saving');
   },340);
  }else state.edits.delete(key);
  state.selected.set(currentBlock,exercise.id);
  collapsedExercises.delete(exercise.id);
  const saving=saveDraft();
  if(!workout)renderToday();
  const saved=await saving;
  if(workout)state.saving=false;
  if(compactState()===state&&!state.entryCooldown)form.removeAttribute('data-saving');
  if(workout)updateTotal();
  if(!saved||!draft.sections.some(section=>section.exercises.includes(exercise)))return;
  if(workout){
   if(savedFields)state.retained.set(key,savedFields);
   const changes=state.edits.get(key);
   if(changes){
    for(const [field,edit] of changes)if(edit.revision<=submittedRevision)changes.delete(field);
    if(!changes.size)state.edits.delete(key);
   }
   renderToday();
  }
  if(!form.hidden&&!form.contains(document.activeElement))(action===fail?fail:save).focus({preventScroll:true});
  focusLogRecord(record.id,false,!workout);
  $('#record-feedback').textContent='Записано: '+exerciseLabel(exercise)+' · '+(round?'круг '+round:'подход '+(exercise.records.indexOf(record)+1));
 }
 form.onsubmit=event=>{event.preventDefault();commit(clone(candidate),event.submitter||save)};
 repeat.onclick=()=>{
  if(!form.reportValidity())return;
  const record=makeRecord({...previous,note:''});
  if(def.bodyweight&&!record.bodyweightMode)record.bodyweightMode='self';
  commit(record,repeat);
 };
 syncVisualViewport();
}

function syncVisualViewport(){
 const form=$('#compact-entry'),viewport=window.visualViewport;
 const visible=!form.hidden&&!$('#today-view').hidden&&!$('#block-workspace').hidden;
 const fixed=visible&&!form.hasAttribute('data-attempts');
 const focused=document.activeElement;
 const layoutHeight=document.documentElement.clientHeight;
 const inset=viewport&&viewport.scale===1?Math.max(0,layoutHeight-viewport.height-viewport.offsetTop):0;
 const typing=visible&&focused?.matches('#today-view input,#today-view textarea');
 const inlineKeyboard=inset>0&&typing&&!form.contains(focused);
 if(inlineKeyboard)form.dataset.keyboard='inline';else delete form.dataset.keyboard;
 document.documentElement.style.setProperty('--visual-bottom-inset',inset+'px');
 document.documentElement.style.setProperty('--entry-viewport-height',(viewport?.height||window.innerHeight)+'px');
 document.documentElement.style.setProperty('--entry-height',fixed&&!inlineKeyboard?Math.ceil(form.getBoundingClientRect().height)+'px':'0px');
}

function validateLogRecord(exercise,record){
 if(exercise.exerciseId==='interval-run'&&exercise.recording?.type==='repetitions'&&!(Number(record.reps)>0))
  return 'Укажи число ускорений.';
 if(Hybrid.powerReps(exercise.exerciseId)&&currentBlock==='skill'){
  if(!(Number(record.reps)>0))return 'Укажи число успешных повторений.';
  if(exercise.exerciseId===Hybrid.explosiveLiftId&&record.weightKg==null)return 'Укажи общий вес штанги.';
 }
 try{
  // Use the existing model rules without validating unrelated unfinished rows.
  const preview=model.empty();
  preview.sections.find(section=>section.id===currentBlock).exercises.push({
   ...exercise,groupId:undefined,records:[record]
  });
  model.validate(preview);
  return true;
 }catch(error){return error.message}
}

function focusLogRecord(id,focus=true,scroll=true){
 requestAnimationFrame(()=>{
  const row=[...$('#group-list').querySelectorAll('[data-record]')].find(node=>node.dataset.record===id);
  row?.classList.add('record-confirmed');
  if(focus)row?.querySelector('button')?.focus({preventScroll:true});
  if(scroll)row?.scrollIntoView({block:'nearest'});
 });
}

function renderRecordTable(exercise,def,records=exercise.records,circuit=false,readOnly=false){
 if(!records.length)return el('p','Нет записанных подходов','muted');
 const columns=recordFields(exercise,def);
 const attempts=isWorkoutBlock()&&Hybrid.attemptExerciseIds.includes(exercise.exerciseId)&&!readOnly;
 for(const key of keys)if(!columns.includes(key)&&records.some(r=>r[key]!=null&&r[key]!==''))columns.push(key);
 if(records.some(r=>r.sets!==undefined))columns.push('sets');
 const wrap=el('div','','log-table-wrap'),table=el('table','','log-table'),head=el('thead'),headers=el('tr');
 table.setAttribute('aria-label',exerciseLabel(exercise));
 for(const label of [circuit?'Круг':'№',...columns.map(key=>recordCaption(exercise,def,key)),...(attempts?['Результат']:[])]){
  const cell=el('th',label);cell.scope='col';headers.append(cell);
 }
 head.append(headers);
 const body=el('tbody'),latest=readOnly?null:exercise.records.findLast(model.isActual);
 for(const record of records){
  const index=exercise.records.indexOf(record);
  const number=circuit?(record.circuitRound||1):index+1;
  const state=record.pending?'План':!model.isActual(record)?'Пусто':'';
  const row=el('tr','',readOnly?'history-result-row':'record-row');
  if(!readOnly){row.dataset.record=record.id;row.classList.toggle('latest-record',record===latest)}
  row.classList.toggle('planned-record',!!record.pending);
  const first=el('th');first.scope='row';
  if(readOnly)first.textContent=String(number)+(state?' · '+state:'');
  else{
   const edit=btn(String(number),()=>openRecordEditor(exercise,record,def,number,circuit),'log-edit',
    'Редактировать '+(circuit?'круг ':'подход ')+number+' · '+exerciseLabel(exercise)+(state?' · '+state:''));
   if(state)edit.append(el('span',state));
   first.append(edit);
   row.onclick=event=>{if(!event.target.closest('button'))edit.click()};
  }
  row.append(first);
  for(const key of columns){
   const value=record[key];
   const shown=key==='sets'?String(model.setCount(record))
    :value==null||value===''?'—'
    :key==='durationSec'?model.formatDuration(value)
    :formatResultNumber(key==='distanceM'&&recordDistanceInKm(exercise,def)?Number(value)/1000:value);
   const carryWeight=isWorkoutBlock()&&!circuit&&!readOnly&&exercise.recording?.type==='carry'&&key==='weightKg';
   const cell=el('td',carryWeight?workoutWeight(exercise,record):shown);
   if(key==='weightKg'&&!exercise.recording&&value!=null&&value!==''){
    const basis=basisNames[record.weightBasis]||(readOnly?'База веса не указана':'');
    if(basis)cell.append(el('small',basis));
   }
   row.append(cell);
  }
  if(attempts){
   const {successful,failed}=model.attemptOutcome(exercise,record);
   const total=successful+failed;
   row.append(el('td',total?(total===1?(successful?'✓ Удачно':'× Неудачно'):successful+' из '+total+' удачно'):'—'));
  }
  body.append(row);
 }
 table.append(head,body);wrap.append(table);
 return wrap;
}

function openRecordEditor(exercise,record,def,number,circuit){
 if(!ready||busy||writeBlocked)return;
 const dialog=$('#record-dialog'),form=$('#record-editor'),fields=$('#record-editor-fields');
 const confirmPlan=$('#record-confirm'),deleteButton=$('#record-delete'),error=$('#record-error');
 const workout=draft,changed=clone(record);
 const recordIndex=()=>draft===workout&&draft.sections.some(section=>section.exercises.includes(exercise))
  ?exercise.records.indexOf(record):-1;
 $('#record-title').textContent=exerciseLabel(exercise)+' · '+(circuit?'круг ':'подход ')+number;
 dialog.dataset.section=currentBlock;
 fields.replaceChildren();
 fields.classList.remove('with-sets');
 renderRecordFields(fields,exercise,changed,def,()=>{error.hidden=true});
 error.hidden=true;
 confirmPlan.hidden=!record.pending;
 confirmPlan.disabled=workoutEntryBlocked();
 $('#record-close').onclick=()=>dialog.close();
 form.onsubmit=event=>{
  event.preventDefault();
  const index=recordIndex();
  if(!ready||busy||writeBlocked||index<0)return;
  const next=clone(changed);
  if(event.submitter===confirmPlan){delete next.pending;next.marked=true}
  if(workoutEntryBlocked()&&!model.isActual(record)&&model.isActual(next)){
   error.textContent='Начни блок или подтверди время перед записью результата.';error.hidden=false;return;
  }
  const valid=validateLogRecord(exercise,next);
  if(valid!==true){error.textContent=valid;error.hidden=false;return}
  exercise.records[index]=next;
  dialog.close();
  saveDraft();
  renderToday();
  focusLogRecord(record.id);
 };
 deleteButton.onclick=()=>{
  const index=recordIndex();
  if(!ready||busy||writeBlocked||index<0)return;
  dialog.close();
  deleteRecord(exercise,index);
 };
 dialog.showModal();
}

function openPicker(section=null,groupId=null){$('#picker-filters').open=false;$('#close-picker').textContent=groupId?'Готово':'×';pickerSection=section;pickerGroupId=groupId;$('#picker-title').textContent=groupId?(draft.groups||[]).find(item=>item.id===groupId)?.name||'Комплекс':'Каталог упражнений';$('#picker-section').value=section?.id||'';$('#exercise-search').value='';$('#equipment-filter').value='all';renderPicker();$('#picker').showModal()}
function exerciseSection(id){
 const group=Hybrid.catalogGroupsForExercise(id)[0];
 const customBlock=blockId(catalog.find(entry=>entry.id===id)?.sectionId,id);
 return pickerSection||sections.find(section=>section.id===(group?.sectionId??customBlock))||sections[1];
}
function favoriteIn(def,sectionId=null){if(!def)return false;if(Array.isArray(def.favoriteSections))return sectionId?def.favoriteSections.some(id=>blockId(id)===sectionId):def.favoriteSections.length>0;return !!def.favorite&&(!sectionId||Hybrid.catalogGroupsForExercise(def.id).some(g=>g.sectionId===sectionId)||def.sectionId===sectionId)}
function toggleFavorite(id,name){const def=definition(id,name);if(pickerSection){const values=new Set((def.favoriteSections||sections.filter(s=>favoriteIn(def,s.id)).map(s=>s.id)).map(blockId));if(values.has(pickerSection.id))values.delete(pickerSection.id);else values.add(pickerSection.id);def.favoriteSections=[...values];def.favorite=values.size>0}else{def.favorite=!favoriteIn(def);delete def.favoriteSections}saveCatalog();renderPicker();renderQuickChoices()}
function approvedExercises(block){
 return Hybrid.catalogExerciseIds(block,catalog).map(id=>({
  id,name:Hybrid.exerciseProfiles[id].name,
  sectionId:block??Hybrid.catalogGroupsForExercise(id)[0].sectionId
 }));
}
function libraryEntries(block){
 // Interval runs are entered exclusively through the timer.
 return approvedExercises(block).filter(entry=>entry.id!=='interval-run');
}
function recentFor(sectionId=null){const recent=new Map();sorted().forEach(w=>w.sections.filter(s=>!sectionId||s.id===sectionId).forEach(s=>s.exercises.forEach(e=>{if(e.records.some(model.isActual)&&!recent.has(e.exerciseId))recent.set(e.exerciseId,recent.size)})));return recent}
function renderQuickChoices(){
 const root=$('#quick-blocks');
 root.replaceChildren();
 const items=flowItems(draft);
 sections.forEach((section,index)=>{
  const button=btn('',()=>{
   openWorkspaceBlock(section.id,$('#back-blocks'));
  },'block-tile');
  button.dataset.quickSection=section.id;
  button.dataset.section=section.id;
  button.disabled=!ready||busy;
  const entries=items.filter(item=>item.type==='exercise'
   ?blockId(item.section.id,item.exercise.exerciseId)===section.id:groupSection(item.group)===section.id);
  const records=entries.reduce((total,item)=>{
   if(item.type==='exercise')return total+item.exercise.records.filter(model.isActual).length;
   const group=item.group;
   return total+groupMembers(draft,group).reduce((n,member)=>n+member.exercise.records.filter(model.isActual).length,0)
    +(group.roundResults||[]).filter(model.isActual).length+Number(!!group.result&&model.isActual(group.result));
  },0);
  const meta=el('span','','tile-meta');
  if(records)meta.append(el('span',records+' '+plural(records,['запись','записи','записей'])));
  meta.append(el('span','','tile-time'));
  button.append(el('span','ABCDEF'[index],'block-ring'),el('strong',section.title),meta);
  root.append(button);
 });
 updateTimerDisplay();
}
function openWorkspaceBlock(id,focusTarget){
 if(!ready||busy||writeBlocked)return;
 currentBlock=id;
 renderToday();
 window.scrollTo(0,0);
 focusTarget?.focus({preventScroll:true});
}

function renderWorkspaceBlocks(){
 const nav=$('#workspace-blocks');
 if(!nav.children.length)for(const section of sections){
  const button=btn(section.number,()=>openWorkspaceBlock(section.id,button),'workspace-block',section.number+' · '+section.title);
  button.dataset.section=section.id;
  nav.append(button);
 }
 for(const button of nav.children){
  button.disabled=!ready||busy;
  button.setAttribute('aria-pressed',String(button.dataset.section===currentBlock));
 }
}

function renderBlockTimer(){
 if(!currentBlock)return;renderWorkspaceBlocks();const section=sections.find(s=>s.id===currentBlock);$('#block-title').textContent=section.title;$('#block-workspace').dataset.section=currentBlock;$('#timer-toggle').disabled=!ready||busy||!!editingWorkoutId||needsTimerRecovery();$('#manual-time').disabled=!ready||busy||(!editingWorkoutId&&needsTimerRecovery())||(currentBlock==='endurance'&&draft.runningVersion===1);$('#manual-time').setCustomValidity('');$('#manual-time').value=model.formatDuration(timerBlockTotal(currentBlock));updateTimerDisplay();
}
function updateTimerDisplay(){
 intervalUI.refresh();
 runningUI.refresh();
 const view=timerView(),activeBlock=activeTimerBlock(view);
 const total=$('#workout-clock');
 const lifecycle=!editingWorkoutId&&draft.lifecycle;
 const elapsed=lifecycle?.state==='running'&&view?workoutTimer.elapsedMs+view.elapsedMs:lifecycle?.elapsedMs;
 total.hidden=!lifecycle||lifecycle.elapsedIncomplete&&elapsed===0;
 if(lifecycle){
  const label=(lifecycle.elapsedIncomplete?'Учтённое время':'Время тренировки')+' · '+model.formatDuration(Math.floor(elapsed/1000));
  if(total.textContent!==label)total.textContent=label;
 }
 for(const tile of document.querySelectorAll('#quick-blocks .block-tile')){
  const id=tile.dataset.section,value=timerBlockTotal(id,view);
  tile.dataset.timing=String(activeBlock===id);
  const time=tile.querySelector('.tile-time');
  const state=blockStatus(id,view);
  const label=state==='idle'?'Не начат':model.formatDuration(Math.floor(value||0))+' · '+({running:'идёт',finished:'завершён',paused:'пауза'})[state];
  if(time.textContent!==label)time.textContent=label;
 }
 updateTrainingDock(activeBlock,view);
 if(!currentBlock)return;
 const t=draft.sectionTiming?.[currentBlock],value=timerBlockTotal(currentBlock,view),active=activeBlock===currentBlock;
 const workout=isWorkoutBlock(),state=blockStatus(currentBlock,view);
 const clock=$('#timer-value'),clockText=model.formatDuration(Math.floor(value||0));
 if(clock.textContent!==clockText)clock.textContent=clockText;
 const timerToggle=$('#timer-toggle'),timerText=active?'Пауза':preparingWorkoutBlock()?'Начать блок':
  workout?'Продолжить блок':state==='idle'?'Старт':'Продолжить';
 if(timerToggle.textContent!==timerText)timerToggle.textContent=timerText;
 timerToggle.setAttribute('aria-pressed',String(active));
 $('#finish-block').hidden=!workout||!!editingWorkoutId||needsTimerRecovery()||
  !(active||view?.blocks[currentBlock]?.status==='paused');
 $('#timer-started').textContent=t?.firstStartedAt?'Начало: '+new Date(t.firstStartedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 $('.block-clock').dataset.running=String(active);
 const other=activeBlock;$('#other-timer').textContent=other&&other!==currentBlock?'Идёт таймер «'+sectionDefinition(other).title+'». '+(['anaerobic','endurance'].includes(other)&&supportsTimers()?'Сначала поставь его на паузу.':'Старт переключит его на этот блок.'):'';
}
function updateTrainingDock(activeBlock=activeTimerBlock(),viewState=timerView()){
 const dock=$('#training-dock'),summary=$('#dashboard-summary');
 const view=$('[data-view][aria-current="page"]')?.dataset.view;
 const workoutStarted=ready&&!empty(draft);
 const candidates=[activeBlock,currentBlock];
 for(const section of draft.sections){
  for(const exercise of section.exercises)candidates.push(blockId(section.id,exercise.exerciseId));
 }
 candidates.push(...(draft.groups||[]).map(groupSection),...Object.keys(draft.sectionTiming||{}));
 const target=workoutStarted?candidates.find(id=>sections.some(section=>section.id===id)):null;
 const section=target?sectionDefinition(target):null;
 const elapsed=target?timerBlockTotal(target,viewState):null;
 const time=dock.querySelector('.training-dock-time');
 const timeLabel=elapsed===null?'':model.formatDuration(Math.floor(elapsed));
 dock.hidden=view==='today'&&!!currentBlock;
 dock.disabled=!ready||busy;
 dock.toggleAttribute('data-running',Boolean(target&&target===activeBlock));
 if(target)dock.dataset.section=target;else delete dock.dataset.section;
 dock.setAttribute('aria-label',section?'Вернуться к тренировке: '+section.title:'Открыть тренировку');
 time.hidden=!timeLabel;
 if(timeLabel)dock.setAttribute('aria-describedby',time.id);
 else dock.removeAttribute('aria-describedby');
 if(time.textContent!==timeLabel)time.textContent=timeLabel;
 summary.hidden=!workoutStarted||!!currentBlock;
 const summarySection=activeBlock?sectionDefinition(activeBlock):section;
 const summaryElapsed=activeBlock&&activeBlock!==target?timerBlockTotal(activeBlock,viewState):elapsed;
 const summaryTime=summaryElapsed===null?'':model.formatDuration(Math.floor(summaryElapsed));
 if(summarySection)summary.dataset.section=summarySection.id;else delete summary.dataset.section;
 $('#dashboard-summary-clock').hidden=!summaryTime;
 const exercises=draftExerciseCount();
 const values=[
  ['#dashboard-summary-count',exercises+' '+plural(exercises,['упражнение','упражнения','упражнений'])],
  ['#dashboard-summary-block',summarySection?.title||''],
  ['#dashboard-summary-time',summaryTime],
  ['#dashboard-summary-clock-state',activeBlock?'таймер идёт':'таймер остановлен']
 ];
 for(const [selector,value] of values){
  const node=$(selector);
  if(node.textContent!==value)node.textContent=value;
 }
}
function renderPicker(){
 const root=$('#exercise-options'),q=$('#exercise-search').value.toLocaleLowerCase('ru').trim(),equipment=$('#equipment-filter').value,openFolders=new Set([...root.querySelectorAll('details[open]')].map(e=>e.dataset.catalogGroup||'other'));root.replaceChildren();
 const block=pickerGroupId?null:pickerSection?.id;
 const entries=libraryEntries(block).filter(e=>{const groups=Hybrid.catalogGroupsForExercise(e.id);return (!q||((e.name+' '+groups.map(g=>g.title).join(' ')).toLocaleLowerCase('ru').includes(q)||(Hybrid.defaultVariants[e.id]||[]).some(v=>(' '+v.toLocaleLowerCase('ru').replace(/[(),]/g,' ')).includes(' '+q))))&&(equipment==='all'||(catalog.find(d=>d.id===e.id)?.equipment||Hybrid.equipment[e.id]||'')===equipment)}),byId=new Map(entries.map(e=>[e.id,e]));
 function rows(items,parent){for(const {id,name} of items){const row=el('div','','picker-option-row');row.dataset.exerciseId=id;const favorite=favoriteIn(catalog.find(d=>d.id===id),pickerSection?.id);row.append(btn(name+(pickerGroupId&&groupMembers(draft,(draft.groups||[]).find(g=>g.id===pickerGroupId)).some(m=>m.exercise.exerciseId===id)?'  ✓':'  +'),()=>addExercise(id,name),'exercise-option'),btn(favorite?'★':'☆',()=>toggleFavorite(id,name),'favorite-button',(favorite?'Убрать из избранного: ':'В избранное: ')+name));parent.append(row)}}
 if(q){rows(entries,root);if(!entries.length)root.append(el('p','Ничего не найдено.','muted'));return}
 const other=el('details','','other-catalog-groups');other.open=openFolders.has('other');other.append(el('summary','Другие группы каталога'));
 for(const group of Hybrid.catalogGroups){const items=group.exerciseIds.map(id=>byId.get(id)).filter(Boolean);if(!items.length)continue;const box=el('details','','catalog-folder');box.dataset.catalogGroup=group.id;box.open=true;box.append(el('summary',group.title+' · '+items.length));rows(items,box);for(const {id} of items)byId.delete(id);if(!pickerSection||group.sectionId===pickerSection.id)root.append(box);else other.append(box)}
 if(other.querySelector('.catalog-folder'))root.append(other);
 if(block){
  const recent=recentFor(block),favorites=entries.filter(e=>favoriteIn(catalog.find(d=>d.id===e.id),block));
  const seen=new Set(favorites.map(e=>e.id));
  const last=entries.filter(e=>!seen.has(e.id)&&recent.has(e.id)).sort((a,b)=>recent.get(a.id)-recent.get(b.id)).slice(0,5);
  if(favorites.length||last.length){
   const shortcuts=el('details','','section-disclosure catalog-shortcuts');
   shortcuts.open=openFolders.has('shortcuts');
   shortcuts.dataset.catalogGroup='shortcuts';
   shortcuts.append(el('summary',favorites.length&&last.length?'Избранное и недавнее':favorites.length?'Избранное':'Недавнее'));
   rows([...favorites,...last],shortcuts);
   root.append(shortcuts);
  }
 }
 const extra=[...byId.values()];if(extra.length){const box=el('details','','catalog-folder');box.append(el('summary','Свои и другие упражнения'));rows(extra,box);root.append(box)}
}
function addExercise(id,name){
 if(!ready||busy)return;
 if(!libraryEntries(pickerGroupId?null:pickerSection?.id).some(entry=>entry.id===id)){
  toast('Упражнение недоступно в этом разделе каталога.');
  return;
 }
 if(pickerGroupId){const g=(draft.groups||[]).find(g=>g.id===pickerGroupId);if(!g)return;if(groupMembers(draft,g).some(m=>m.exercise.exerciseId===id)){toast('Уже в комплексе');return}}if(count(draft)>=100){toast('Максимум 100 упражнений.');return}ensureDraftOrder();const def=definition(id,name),record=makeRecord();if(def.bodyweight)record.bodyweightMode='self';const exercise={id:uid(),exerciseId:id,name,note:'',recording:Hybrid.recording.resolve(id==='press'||id.startsWith('trap-bar-')||Hybrid.powerReps(id)?{id}:def),records:[record]};if(def.defaultVariant&&!(id==='run'&&def.defaultVariant==='Интервалы'))exercise.variant=def.defaultVariant;if(pickerGroupId){const group=(draft.groups||[]).find(g=>g.id===pickerGroupId);if(!group)return;exercise.groupId=group.id;if(group.entryMode==='rounds')record.circuitRound=circuitRounds.get(group.id)||1;group.order??=groupMembers(draft,group).map(item=>item.exercise.id);group.order.push(exercise.id)}else draft.order.push('e:'+exercise.id);draft.sections.find(s=>s.id===exerciseSection(id).id).exercises.push(exercise);compactState().selected.set(exerciseSection(id).id,exercise.id);saveDraft();renderToday();if(pickerGroupId){renderPicker();$('#close-picker').textContent='Готово'}else $('#picker').close()}
function showWorkoutTime(workout){
 switchView('stats');
 statsView.showWorkoutTime(workout.id);
}

const statsView=Hybrid.statsView.create($('#stats-view'),{
 getHistory:()=>history,getSortedHistory:sorted,getProfiles:allProfiles,getWeekly:()=>weeklyData,
 exercises:approvedExercises,el,fmt,dateLabel,plural,blockId
});

const historyView=Hybrid.historyView.create($('#history-view'),{
 getWorkouts:sorted,
 commands:{edit:editWorkout,repeat:repeatWorkout,remove:deleteWorkout,showTime:showWorkoutTime},
 el,count,dateLabel,fmt,plural,basisNames,bodyweightNames,flowItems,groupResultText,sectionDefinition,
 renderResults:(exercise,circuit)=>renderRecordTable(exercise,{fields:[],distanceUnit:'m'},exercise.records,circuit,true)
});

const weeklyView=Hybrid.weeklyView.create($('#plan-view'),$('#weekly-hint'),$('#plan-exchange'),{
 read:()=>({...weeklyData,history,draft,catalog,available:!!ready&&supportsTimers()&&!writeBlocked}),
 exercises:()=>{
  const choices=new Map(allProfiles().map(profile=>[profile.id,{...profile,name:Hybrid.exerciseDisplayName(profile.id,profile.name),sectionId:blockId(profile.sectionId,profile.id)}]));
  for(const entry of catalog){
   const profile=choices.get(entry.id);
   if(profile)choices.set(entry.id,{...profile,recording:entry.recording,bodyweight:entry.bodyweight,equipment:entry.equipment,
    sectionId:entry.id===Hybrid.muscleUpId?'skill':entry.sectionId?blockId(entry.sectionId,entry.id):profile.sectionId});
  }
  for(const workout of history){
   for(const section of workout.sections){
    for(const exercise of section.exercises){
     if(!choices.has(exercise.exerciseId))choices.set(exercise.exerciseId,{
      id:exercise.exerciseId,name:exercise.name,recording:exercise.recording,sectionId:blockId(section.id,exercise.exerciseId)
     });
    }
   }
  }
  for(const entry of approvedExercises())choices.set(entry.id,{...choices.get(entry.id),...entry,selectable:true});
  return [...choices.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
 },
 confirm:confirmWeekly,importPlan:importWeekly,deletePlan:deleteWeekly,download:downloadBackup,
 openData:()=>{
  switchView('data');
  $('#plan-exchange').open=true;
  $('#plan-exchange > summary').focus();
 },
 openPlan:()=>{switchView('plan');$('#plan-title').focus()},
 setCollapsed:setWeeklyHint,el,btn,feedback
});

function makeFreshDraft(source){
 const available=new Set(libraryEntries().map(item=>item.id));
 const archived=source.sections.flatMap(section=>section.exercises).find(item=>!available.has(item.exerciseId));
 if(archived)throw Error('Нельзя повторить тренировку с недоступным упражнением «'+archived.name+'».');
 const allowedIntervals=Hybrid.catalogExerciseIds('anaerobic',catalog);
 for(const run of source.intervalRuns||[]){
  const excluded=run.phases.find(phase=>phase.kind==='work'&&!allowedIntervals.includes(phase.exerciseId));
  if(excluded)throw Error('Нельзя повторить тренировку с архивным интервалом «'+intervalName(excluded.exerciseId)+'».');
 }
 const copy=clone(source),groupIds=new Map(),exerciseIds=new Map();
 for(const group of copy.groups||[]){const old=group.id;group.id=uid();groupIds.set(old,group.id);if(group.rounds){group.plannedRounds=group.rounds;delete group.rounds}if(group.result){group.result.id=uid();group.result.pending=true}(group.roundResults||[]).forEach(round=>{round.id=uid();round.pending=true})}
 for(const section of copy.sections)for(const exercise of section.exercises){const old=exercise.id;exercise.id=uid();exerciseIds.set(old,exercise.id);if(exercise.groupId)exercise.groupId=groupIds.get(exercise.groupId);if(!exercise.records.length&&exercise.note.trim())exercise.records.push({id:uid(),note:exercise.note,pending:true});exercise.records.forEach(record=>{record.id=uid();delete record.attempts;record.pending=true})}
 for(const group of copy.groups||[])if(group.order)group.order=group.order.map(id=>exerciseIds.get(id)).filter(Boolean);
 copy.order=flowItems(source).map(item=>item.type==='group'?'g:'+groupIds.get(item.group.id):'e:'+exerciseIds.get(item.exercise.id));
 delete copy.legacyLayout;delete copy.legacyBlockLayout;delete copy.sectionTiming;delete copy.lifecycle;delete copy.intervalVersion;delete copy.intervalRuns;delete copy.runningVersion;delete copy.runningRuns;copy.schemaVersion=2;for(const section of copy.sections)for(const e of section.exercises)delete e.rpe;copy.date=model.today();copy.note='';delete copy.id;delete copy.completedAt;delete copy.sessionRpe;delete copy.sectionRpe;
 return model.validate(copy,false,true);
}
async function repeatWorkout(workout){
 if(!ready||busy)return;
 if(editingWorkoutId){toast('Сначала сохрани или отмени редактирование истории.');return}
 if(!empty(draft)&&!confirm('Заменить текущий черновик копией тренировки за '+dateLabel(workout.date)+'? Сначала экспортируй JSON, если хочешь сохранить черновик.'))return;
 let next;try{next=makeFreshDraft(workout)}catch(error){toast(error.message);return}
 setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;loadDraftTimer();renderToday();switchView('today');storageOK();toast('Тренировка скопирована в черновик.')}catch(error){storageError(error);toast('Не удалось повторить тренировку.')}finally{setBusy(false)}
}
function renderTemplates(){
 const root=$('#template-list');if(!root)return;root.replaceChildren();$('#save-template').disabled=!ready||busy||!count(draft);
 if(!templates.length){root.append(el('p','Сохрани текущую тренировку как заготовку для повторного использования.','muted'));return}
 templates.forEach(template=>{const item=el('article','','template-card'),meta=count(template.workout)+' '+plural(count(template.workout),['упражнение','упражнения','упражнений']);item.append(el('strong',template.name),el('p',meta,'muted'));const actions=el('div','','template-actions');actions.append(btn('Начать',()=>useTemplate(template),'secondary'));actions.append(btn('Удалить',()=>deleteTemplate(template),'text-button danger','Удалить шаблон '+template.name));item.append(actions);root.append(item)})
}
async function useTemplate(template){
 if(!ready||busy)return;
 if(editingWorkoutId){toast('Сначала сохрани или отмени редактирование истории.');return}
 if(!empty(draft)&&!confirm('Заменить текущий черновик шаблоном «'+template.name+'»? Сначала экспортируй JSON, если хочешь сохранить черновик.'))return;
 let next;try{next=makeFreshDraft(template.workout)}catch(error){toast(error.message);return}
 setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;loadDraftTimer();$('#templates-dialog').close();renderToday();switchView('today');storageOK();toast('Шаблон открыт в новом черновике.')}catch(error){storageError(error);toast('Не удалось открыть шаблон.')}finally{setBusy(false)}
}
async function deleteTemplate(template){
 if(!ready||busy||!confirm('Удалить шаблон «'+template.name+'»?'))return;
 const next=templates.filter(item=>item.id!==template.id);setBusy(true);try{await enqueue(()=>db.templates(next));templates=next;renderTemplates();toast('Шаблон удалён.')}catch(error){storageError(error)}finally{setBusy(false)}
}
function openTemplateDialog(){if(!ready||busy||!count(draft))return;$('#template-name').value='';$('#template-dialog').showModal();$('#template-name').focus()}
async function saveTemplate(){
 const name=$('#template-name').value.trim();if(!name||!ready||busy)return;
 let workout;try{workout=model.validate(clone(draft),false,false)}catch(error){toast(error.message);return}
 const template={id:uid(),name,createdAt:new Date().toISOString(),workout};setBusy(true);try{await enqueue(()=>db.templates([...templates,template]));templates.push(template);$('#template-dialog').close();renderTemplates();toast('Шаблон сохранён.')}catch(error){storageError(error)}finally{setBusy(false)}
}
async function deleteWorkout(workout){
 if(!ready||busy||!confirm('Удалить тренировку за '+dateLabel(workout.date)+'? Это удалит её из истории и статистики. Вернуть можно только из ранее сохранённого JSON.'))return;
 setBusy(true);
 try{await enqueue(async()=>{await activateWeekly();return db.deleteWorkout(workout.id)});history=history.filter(w=>w.id!==workout.id);historyView.render();statsView.render();toast('Тренировка удалена.')}catch(error){storageError(error);toast('Не удалось удалить тренировку.')}finally{setBusy(false)}
}
function editWorkout(workout){
 if(!ready||busy)return;
 if(editingWorkoutId===workout.id){switchView('today');return}
 if(editingWorkoutId&&!confirm('Отменить текущее редактирование и открыть другую тренировку?'))return;
 if(!editingWorkoutId)editingOriginalDraft=draft;editingWorkoutId=workout.id;editingBase=clone(workout);draft=clone(workout);
 if(workout.intervalRuns?.length||intervalSection()?.exercises.some(e=>e.exerciseId==='interval-run'))currentBlock='anaerobic';
 saveDraft();renderToday();switchView('today');$('#save-state').textContent='Редактирование истории';
 if($('#interval-edit').hidden)toast('Редактируй и нажми «Сохранить изменения». Черновик сохранён отдельно.')
}
async function cancelWorkoutEdit(){
 if(!ready||busy||!editingWorkoutId||writeBlocked)return;
 setBusy(true);
 try{await enqueue(()=>db.editing(null));draft=editingOriginalDraft??model.empty();editingWorkoutId=undefined;editingOriginalDraft=undefined;editingBase=undefined;renderToday();storageOK();toast('Изменения в истории отменены.')}catch(error){storageError(error)}finally{setBusy(false)}
}
function switchView(name){document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!==name+'-view');document.querySelectorAll('[data-view]').forEach(b=>{const active=b.dataset.view===name;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});syncWeekly();if(name==='plan'||name==='data')weeklyView.render();if(name==='history')historyView.render();if(name==='stats')statsView.render();if(name==='data'){renderTemplates();renderLibrarySettings()};updateTrainingDock();syncVisualViewport();window.scrollTo(0,0)}

async function finish(){
 if(!ready||busy||compactEntries.get(draft)?.saving||(!count(draft)&&!(draft.groups||[]).length&&!Hybrid.timing.has(draft)))return;
 if(!editingWorkoutId&&(needsTimerRecovery()||guardTimerClock()))return;
 const invalid=[...document.querySelectorAll('#today-view input:not(#interval-edit[hidden] input)')]
  .find(input=>!input.closest('.pending-record,#compact-entry,#interval-entry,#interval-workspace,#running-workspace')&&!input.checkValidity());
 if(invalid){const details=invalid.closest('#interval-edit details');if(details)details.open=true;invalid.reportValidity();return}
 if(!editingWorkoutId&&draft.runningVersion===1&&runningUI.hasEdits(draft.runningRuns.at(-1))&&
    !confirm('Завершить тренировку без несохранённых поправок к пробежке?'))return;
 if(compactEntries.get(draft)?.edits.size&&!confirm('В панели быстрого ввода есть незаписанные значения. Завершить тренировку без них?'))return;
 const editingId=editingWorkoutId,pending=model.pendingCount(draft);
 let workout,finishCheckpoint,intervalEvents;
 try{
  let actual=model.actualize(draft);
  if(!editingId&&timerSession.controlled(actual)){
   const sample=timerSample();
   const change=timerSession.transition(actual,workoutTimer,'finishWorkout',null,sample,uid);
   actual=change.workout;
   intervalEvents=change.intervalEvents;
   if(workoutTimer)finishCheckpoint=timerSession.checkpoint(draft,workoutTimer,sample).workout;
  }else if(!timerSession.controlled(actual))Hybrid.timing.stopAll(actual);
  if(pending){
   const actualRecords=actual.sections.reduce((n,section)=>n+section.exercises.reduce((m,exercise)=>m+exercise.records.filter(model.isActual).length,0),0);
   const groupResults=(actual.groups||[]).some(group=>group.rounds||group.result&&model.isActual(group.result)||group.roundResults?.some(model.isActual));
   if(!actualRecords&&!groupResults&&!Hybrid.timing.has(actual)){
    toast('Нет выполненных записей. Подтверди выполненное или продолжи позже; заготовки сохранены.');return
   }
   if(!confirm('Сохранить выполненные записи: '+actualRecords+'? Неподтверждённых заготовок: '+pending+'. Они не войдут в историю.'))return;
  }
  workout=model.validate({
   ...actual,id:editingId||actual.lifecycle?.sessionId||uid(),
   completedAt:editingId?draft.completedAt:new Date().toISOString()
  },true);
 }catch(error){toast(error.message);return}
 if(!workout.sections.some(section=>section.exercises.some(exercise=>exercise.records.length||exercise.note.trim()))&&
    !(workout.groups||[]).some(group=>group.rounds||group.result||group.roundResults?.length)&&
    !Hybrid.timing.has(workout)&&!workout.note.trim()){
  toast('Добавь результат или заметку.');return
 }
 const owner=ready;
 let committedEvents;
 stagedTimerDraft=finishCheckpoint??null;
 setBusy(true);
 try{
  if(editingId){
   await enqueue(async()=>{await activateWeekly();return db.updateWorkout(workout)});
   if(ready!==owner)return;
   history=history.map(item=>item.id===editingId?workout:item);
   draft=editingOriginalDraft??model.empty();
   editingWorkoutId=undefined;editingOriginalDraft=undefined;editingBase=undefined;
   toast('Тренировка обновлена.');
  }else{
   const result=await enqueue(async()=>{await activateWeekly();return db.finish(workout)});
   if(ready!==owner)return;
   if(result?.alreadyFinished){
    if(!adoptLoadedState(await db.read().catch(failedStorageRead)))return;
   }else{
    history.push(workout);draft=model.empty();workoutTimer=null;
    committedEvents=intervalEvents;
   }
   toast('Тренировка сохранена.');$('#toast').firstChild.classList.add('toast-completion');
  }
  renderToday();storageOK();switchView('history');
 }catch(error){storageError(error)}
 finally{stagedTimerDraft=null;setBusy(false,committedEvents)}
}
const fullBackup=Hybrid.fullBackup;
let upgradeCandidate;
function editableSnapshot(data) {
 if(!db.version())throw Error('Соединение с хранилищем закрыто.');
 if(!Number.isSafeInteger(data.revision)||data.revision<0)throw Error('Некорректная ревизия хранилища.');
 if(!hasV3Workouts(data,w=>!timerSession.controlled(w)))return true;
 ready=null;
 writeBlocked=true;
 freezeEditing(true);
 const notice=$('#storage-error');
 notice.replaceChildren(el('p','Эта версия интерфейса не редактирует тренировки модели v3.'));
 const link=el('a','Открыть режим восстановления');link.href='./recovery.html';notice.append(link);notice.hidden=false;
 return false;
}
function adoptLoadedState(data) {
 ready=null;
 if(!editableSnapshot(data))return false;
 let session;
 if(data.editing){
  session=validateEditing(data.editing, model.validateStored);
  const base=data.history.find(workout=>workout.id===session.workoutId);
  if(JSON.stringify(base?model.validateStored(base,true):null)!==JSON.stringify(session.base)){
   applyLoadedData({...data,editing:null});
   editingOriginalDraft=clone(draft);
   editingWorkoutId=session.workoutId;editingBase=session.base;draft=session.workout;
   storageError(Object.assign(new Error('Сохранённая правка истории основана на другой версии тренировки.'),{code:'REVISION_CONFLICT'}),true);
   return false;
  }
 }
 applyLoadedData(data);
 loadDraftTimer();
 db.adoptRevision(data.revision);
 ready=Symbol();
 return true;
}
function hasV3Workouts(data, include = () => true) {
 return [...data.history,data.draft,data.editing?.base,data.editing?.workout,...(data.templates||[]).map(t=>t.workout)]
  .some(workout=>workout?.schemaVersion===3&&include(workout));
}
function reflectUpgrade() {
 const panel=$('#storage-upgrade');
 panel.hidden=supportsTimers();
 $('#apply-storage-upgrade').disabled=!ready||busy||!upgradeCandidate?.verified;
}
function upgradeAllowed() {
 if (!ready || busy || writeBlocked || db.version()!==2) return false;
 if (editingWorkoutId || Hybrid.timing.active(draft)) {
  $('#storage-upgrade-status').textContent='Заверши редактирование и поставь активный блок на паузу.';
  return false;
 }
 return true;
}
async function prepareStorageUpgrade() {
 if (!upgradeAllowed()) return;
 upgradeCandidate=undefined;
 reflectUpgrade();
 setBusy(true);
 try {
  await queue;
  if (writeBlocked) throw Error('Разреши конфликт хранения перед обновлением.');
  const snapshot=await db.snapshot().catch(failedStorageRead);
  if (snapshot.editing || snapshot.draft && Hybrid.timing.active(snapshot.draft)) throw Error('Сначала сохрани правку и останови активный блок.');
  const data=fullBackup.build(snapshot,new Date().toISOString());
  upgradeCandidate={data, fingerprint:fullBackup.fingerprint(snapshot), text:fullBackup.serialize(data), verified:false};
  downloadBackup(data,'hybrid-training-before-upgrade-',upgradeCandidate.text);
  $('#storage-upgrade-status').textContent='Выбери только что сохранённый файл для проверки.';
 } catch(error) {
  $('#storage-upgrade-status').textContent=error.message;
 } finally {
  setBusy(false);
  reflectUpgrade();
 }
}
async function verifyStorageBackup(event) {
 const file=event.target.files[0];
 event.target.value='';
 const candidate=upgradeCandidate;
 if (!candidate || !file || !upgradeAllowed()) return;
 candidate.verified=false;
 reflectUpgrade();
 try {
  if(file.size>fullBackup.maxBytes) throw Error('Полный снимок превышает 50 МБ.');
  const data=fullBackup.parse(await file.text());
  if(candidate!==upgradeCandidate) return;
  if(JSON.stringify(data)!==candidate.text) throw Error('Файл отличается от подготовленного снимка.');
  candidate.verified=true;
  $('#storage-upgrade-status').textContent='Копия проверена. Можно обновить хранилище.';
 } catch(error) {
  $('#storage-upgrade-status').textContent=error.message;
 }
 reflectUpgrade();
}
function offlineRecoveryReady(protocol) {
 const worker=navigator.serviceWorker?.controller;
 if(!worker)return Promise.resolve(false);
 return new Promise(resolve=>{
  const channel=new MessageChannel();
  const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value)};
  const timer=setTimeout(()=>finish(false),3000);
  channel.port1.onmessage=event=>finish(event.data===(protocol??true));
  try{worker.postMessage({type:'RECOVERY_READY',protocol},[channel.port2])}catch{finish(false)}
 });
}
async function requireProtocolRecovery(protocol) {
 if(protocol&&db.version()<protocol&&!await offlineRecoveryReady(protocol)){
  throw Object.assign(Error('Совместимый офлайн-режим восстановления недоступен. Обнови приложение.'), {code:'PROTOCOL_RECOVERY_UNAVAILABLE'});
 }
}
async function applyStorageUpgrade() {
 if (!upgradeAllowed() || !upgradeCandidate?.verified ||
   !confirm('Обновить хранилище? Для отката понадобится совместимая сборка восстановления.')) return;
 const candidate=upgradeCandidate;
 upgradeCandidate=undefined;
 setBusy(true);
 try {
  await queue;
  if (writeBlocked) throw Error('Разреши конфликт хранения перед обновлением.');
  if(!await offlineRecoveryReady()) throw Error('Офлайн-копия режима восстановления недоступна. Обнови страницу после установки приложения.');
  // The migration transaction compares against the exact saved snapshot, including archives.
  if(!ready)throw Error('Запись остановлена.');
  ready=null;
  await db.upgrade(candidate.fingerprint);
  const state=await db.read();
  if(!adoptLoadedState(state))return;
  historyView.render();
  renderTemplates();
  toast('Хранилище обновлено.');
 } catch(error) {
  if (error.code==='UPGRADE_BLOCKED') {
   storageError(error);
  } else if (!db.version()&&!writeBlocked) {
   try {
    await db.open({protocol:9});
    const data=await db.read();
    if(!adoptLoadedState(data))return;
   } catch(openError) { storageError(openError); }
  } else if(!ready){storageError(error)}
  $('#storage-upgrade-status').textContent=error.message;
 } finally {
  setBusy(false);
  reflectUpgrade();
 }
}
$('#prepare-storage-upgrade').onclick=prepareStorageUpgrade;
$('#verify-storage-backup').onchange=verifyStorageBackup;
$('#apply-storage-upgrade').onclick=applyStorageUpgrade;

async function exportFull() {
 try {
  await refreshTimerCheckpoint(true);
  if(!ready)return;
  const snapshot=await db.snapshot().catch(failedStorageRead);
  const data=fullBackup.build(snapshot,new Date().toISOString());
  downloadBackup(data,'hybrid-training-',fullBackup.serialize(data));
  $('#backup-info').textContent='Полный снимок подготовлен. Он включает заметки и конфликтные копии.';
  enqueue(async()=>{try{await db.backup(data.exportedAt)}catch(error){if(error.code!=='REVISION_CONFLICT')throw error}}).catch(storageError);
 } catch(error) {
  $('#backup-info').textContent=error.message;
 }
}
async function restoreFull(data) {
 if(!ready||busy||writeBlocked) return;
 setBusy(true);
 try {
  const protocol=fullBackup.requiredProtocol(data);
  await requireProtocolRecovery(protocol);
  const saved=await enqueue(async()=>{
   ready=null;
   try { await db.restore(data); }
   catch(error) {
    if(error.code==='RESTORE_OCCUPIED')adoptLoadedState(await db.read());
    else storageError(error,true);
    throw error;
   }
   const state=await db.read();
   return adoptLoadedState(state)?state:null;
  });
  if(!saved)return;
  $('#import-preview').hidden=true;
  historyView.render();
  renderTemplates();
  await renderConflictCopies();
  storageOK();
  toast('Полный снимок восстановлен. Тренировок: '+saved.history.length+'.');
 } catch(error) {
  toast(error.message);
 } finally {
  setBusy(false);
 }
}
async function exportData(){
 if(!ready||busy)return;
 await queue;
 if(writeBlocked){downloadBackup(conflictCopy,'hybrid-training-conflict-');conflictDownloaded=true;return}
 if(supportsTimers())return exportFull();
 let stored;
 try{stored=await db.read()}catch(error){storageError(error);return}
 const exportedAt=new Date().toISOString();
 const data=Hybrid.backup.buildExport({history:stored.history,draft:stored.draft||model.empty(),editing:stored.editing||null,catalog:stored.catalog||[],templates:stored.templates||[],lastBackup:stored.backup||null,legacySnapshot:stored.legacySnapshot},exportedAt);
 downloadBackup(data);
 $('#backup-info').textContent='Файл подготовлен. Сохрани его в «Файлы» или iCloud Drive.';
 enqueue(async()=>{
  try{await db.backup(data.exportedAt)}
  catch(error){if(error.code!=='REVISION_CONFLICT')throw error}
 }).catch(storageError);
}
$('#analytics-export').onclick=async()=>{
 const button=$('#analytics-export'),status=$('#analytics-export-status');
 if(!ready||busy||button.disabled)return;
 button.disabled=true;
 feedback(status,'Подготавливаем файл…');
 try{
  await queue;
  const snapshot=await db.read();
  const data=Hybrid.analyticsExport.build(snapshot,model.today(),new Date().toISOString());
  downloadBackup(data,'hybrid-training-analytics-');
  feedback(status,'Файл для Training | CHAT подготовлен.','success');
 }catch(error){feedback(status,'Не удалось подготовить аналитику. '+error.message,'error')}
 finally{button.disabled=false}
};
async function previewImport(ev){const file=ev.target.files[0];ev.target.value='';pendingImport=null;const box=$('#import-preview');box.replaceChildren();box.hidden=true;if(!file||!ready||busy)return;let backup;try{if(file.size>fullBackup.maxBytes)throw Error('Файл превышает 50 МБ.');
const raw=JSON.parse(await file.text());
if(raw?.schemaVersion===9){
 if(!supportsTimers())throw Error('Для восстановления JSON v9 сначала обнови хранилище.');
 if(raw.kind==='conflict'){
  const copy=fullBackup.validateConflict(raw);
  box.append(el('p','Конфликтная копия. Выбери данные для восстановления.'));
  appendRestoreActions(box,copy.settings);
  if(!box.querySelector('button'))box.append(el('p','В копии нет данных, доступных для восстановления через интерфейс.'));
  box.hidden=false;return;
 }
 const data=fullBackup.validate(raw);
 box.append(el('p','Полный снимок: '+data.history.length+' тренировок, '+data.conflicts.length+' конфликтных копий. Восстановление возможно только в пустой базе.'));
 const button=btn('Восстановить полный снимок',()=>restoreFull(data),'primary');
 button.id='confirm-import';box.append(button);box.hidden=false;return;
}
if(file.size>10*1024*1024)throw Error('Максимальный размер старого файла — 10 МБ.');
const incoming=validateBackup(raw);
fullBackup.validateLegacyMetadata(incoming.legacySnapshot,incoming.lastBackup);
backup=incoming;await queue;const current=await db.read().catch(failedStorageRead),plan=planImport(backup,{history:current.history,draft:editingWorkoutId?editingOriginalDraft:draft,templates:current.templates,editing:current.editing,legacySnapshot:current.legacySnapshot,backup:current.backup});pendingImport=backup;box.append(el('p','Новых тренировок: '+plan.added.length+'. Исправлений: '+plan.replaced.length+'. Уже есть: '+plan.skipped+'. Шаблонов: '+backup.templates.length+'. '+(plan.draft?'Черновик восстановится.':backup.draft&&!empty(backup.draft)?'Черновик из файла не будет импортирован; текущий черновик сохранится.':'Текущий черновик сохранится.')+(backup.editing?' Несохранённая правка истории восстановится отдельно.':'')));if(plan.replaced.length){box.append(el('p','Будут заменены только указанные тренировки: '+plan.replaced.map(r=>dateLabel(r.after.date)).join(', ')+'. Остальная история сохранится.'))}const b=btn('Импортировать',applyImport,'primary');b.id='confirm-import';box.append(b)}catch(e){box.append(el('p',e instanceof SyntaxError?'Не удалось прочитать JSON.':e.message))}if(backup)appendRestoreActions(box,backup);box.hidden=false}
async function applyImport(){if(!pendingImport||busy||!ready)return;setBusy(true);try{const plan=await enqueue(async()=>{await activateWeekly();const current=await db.read(),plan=planImport(pendingImport,{history:current.history,draft:editingWorkoutId?editingOriginalDraft:draft,templates:current.templates,editing:current.editing,legacySnapshot:current.legacySnapshot,backup:current.backup});await db.import(plan.added,plan.draft,plan.catalog,plan.templates,{editing:plan.editing,legacySnapshot:plan.legacySnapshot,backup:plan.backup,corrections:plan.replaced});const corrected=new Map(plan.replaced.map(r=>[r.after.id,r.after]));history=[...current.history.map(w=>corrected.get(w.id)||model.validateStored(w,true)),...plan.added];catalog=plan.catalog;templates=plan.templates;return plan});if(plan.draft){if(editingWorkoutId)editingOriginalDraft=clone(plan.draft);else draft=plan.draft;}if(plan.legacySnapshot!=null)legacySnapshot=plan.legacySnapshot;if(plan.editing){if(!editingWorkoutId)editingOriginalDraft=draft;editingWorkoutId=plan.editing.workoutId;editingBase=clone(plan.editing.base);draft=clone(plan.editing.workout)}if(plan.draft)loadDraftTimer();pendingImport=null;$('#import-preview').hidden=true;renderToday();historyView.render();renderTemplates();storageOK();toast('Добавлено тренировок: '+plan.added.length+'.'+(plan.replaced.length?' Исправлено: '+plan.replaced.length+'.':''))}catch(e){toast(e.message)}finally{setBusy(false)}}
function setupWorker(){if(!('serviceWorker'in navigator)){$('#connection').textContent='Офлайн недоступен';return}const state=()=>$('#connection').textContent=!navigator.onLine?(navigator.serviceWorker.controller?'Без сети · офлайн':'Без сети'):(navigator.serviceWorker.controller?'Офлайн готов':'Готовим офлайн…');navigator.serviceWorker.addEventListener('controllerchange',state);window.addEventListener('online',state);window.addEventListener('offline',state);navigator.serviceWorker.register('./service-worker.js').then(reg=>{const show=()=>{if(reg.waiting&&navigator.serviceWorker.controller){waitingWorker=reg.waiting;$('#update-banner').hidden=false}};show();reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',show));state()}).catch(e=>{console.error(e);$('#connection').textContent='Офлайн недоступен'});$('#update-app').onclick=async()=>{if(!waitingWorker||busy||!ready)return;if(editingWorkoutId){toast('Сначала сохрани изменения истории или отмени редактирование.');return}if(draft.lifecycle?.state==='running'||activeTimerBlock()||needsTimerRecovery()){toast('Заверши текущую тренировку или подтверди время перед обновлением.');return}setBusy(true);try{await enqueue(()=>db.draft(clone(draft)));navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});waitingWorker.postMessage({type:'SKIP_WAITING'})}catch(e){storageError(e);setBusy(false)}}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{if(b.dataset.view==='today'&&currentBlock){currentBlock=null;renderToday()}switchView(b.dataset.view)});$('#training-dock').onclick=()=>{currentBlock=$('#training-dock').dataset.section||null;switchView('today');renderToday();(currentBlock?$('#back-blocks'):$('#quick-blocks button'))?.focus({preventScroll:true})};$('#close-picker').onclick=()=>$('#picker').close();$('#exercise-search').oninput=renderPicker;
Hybrid.equipmentLabels.forEach(([key,label])=>$('#equipment-filter').add(new Option(label,key)));$('#equipment-filter').onchange=renderPicker;
$('#picker-section').add(new Option('Выбери направление',''));$('#group-section').add(new Option('Без направления',''));sections.forEach(section=>$('#group-section').add(new Option(section.title,section.id)));
sections.forEach(section=>$('#picker-section').add(new Option(section.title,section.id)));$('#picker-section').onchange=()=>{pickerSection=sections.find(section=>section.id===$('#picker-section').value)||null;$('#exercise-search').value='';renderPicker()};
$('#add-group').onclick=()=>{if(ready&&!busy)openGroup(null,sections.find(s=>s.id===currentBlock))};
$('#add-exercise').onclick=()=>{if(ready&&!busy)openPicker(sections.find(s=>s.id===currentBlock)||null)};
$('#start-template').onclick=()=>{renderTemplates();$('#templates-dialog').showModal()};$('#close-templates').onclick=()=>$('#templates-dialog').close();$('#repeat-last').onclick=()=>{if(history.length)repeatWorkout(sorted()[0])};
$('#close-group').onclick=()=>$('#group-dialog').close();
$('#group-form').onsubmit=event=>{
 event.preventDefault();if(!ready||busy)return;ensureDraftOrder();
 const selected=new Set([...document.querySelectorAll('#group-member-options input:checked')].map(input=>input.value)),id=editingGroupId||uid(),previous=(draft.groups||[]).find(item=>item.id===id);
 groupSectionId=$('#group-section').value||null;
 const group={id,name:$('#group-name').value.trim()||'Комплекс',note:previous?.note||'',...(groupSectionId?{sectionId:groupSectionId}:{})};
 if(previous?.entryMode)group.entryMode=previous.entryMode;else if(!previous&&!selected.size)group.entryMode='rounds';
 if(previous?.plannedRounds)group.plannedRounds=previous.plannedRounds;if(previous?.result)group.result=clone(previous.result);if(previous?.roundResults?.length)group.roundResults=clone(previous.roundResults);
 if($('#group-rounds').value!==''){group.rounds=Number($('#group-rounds').value);delete group.plannedRounds}
 if($('#group-rest').value!=='')group.restSec=Number($('#group-rest').value);
 const prior=previous?groupMembers(draft,previous).map(item=>item.exercise.id):[],order=prior.filter(item=>selected.has(item)),released=prior.filter(item=>!selected.has(item));
 for(const item of flowItems(draft).flatMap(entry=>entry.type==='group'?groupMembers(draft,entry.group):[entry]))if(selected.has(item.exercise.id)&&!order.includes(item.exercise.id))order.push(item.exercise.id);
 group.order=order;
 const selectedPositions=[...selected].map(item=>draft.order.indexOf('e:'+item)).filter(item=>item>=0),insertAt=selectedPositions.length?Math.min(...selectedPositions):draft.order.length;
 draft.groups??=[];const position=draft.groups.findIndex(item=>item.id===id);if(position<0){draft.groups.push(group);draft.order.splice(insertAt,0,'g:'+id)}else draft.groups[position]=group;
 draftExercises().forEach(({exercise})=>{if(selected.has(exercise.id))exercise.groupId=id;else if(exercise.groupId===id)delete exercise.groupId});
 const groupPosition=draft.order.indexOf('g:'+id);draft.order.splice(groupPosition+1,0,...released.map(item=>'e:'+item));
 syncDraftOrder();$('#group-dialog').close();if(!previous&&group.entryMode==='rounds')openPicker(sections.find(s=>s.id===groupSection(group)),group.id);
};
$('#workout-date').oninput=()=>{if(!ready||busy)return;draft.date=$('#workout-date').value;saveDraft();renderBlockReminder();weeklyView.renderHint(currentBlock)};$('#workout-note').oninput=()=>{if(!ready||busy)return;draft.note=$('#workout-note').value;saveDraft();updateTotal()};$('#finish').onclick=finish;$('#clear-draft').onclick=()=>{if(!ready||busy||!confirm('Очистить черновик?'))return;draft=model.empty();saveDraft();renderToday()};$('#save-template').onclick=openTemplateDialog;$('#close-template').onclick=()=>$('#template-dialog').close();$('#template-form').onsubmit=event=>{event.preventDefault();saveTemplate()};$('#export').onclick=exportData;$('#import-file').onchange=previewImport;
$('#back-blocks').onclick=()=>{currentBlock=null;renderToday();window.scrollTo(0,0)};
$('#timer-toggle').onclick=()=>changeBlockTimer();
$('#finish-block').onclick=()=>changeBlockTimer('finishBlock');
$('#manual-time').onchange=setManualTimer;
$('#timer-recovery').onsubmit=event=>{event.preventDefault();resolveTimerGap(false)};
$('#discard-gap').onclick=()=>resolveTimerGap(true);
setInterval(()=>{if(!backgroundClock){refreshTimerCheckpoint();updateTimerDisplay()}},1000);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
  if(!suspendBlockClock())refreshTimerCheckpoint(true);
 }else{
  syncWeekly();
  if(!resumeBlockClock())refreshTimerCheckpoint();
 }
 updateTimerDisplay();
});
window.addEventListener('pagehide',event=>{
 if(!suspendBlockClock())refreshTimerCheckpoint(true);
 if(event.persisted&&(workoutTimer?.running||stagedTimerDraft?.runningRuns?.at(-1)?.status==='running')){
  runningPageSuspended=true;
 }
});
window.addEventListener('pageshow',()=>{
 if(runningPageSuspended){
  if(!busy){
   runningPageSuspended=false;
   if(ready&&workoutTimer?.running){
    commitTimer({workout:timerSession.recoveredDraft(activeDraft()),runtime:null}).catch(storageError);
   }
  }
 }else if(!resumeBlockClock())refreshTimerCheckpoint();
 updateTimerDisplay();
});

new ResizeObserver(syncVisualViewport).observe($('#compact-entry'));
window.addEventListener('resize',syncVisualViewport);
window.visualViewport?.addEventListener('resize',syncVisualViewport);
window.visualViewport?.addEventListener('scroll',syncVisualViewport);
document.addEventListener('focusin',syncVisualViewport);
document.addEventListener('focusout',()=>requestAnimationFrame(syncVisualViewport));

setBusy(true);renderToday();db.open({protocol:9}).then(async()=>{let data=await db.read();const older=[...data.history,data.draft].filter(w=>w&&![2,3].includes(w.schemaVersion));
if(older.length){
 if(!editableSnapshot(data))return;
 if(db.version()!==2||older.some(w=>w.schemaVersion!==undefined&&w.schemaVersion!==1))throw Error('Версия записи не поддерживается.');
 const snapshot={migratedAt:new Date().toISOString(),history:data.history,draft:data.draft},migrated=data.history.map(w=>[2,3].includes(w.schemaVersion)?w:model.legacy(w,true)),next=data.draft?([2,3].includes(data.draft.schemaVersion)?data.draft:model.legacy(data.draft)):null;applyLoadedData({...data,history:migrated,draft:next});await db.migrate(migrated,next,snapshot,data.revision);data=await db.read();toast('Старая история перенесена.')}if(!adoptLoadedState(data))return;await renderConflictCopies();if(!ready)return;if(!editingWorkoutId){
 const run=draft.runningVersion===1&&draft.runningRuns.at(-1),interval=draft.intervalRuns?.at(-1);
 if(draft.lifecycle?.activeBlock==='endurance'&&run)currentBlock='endurance';
 else if(interval&&interval.status!=='finished')currentBlock='anaerobic';
 else if(run)currentBlock='endurance';
}renderToday();renderTemplates();storageOK();setBusy(false);reflectUpgrade();syncWeekly();if(data.backup)$('#backup-info').textContent='Последний экспорт: '+new Date(data.backup).toLocaleString('ru-RU')}).catch(e=>{setBusy(false);storageError(e)});setupWorker();
$('#clear-draft').onclick=async()=>{if(editingWorkoutId){cancelWorkoutEdit();return}if(!ready||busy||writeBlocked||!confirm('Очистить черновик?'))return;const next=model.empty();setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;loadDraftTimer();renderToday();storageOK()}catch(error){storageError(error)}finally{setBusy(false)}};
window.addEventListener('hybrid-db-closed',()=>storageError(new Error('Хранилище обновлено в другой вкладке. Скачай локальную копию перед закрытием страницы.')));
})();
