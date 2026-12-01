'use strict';
(() => {
const $=s=>document.querySelector(s), {sections,db,model}=Hybrid, {fields,keys,uid}=model;
const clone=x=>JSON.parse(JSON.stringify(x)), names=Object.fromEntries(fields.map(f=>[f[0],f]));
const metricNames={
 successfulWeightKgMax:'Успешный вес',distanceMMax:'Максимальная дистанция',
 successfulAttempts:'Удачные подходы',failedAttempts:'Неудачные подходы',totalAttempts:'Все попытки',
 attemptOutcomes:'Удачные и неудачные',successRate:'Успешность',setsCount:'Подходы',
 weightKgMax:'Максимальный вес',addedWeightKgMax:'Максимальный дополнительный вес',
 repsSum:'Повторения',repsMax:'Максимум повторений в подходе',repsMin:'Минимум повторений в подходе',
 carryVolume:'Объём переносов',durationSecSum:'Продолжительность',distanceMSum:'Дистанция',
 roundsSum:'Круги',volume:'Силовой объём',pace:'Темп',speed:'Средняя скорость'
};
const rotationSwingId='kb-rotational-swing';
let statsPeriod='month',statsBlock='',statsExerciseId='',history=[],draft=model.empty(),catalog=[],templates=[],legacySnapshot,ready=false,busy=false,pickerSection,pickerGroupId,editingGroupId,groupSectionId,editingWorkoutId,editingOriginalDraft,editingBase,pendingImport,waitingWorker,queue=Promise.resolve(),toastTimer,undoAction;
let writeBlocked=false, conflictCopy=null, conflictId=null, conflictSaved=false, conflictDownloaded=false, conflictPersistence=Promise.resolve();
let pendingDraftSaves=0;
const collapsedExercises=new Set();let currentBlock=null;const circuitRounds=new Map();
const compactEntries=new WeakMap();
const blockId=(id,exerciseId)=>id==='strength'?Hybrid.blockForExercise(exerciseId):id;
const sectionDefinition=id=>[...sections,...Hybrid.legacySections].find(section=>section.id===id);
const el=(tag,value='',className='')=>{const e=document.createElement(tag);e.textContent=value;e.className=className;return e};
const btn=(value,action,className='text-button',aria='')=>{const e=el('button',value,className);e.type='button';if(aria)e.setAttribute('aria-label',aria);e.onclick=action;return e};
const count=w=>w.sections.reduce((n,s)=>n+s.exercises.length,0),empty=w=>!count(w)&&!w.note&&!w.sessionRpe&&!Object.keys(w.sectionRpe||{}).length&&!(w.groups?.length)&&!Hybrid.timing.has(w);
const sorted=()=>[...history].sort((a,b)=>b.date.localeCompare(a.date)||b.completedAt.localeCompare(a.completedAt));
const dateLabel=s=>new Date(s+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
const fmt=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(n);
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
 const refill=()=>{const previous=select.value;select.replaceChildren(new Option('Выбери упражнение',''));allProfiles().filter(p=>p.name.toLocaleLowerCase('ru').includes(search.value.toLocaleLowerCase('ru'))).sort((a,b)=>a.name.localeCompare(b.name,'ru')).forEach(p=>select.add(new Option(p.name+(p.status==='hidden'?' · скрыто':''),p.id)));select.value=[...select.options].some(o=>o.value===previous)?previous:'';renderEditor()};
 function renderEditor(){editor.replaceChildren();if(!select.value)return;const p=allProfiles().find(p=>p.id===select.value),def=definition(p.id,p.name),form=document.createElement('form');form.id='profile-form';
 const status=selectControl('Видимость',[['main','Основное'],['additional','Дополнительное'],['hidden','Скрытое']],p.status);status.input.id='profile-status';if(!def.id.startsWith('custom:')&&!Hybrid.activeExerciseIds.includes(def.id)){status.input.value='hidden';status.input.disabled=true;}form.append(status.wrap);
 const block=selectControl('Блок',[['','Не указывать'],...sections.map(s=>[s.id,s.title])],blockId(p.sectionId)||'');block.input.disabled=!p.id.startsWith('custom:');form.append(block.wrap);
 const entry=recordingEditor(def);form.append(entry.root);
 const variants=[...new Set([...variantsFor(def.id,def),def.defaultVariant].filter(Boolean))],variant=selectControl('Вариант',[['','Без уточнения'],...variants.map(v=>[v,v])],def.defaultVariant||'');variant.input.id='profile-variant';form.append(variant.wrap);
 const patterns=choices('Двигательные паттерны',Object.entries(Hybrid.traitLabels.patterns),p.patterns),primary=choices('Основные физические качества',Object.entries(Hybrid.traitLabels.qualities),p.primaryQualities);const advanced=el('details','','advanced-settings');advanced.append(el('summary','Классификация для статистики'),patterns,primary);form.append(advanced);
 form.append(el('p','Пустые характеристики остаются неизвестными. Изменение профиля меняет классификацию истории, но сохраняет сами результаты.','muted'));const save=el('button','Сохранить упражнение','secondary');save.type='submit';form.append(save);
 form.onsubmit=async event=>{event.preventDefault();if(!ready||busy)return;try{const next=validateDefinition({...def,recording:entry.value(),defaultVariant:variant.input.value,status:status.input.value,sectionId:block.input.value||null,profile:{...(def.profile||{}),patterns:selected(patterns),primaryQualities:selected(primary)}}),nextCatalog=catalog.map(d=>d.id===next.id?next:d);save.disabled=true;await enqueue(()=>db.catalog(nextCatalog));catalog=nextCatalog;renderToday();toast('Профиль сохранён. История не удалена.');refill()}catch(error){toast(error.message);save.disabled=false}};editor.append(form);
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
 const button=btn(record.pending?label:'Выполнено ✓',()=>{if(record.pending){const invalid=[...button.parentElement.querySelectorAll('input')].find(input=>!input.checkValidity());if(invalid){invalid.reportValidity();return}delete record.pending;record.marked=true;saveDraft();renderToday()}},'secondary small confirm-record');button.disabled=!record.pending;return button;
}
function deleteRecord(exercise,index){const removed=clone(exercise.records[index]),workout=draft;exercise.records.splice(index,1);saveDraft();renderToday();toast('Запись удалена. Вернуть можно в течение 10 секунд.',()=>{if(draft!==workout||!draft.sections.some(s=>s.exercises.includes(exercise))){toast('Отмена недоступна: тренировка или упражнение изменены.');return}if(exercise.records.length>=500){toast('Нельзя вернуть: достигнут предел записей.');return}exercise.records.splice(Math.min(index,exercise.records.length),0,removed);saveDraft();renderToday();toast('Запись восстановлена.')},10000)}

function toast(s,action=null,timeout=5000){clearTimeout(toastTimer);undoAction=action;$('#toast').replaceChildren(el('span',s));if(action)$('#toast').append(btn('Вернуть',()=>{const restore=undoAction;undoAction=null;clearTimeout(toastTimer);if(restore)restore()},'text-button undo-button'));$('#toast').hidden=false;toastTimer=setTimeout(()=>{undoAction=null;$('#toast').replaceChildren(el('span',action?'Отмена удаления больше недоступна.':s));toastTimer=setTimeout(()=>$('#toast').hidden=true,2000)},timeout)}
function localBackup(){
 const data={app:'hybrid-training',schemaVersion:8,exportedAt:new Date().toISOString(),history:clone(history),draft:clone(editingWorkoutId?editingOriginalDraft:draft),editing:editingState(),catalog:clone(catalog),templates:clone(templates),lastBackup:null};
 if(legacySnapshot)data.legacySnapshot=clone(legacySnapshot);return data;
}
function downloadBackup(data,label='hybrid-training-'){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=label+model.today()+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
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
 const restore=btn('Загрузить актуальные данные',async()=>{restore.disabled=true;try{await conflictPersistence;await queue;if(!conflictSaved&&!conflictDownloaded){status.textContent='Сначала скачай копию: сохранить её в браузере не удалось.';return}if(!confirm('Загрузить актуальные данные? Убедись, что скачанный файл сохранён, если копию не удалось сохранить в браузере.'))return;let data=await db.read();if(data.editing){const session=validateEditing(data.editing),rawBase=data.history.find(w=>w.id===session.workoutId),base=rawBase?model.validate(rawBase,true):null;if(JSON.stringify(base)!==JSON.stringify(session.base)){const preserved={app:'hybrid-training',schemaVersion:8,exportedAt:new Date().toISOString(),history:clone(data.history),draft:clone(data.draft||model.empty()),editing:clone(data.editing),catalog:clone(data.catalog||[]),templates:clone(data.templates||[]),lastBackup:data.backup||null};if(data.legacySnapshot)preserved.legacySnapshot=clone(data.legacySnapshot);await db.saveConflict(uid(),preserved);db.adoptRevision(data.revision);await db.editing(null);data=await db.read()}}applyLoadedData(data);db.adoptRevision(data.revision);writeBlocked=false;conflictCopy=null;conflictId=null;freezeEditing(false);ready=true;storageOK();refreshAfterRecovery();await renderConflictCopies();}catch(error){status.textContent='Не удалось загрузить данные: '+error.message}finally{restore.disabled=false}},'secondary');root.append(restore);
 root.hidden=false;
}
async function persistConflict(){if(!conflictCopy||conflictSaved)return;try{await db.saveConflict(conflictId,conflictCopy);conflictSaved=true;const status=$('#conflict-status');if(status)status.textContent='Отдельная копия сохранена в браузере.'}catch(error){console.error(error)}}
function storageError(e){console.error(e);if(!writeBlocked){writeBlocked=true;conflictSaved=false;conflictDownloaded=false;conflictId=null;conflictCopy=null;freezeEditing(true);if(ready){conflictId=uid();conflictCopy=localBackup();showStorageFailure(e);conflictPersistence=persistConflict()}else{const root=$('#storage-error');root.textContent='Не удалось открыть данные. Не очищай данные браузера; восстанови дневник из резервной копии или повтори попытку. '+(e.message||'');root.hidden=false}}$('#save-state').textContent='Не сохранено'}
function storageOK(){if(writeBlocked)return;$('#storage-error').hidden=true;$('#save-state').textContent=pendingDraftSaves?'Сохраняю…':'Черновик сохранён'}
function enqueue(fn){const task=queue.then(async()=>{if(writeBlocked)throw Object.assign(new Error('Запись остановлена до разрешения конфликта.'),{code:'WRITE_BLOCKED'});try{return await fn()}catch(error){storageError(error);throw error}});queue=task.catch(()=>{});return task}
async function renderConflictCopies(){const root=$('#conflict-copies');if(!root)return;root.replaceChildren();try{const copies=await db.readConflicts();if(!copies.length)return;root.append(el('h3','Сохранённые конфликтные копии'));for(const copy of copies){const row=el('div');row.append(el('span',copy.value.exportedAt||'Копия'));row.append(btn('Скачать',()=>downloadBackup(copy.value,'hybrid-training-conflict-'),'secondary'));try{appendRestoreActions(row,validateBackup(copy.value))}catch(error){row.append(el('p','Эту копию можно скачать, но автоматически восстановить её не удалось.'))}row.append(btn('Удалить копию',async()=>{if(confirm('Удалить эту копию? Сначала убедись, что сохранил её в файл.')){await db.deleteConflict(copy.id);await renderConflictCopies()}},'text-button'));root.append(row)}}catch(error){console.error(error);root.append(el('p','Не удалось прочитать сохранённые конфликтные копии.'))}}
function appendRestoreActions(root,backup){if(backup.draft&&!empty(backup.draft))root.append(btn('Восстановить черновик из копии',()=>restoreBackupDraft(backup.draft),'secondary'));if(backup.editing)root.append(btn('Восстановить правку истории как черновик',()=>restoreBackupDraft(backup.editing.workout),'secondary'))}
async function restoreBackupDraft(source){if(!ready||busy||writeBlocked)return;if(editingWorkoutId){toast('Сначала сохрани или отмени текущее редактирование истории.');return}if(!confirm('Восстановить выбранную запись как текущий черновик? Текущий черновик будет сохранён отдельной копией в браузере. История не изменится.'))return;let next;try{next=model.validate(clone(source),false,true)}catch(error){toast('Невозможно восстановить черновик: '+error.message);return}setBusy(true);try{await enqueue(async()=>{await db.saveConflict(uid(),localBackup());await db.draft(next)});draft=next;renderToday();switchView('today');storageOK();toast('Черновик восстановлен. Предыдущий сохранён отдельной копией.');await renderConflictCopies()}catch(error){storageError(error)}finally{setBusy(false)}}
function applyLoadedData(data){const nextHistory=data.history.map(w=>model.validate(w,true)),nextDraft=data.draft?model.validate(data.draft,false,true):model.empty(),nextCatalog=Array.isArray(data.catalog)?data.catalog.map(validateDefinition):[],nextTemplates=Array.isArray(data.templates)?data.templates.map(model.template):[];let session;if(data.editing){session=validateEditing(data.editing);const base=nextHistory.find(w=>w.id===session.workoutId);if(JSON.stringify(base)!==JSON.stringify(session.base))throw Error('Конфликт сохранённой правки истории.')}history=nextHistory;draft=session?session.workout:nextDraft;catalog=nextCatalog;templates=nextTemplates;legacySnapshot=data.legacySnapshot;editingWorkoutId=session?.workoutId;editingOriginalDraft=session?clone(nextDraft):undefined;editingBase=session?.base}
function editingState(){return editingWorkoutId?{workoutId:editingWorkoutId,base:clone(editingBase),workout:clone(draft)}:null}
function saveDraft(){
 if(!ready)return;
 if(editingWorkoutId){$('#save-state').textContent='Редактирование истории';const snapshot=editingState();enqueue(()=>db.editing(snapshot)).catch(storageError);return}
 const snapshot=clone(draft);
 pendingDraftSaves++;
 $('#save-state').textContent='Сохраняю…';
 enqueue(()=>db.draft(snapshot)).then(
  ()=>{pendingDraftSaves--;storageOK()},
  error=>{pendingDraftSaves--;storageError(error)}
 );
}
function saveCatalog(){const snapshot=clone(catalog);enqueue(()=>db.catalog(snapshot)).catch(storageError)}
function saveTemplates(){const snapshot=clone(templates);enqueue(()=>db.templates(snapshot)).catch(storageError)}
function plural(n,words){return words[n%10===1&&n%100!==11?0:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?1:2]}
function updateTotal(){const n=count(draft),editing=!!editingWorkoutId;$('#exercise-total').textContent=n+' '+plural(n,['упражнение','упражнения','упражнений']);$('#finish').disabled=!ready||busy||(!n&&!(draft.groups||[]).length&&!Hybrid.timing.has(draft));$('#finish').textContent=editing?'Сохранить изменения':'Завершить';$('#clear-draft').textContent=editing?'Отменить редактирование':'Очистить черновик';$('#clear-draft').disabled=!ready||busy||(editing?false:empty(draft))}
function setBusy(v){busy=v;if(v)$('#training-dock').disabled=true;if(v)document.querySelectorAll('#today-view input,#today-view textarea,#today-view select,#today-view button,#data-view button,#import-file,#confirm-import').forEach(e=>e.disabled=true);else{document.querySelectorAll('#today-view button,#data-view button,#confirm-import').forEach(e=>e.disabled=false);renderToday();renderTemplates();$('#workout-date').disabled=!ready;$('#workout-note').disabled=!ready;$('#import-file').disabled=!ready}updateTotal()}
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
  line.append(el('strong',exercise.name+(exercise.variant?' · '+exercise.variant:'')));
  if(details.length)line.append(document.createTextNode(' · '+details.join(' · ')));
  card.append(line);
 }

 const frequency=Hybrid.simpleStats.frequency(previous,draft.date);
 const selected=new Map();
 for(const section of draft.sections)for(const exercise of section.exercises){
  if(blockId(section.id,exercise.exerciseId)===block)selected.set(exercise.exerciseId,exercise.name);
 }
 for(const [id,name] of selected){
  const last=frequency.get(id);
  if(last?.lastDate===workout.date&&exercises.some(exercise=>exercise.exerciseId===id))continue;
  card.append(el('p',name+' · '+(last?'последний раз '+dateLabel(last.lastDate):'ещё нет записей'),'muted exercise-last-done'));
 }

 const main=new Set(Hybrid.personalLibrary[block]?.main||[]);
 if(main.size>1){
  const entries=libraryEntries().filter(item=>main.has(item.id))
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
 renderQuickChoices();renderFlow();renderBlockTimer();renderBlockReminder();
 $('#block-home').hidden=!!currentBlock;$('#block-workspace').hidden=!currentBlock;$('.session-start').hidden=!!currentBlock;$('.session-heading').hidden=!!currentBlock;
 renderCompactEntry();
 $('#repeat-last').disabled=!ready||busy||!history.length;$('#save-template').disabled=!ready||busy||!count(draft);
 updateTotal()
}

const draftExercises=()=>draft.sections.flatMap((section,index)=>section.exercises.map(exercise=>({exercise,section:sectionDefinition(section.id)})));
function groupMembers(workout,group){const members=workout.sections.flatMap((section,index)=>section.exercises.map((exercise,position)=>({exercise,section,index,position}))).filter(item=>item.exercise.groupId===group.id),order=group.order||[];return members.sort((a,b)=>{const ai=order.indexOf(a.exercise.id),bi=order.indexOf(b.exercise.id);return(ai<0?Infinity:ai)-(bi<0?Infinity:bi)})}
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
function renderFlow(){
 const root=$('#group-list');root.replaceChildren();const flow=visibleFlow();
 if(!flow.length){root.append(el('p','Добавь упражнение или комплекс.','flow-empty'));return}
 for(const item of flow){
  if(item.type==='exercise'){root.append(renderExercise(item.exercise,item.section,item.position));continue}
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
 if(group.plannedRounds)card.append(el('p','План: '+group.plannedRounds+' кругов.','pending-label'),btn('Выполнены все '+group.plannedRounds+' кругов',()=>{group.rounds=group.plannedRounds;delete group.plannedRounds;saveDraft();renderToday()},'secondary small'));
 card.append(renderGroupResults(group));
 members.forEach(({exercise,index,position})=>card.append(renderExercise(exercise,draft.sections[index],position,group)));
 card.append(btn('+ Упражнение в комплекс',()=>openPicker(sections.find(s=>s.id===currentBlock)||null,group.id),'secondary group-add'));return card;
}
function renderCircuit(card,group,members){
 const rounds=[...new Set([1,...members.flatMap(({exercise:e})=>e.records.map(r=>r.circuitRound||1))])].sort((a,b)=>a-b);
 let current=circuitRounds.get(group.id)||rounds.at(-1);if(!rounds.includes(current))current=rounds.at(-1);circuitRounds.set(group.id,current);
 const toolbar=el('div','','circuit-toolbar'),select=document.createElement('select');select.setAttribute('aria-label','Круг комплекса');for(const n of rounds)select.add(new Option('Круг '+n,n));select.value=current;select.onchange=()=>{circuitRounds.set(group.id,Number(select.value));renderToday()};toolbar.append(select);
 toolbar.append(btn('Повторить круг',()=>{
  const invalid=[...card.querySelectorAll('input')].find(i=>!i.checkValidity());if(invalid){invalid.reportValidity();return}
  const source=members.map(({exercise:e})=>({e,r:e.records.find(r=>(r.circuitRound||1)===current)}));
  if(!source.length||source.some(({r})=>!r||!model.isActual(r))){toast('Заполни упражнения текущего круга.');return}
  if(rounds.at(-1)>=500||members.some(({exercise:e})=>e.records.length>=500)){toast('Максимум 500 кругов.');return}
  const next=rounds.at(-1)+1;source.forEach(({e,r})=>{const copy=clone(r);copy.id=uid();copy.circuitRound=next;delete copy.pending;delete copy.attempts;copy.note='';e.records.push(copy)});circuitRounds.set(group.id,next);saveDraft();renderToday();
 },'secondary small'));
 if(rounds.length>1)toolbar.append(btn('×',()=>{
  const snapshot=members.map(({exercise:e})=>({e,records:clone(e.records)})),workout=draft;
  const edits=compactEntries.get(draft)?.edits;
  const affected=[...(edits?.keys()||[])].filter(key=>{
   const [,groupId,round]=JSON.parse(key);
   return groupId===group.id&&round>=current;
  });
  if(!confirm('Удалить круг '+current+'?'+(affected.length?' Незаписанные значения в затронутых кругах будут сброшены.':'')))return;
  for(const key of affected)edits.delete(key);
  members.forEach(({exercise:e})=>{e.records=e.records.filter(r=>(r.circuitRound||1)!==current);e.records.forEach(r=>{if(r.circuitRound>current)r.circuitRound--})});const after=members.map(({exercise:e})=>JSON.stringify(e.records));circuitRounds.delete(group.id);saveDraft();renderToday();
  toast('Круг удалён.',()=>{if(draft!==workout||snapshot.some(({e},i)=>!draftExercises().some(item=>item.exercise===e)||JSON.stringify(e.records)!==after[i])){toast('Круг уже изменён, отмена недоступна.');return;}for(const {e,records} of snapshot)e.records=records;saveDraft();renderToday()},10000);
 },'icon-button','Удалить круг'));
 card.append(toolbar);
 for(const {exercise:e,section,index} of members){
  const row=el('div','','circuit-exercise'),head=el('div','','circuit-exercise-head');head.append(el('strong',e.name+(e.variant?' · '+e.variant:'')+(e.recording&&Hybrid.recording.description(e.recording)?' · '+Hybrid.recording.description(e.recording):'')),btn('×',()=>{if(!confirm('Убрать «'+e.name+'» из всех кругов?'))return;section.exercises=section.exercises.filter(item=>item.id!==e.id);group.order=(group.order||[]).filter(id=>id!==e.id);saveDraft();renderToday()},'icon-button','Убрать '+e.name));row.append(head);
  const record=e.records.find(r=>(r.circuitRound||1)===current);
  const def=definition(e.exerciseId,e.name);
  row.append(record?renderRecordTable(e,def,[record],true):el('p','Нет записи в этом круге','muted'));
  row.append(renderExerciseSettings(e,section,def));card.append(row);
 }
 if(members.some(({exercise:e})=>e.records.some(r=>r.pending&&(r.circuitRound||1)===current)))card.append(btn('Круг выполнен',()=>{const invalid=[...card.querySelectorAll('input')].find(i=>!i.checkValidity());if(invalid){invalid.reportValidity();return}members.forEach(({exercise:e})=>e.records.filter(r=>(r.circuitRound||1)===current).forEach(r=>{delete r.pending;r.marked=true}));saveDraft();renderToday()},'secondary small'));
 card.append(btn('+ Упражнения',()=>openPicker(sections.find(s=>s.id===groupSection(group)),group.id),'secondary group-add'));
}
function renderGroupResults(group){
 const panel=el('details','','group-results');panel.append(el('summary','Результат комплекса и кругов'));
 const hint=el('p','Необязательно. Здесь можно отметить общий итог и время или заметку по каждому кругу.','muted');panel.append(hint);
 const overall=group.result||{id:uid(),note:''},fieldsWrap=el('div','','group-result-fields');if(overall.pending)fieldsWrap.classList.add('pending-record');
 for(const [key,label,unit] of fields){const wrap=el('label',label+(key==='durationSec'?' · сек / мин:сек':unit?' · '+unit:''));if(key==='durationSec'){wrap.append(timeInput(overall,()=>{group.result=overall;saveDraft()}));fieldsWrap.append(wrap);continue}const input=document.createElement('input');input.type='number';input.min='0';input.step=key==='reps'||key==='rounds'?'1':'any';input.inputMode=key==='reps'||key==='rounds'?'numeric':'decimal';input.placeholder='—';input.value=overall[key]===undefined?'':String(key==='durationSec'?Number(overall[key])/60:overall[key]);input.oninput=()=>{group.result=overall;if(input.value==='')delete overall[key];else overall[key]=String(key==='durationSec'?Number(input.value)*60:Number(input.value));saveDraft()};wrap.append(input);fieldsWrap.append(wrap)}
 panel.append(el('h4','Общий итог'),fieldsWrap);if(overall.pending)panel.append(el('p','Итог — неподтверждённая заготовка','pending-label'),confirmControl(overall,'Подтвердить общий итог'));
 const rounds=group.roundResults||[];const roundList=el('div','','round-result-list');rounds.forEach(round=>{const row=el('div','','round-result'),head=el('div','','round-result-head');head.append(el('strong','Круг '+round.round),btn('×',()=>{group.roundResults=rounds.filter(item=>item.id!==round.id);saveDraft();renderToday()},'icon-button','Удалить результат круга '+round.round));row.append(head);const time=el('label','Время · сек / мин:сек'),roundTime=timeInput(round,saveDraft);time.append(roundTime);if(round.pending){row.classList.add('pending-record');row.append(confirmControl(round,'Подтвердить круг '+round.round))}row.append(time);roundList.append(row)});panel.append(el('h4','Отдельные круги'),roundList);
 const nextRound=()=>{const used=new Set(rounds.map(item=>item.round));for(let n=1;n<=1000;n++)if(!used.has(n))return n;return null};const add=btn('+ Отметить круг',()=>{const round=nextRound();if(!round)return;group.roundResults??=[];group.roundResults.push({id:uid(),round,note:'',marked:true});saveDraft();renderToday()},'secondary small');if(group.rounds&&rounds.length>=group.rounds)add.disabled=true;panel.append(add);return panel
}
function openGroup(group=null,section=null){
 if(!ready||busy||(!group&&(draft.groups||[]).length>=30))return;
 editingGroupId=group?.id||null;groupSectionId=group?groupSection(group):section?.id||'capacity';$('#group-title').textContent=group?'Изменить комплекс':'Новый комплекс';$('#group-section').value=groupSectionId||'';$('#group-name').value=group?.name||'Комплекс';$('#group-numbers').hidden=!group||group.entryMode==='rounds';$('#group-rounds').value=group?.rounds??'';$('#group-rest').value=group?.restSec??'';$('#group-error').hidden=true;$('#group-members-field').hidden=!count(draft);
 const root=$('#group-member-options');root.replaceChildren();flowItems(draft).flatMap(item=>item.type==='group'?groupMembers(draft,item.group):[item]).forEach(({exercise,section})=>{const label=el('label','','group-member'),input=document.createElement('input');input.type='checkbox';input.value=exercise.id;input.checked=!!group&&exercise.groupId===group.id;label.append(input,document.createTextNode(sectionDefinition(section.id).number+' · '+exercise.name));root.append(label)});
 $('#group-dialog').showModal();
}
function removeGroup(group){
 if(!confirm('Удалить связку «'+group.name+'»? Упражнения и записи останутся.'))return;
 ensureDraftOrder();const members=groupMembers(draft,group).map(item=>'e:'+item.exercise.id),position=draft.order.indexOf('g:'+group.id);draft.order.splice(position,1,...members);draft.groups=draft.groups.filter(item=>item.id!==group.id);draftExercises().forEach(({exercise})=>{if(exercise.groupId===group.id)delete exercise.groupId});syncDraftOrder();
}
function moveFlowItem(token,delta){ensureDraftOrder();const i=draft.order.indexOf(token),j=i+delta;if(i<0||j<0||j>=draft.order.length)return;[draft.order[i],draft.order[j]]=[draft.order[j],draft.order[i]];saveDraft();renderToday()}
function moveGroupMember(group,exercise,delta){const order=groupMembers(draft,group).map(item=>item.exercise.id),i=order.indexOf(exercise.id),j=i+delta;if(j<0||j>=order.length)return;[order[i],order[j]]=[order[j],order[i]];group.order=order;saveDraft();renderToday()}
function copyLastRecord(exercise){
 if(!ready||busy||writeBlocked||!exercise.records.length)return;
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
 const head=el('div','','exercise-title');head.append(el('h3',exercise.name+(exercise.recording&&Hybrid.recording.description(exercise.recording)?' · '+Hybrid.recording.description(exercise.recording):'')));
 const peers=group?groupMembers(draft,group).map(item=>item.exercise):flowItems(draft).map(item=>item.type==='exercise'?item.exercise:item.group),peerIndex=peers.indexOf(exercise);
 const up=btn('↑',()=>group?moveGroupMember(group,exercise,-1):moveFlowItem('e:'+exercise.id,-1),'icon-button','Поднять '+exercise.name),down=btn('↓',()=>group?moveGroupMember(group,exercise,1):moveFlowItem('e:'+exercise.id,1),'icon-button','Опустить '+exercise.name);up.disabled=peerIndex===0;down.disabled=peerIndex===peers.length-1;
 const remove=btn('Убрать упражнение',()=>{if((exercise.records.some(model.filled)||exercise.note)&&!confirm('Убрать «'+exercise.name+'»?'))return;const owner=draft.sections.find(s=>s.id===section.id);owner.exercises=owner.exercises.filter(e=>e.id!==exercise.id);if(group?.order)group.order=group.order.filter(id=>id!==exercise.id);syncDraftOrder()},'text-button','Убрать '+exercise.name);card.append(head);const body=el('div','','exercise-body');const folded=collapsedExercises.has(exercise.id);body.hidden=folded;const actual=exercise.records.filter(model.isActual),lastActual=actual.at(-1),summary=el('p',actual.reduce((n,r)=>n+model.setCount(r),0)+' подходов записано'+(exercise.records.some(r=>r.pending)?' · '+exercise.records.filter(r=>r.pending).length+' заготовок':'')+(lastActual?' · последний: '+result(lastActual,exercise.recording):''),'collapsed-summary');summary.hidden=!folded;const toggle=btn(folded?'Развернуть':'Свернуть',()=>{const completedRecords=exercise.records.filter(model.isActual);summary.textContent=completedRecords.reduce((n,r)=>n+model.setCount(r),0)+' подходов записано'+(exercise.records.some(r=>r.pending)?' · '+exercise.records.filter(r=>r.pending).length+' заготовок':'')+(completedRecords.length?' · последний: '+result(completedRecords.at(-1),exercise.recording):'');const collapsed=!body.hidden;body.hidden=collapsed;summary.hidden=!collapsed;toggle.textContent=collapsed?'Развернуть':'Свернуть';toggle.setAttribute('aria-expanded',String(!collapsed));if(collapsed)collapsedExercises.add(exercise.id);else collapsedExercises.delete(exercise.id)},'text-button collapse-exercise');toggle.setAttribute('aria-expanded',String(!folded));head.append(toggle);card.append(summary,body);const cardRoot=card;
 if(exercise.variant)body.append(el('p',exercise.variant,'group-tag'));
 const settings=renderExerciseSettings(exercise,section,def);head.append(settings);
 body.append(renderRecordTable(exercise,def));
 const copy=btn('Копировать',()=>copyLastRecord(exercise),'text-button');
 copy.disabled=!exercise.records.length;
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
 if(key==='sets')return 'Подходов';
 if(key==='durationSec')return 'Время';
 if(key==='weightKg'){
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
 const groupedSets=exercise.exerciseId===rotationSwingId||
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
 if(!compactEntries.has(draft))compactEntries.set(draft,{selected:null,edits:new Map()});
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

function renderCompactEntry(){
 const form=$('#compact-entry'),select=$('#compact-exercise'),fields=$('#compact-fields');
 const save=$('#compact-save'),repeat=$('#compact-repeat'),roundLabel=$('#compact-round'),status=$('#compact-status');
 const entries=currentBlock&&ready&&!busy&&!writeBlocked?visibleFlow().flatMap(item=>
  item.type==='exercise'?[item]:groupMembers(draft,item.group).map(member=>({...member,group:item.group}))):[];
 form.hidden=!entries.length;
 select.disabled=form.hidden;
 if(form.hidden){syncEntryViewport();return}
 const state=compactState();
 const entry=entries.find(item=>item.exercise.id===state.selected)||entries.at(-1);
 const {exercise,group}=entry;
 select.replaceChildren(...entries.map((item,index)=>{
  const label=item.exercise.name+(item.group?' · '+item.group.name:'')+(item.exercise.variant?' · '+item.exercise.variant:'');
  return new Option((entries.length>1?(index+1)+'. ':'')+label,item.exercise.id);
 }));
 select.value=exercise.id;
 select.onchange=()=>{
  state.selected=select.value;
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
 if(def.bodyweight&&!candidate.bodyweightMode)candidate.bodyweightMode='self';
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
  syncEntryViewport();
  return;
 }
 const key=JSON.stringify([exercise.id,group?.id,round,existing?.id]);
 const edits=state.edits.get(key)||new Map();
 fields.replaceChildren();
 fields.classList.remove('with-sets');
 renderRecordFields(fields,exercise,candidate,def,()=>{});
 const inputs=[...fields.querySelectorAll('input')];
 for(const input of inputs){
  const field=input.dataset.field;
  if(edits.has(field)){input.value=edits.get(field);input.oninput()}
 }
 const updateRepeat=()=>{repeat.hidden=!!round;repeat.disabled=!previous||!!edits.size};
 updateRepeat();
 fields.oninput=event=>{
  edits.set(event.target.dataset.field,event.target.value);
  state.edits.set(key,edits);
  updateRepeat();
 };
 const original=JSON.stringify(existing);
 function commit(record){
  if(!ready||busy||writeBlocked||form.hidden)return;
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
  state.edits.delete(key);
  state.selected=exercise.id;
  collapsedExercises.delete(exercise.id);
  saveDraft();
  renderToday();
  if(!form.contains(document.activeElement))save.focus({preventScroll:true});
  focusLogRecord(record.id,false);
  $('#record-feedback').textContent='Записано: '+exercise.name+' · '+(round?'круг '+round:'подход '+(exercise.records.indexOf(record)+1));
 }
 form.onsubmit=event=>{event.preventDefault();commit(candidate)};
 repeat.onclick=()=>{
  if(!form.reportValidity())return;
  const record=makeRecord({...previous,note:''});
  if(def.bodyweight&&!record.bodyweightMode)record.bodyweightMode='self';
  commit(record);
 };
 syncEntryViewport();
}

function syncEntryViewport(){
 const form=$('#compact-entry'),viewport=window.visualViewport;
 const visible=!form.hidden&&!$('#today-view').hidden&&!$('#block-workspace').hidden;
 const focused=document.activeElement;
 const typing=visible&&focused?.matches('#today-view input,#today-view textarea');
 const inset=typing&&viewport&&viewport.scale===1?Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop):0;
 const inlineKeyboard=inset>0&&!form.contains(focused);
 if(inset)form.dataset.keyboard=inlineKeyboard?'inline':'entry';else delete form.dataset.keyboard;
 document.documentElement.style.setProperty('--entry-keyboard-inset',inset+'px');
 document.documentElement.style.setProperty('--entry-viewport-height',(viewport?.height||window.innerHeight)+'px');
 document.documentElement.style.setProperty('--entry-height',visible&&!inlineKeyboard?Math.ceil(form.getBoundingClientRect().height)+'px':'0px');
}

function validateLogRecord(exercise,record){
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

function focusLogRecord(id,focus=true){
 requestAnimationFrame(()=>{
  const row=[...$('#group-list').querySelectorAll('[data-record]')].find(node=>node.dataset.record===id);
  row?.classList.add('record-confirmed');
  if(focus)row?.querySelector('button')?.focus({preventScroll:true});
  row?.scrollIntoView({block:'nearest'});
 });
}

function renderRecordTable(exercise,def,records=exercise.records,circuit=false,readOnly=false){
 if(!records.length)return el('p','Нет записанных подходов','muted');
 const columns=recordFields(exercise,def);
 for(const key of keys)if(!columns.includes(key)&&records.some(r=>r[key]!=null&&r[key]!==''))columns.push(key);
 if(records.some(r=>r.sets!==undefined))columns.push('sets');
 const wrap=el('div','','log-table-wrap'),table=el('table','','log-table'),head=el('thead'),headers=el('tr');
 table.setAttribute('aria-label',exercise.name);
 for(const label of [circuit?'Круг':'№',...columns.map(key=>recordCaption(exercise,def,key))]){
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
    'Редактировать '+(circuit?'круг ':'подход ')+number+' · '+exercise.name+(state?' · '+state:''));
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
    :(Number(value)/(key==='distanceM'&&recordDistanceInKm(exercise,def)?1000:1))
     .toLocaleString('ru-RU',{maximumFractionDigits:20});
   const cell=el('td',shown);
   if(key==='weightKg'&&!exercise.recording&&value!=null&&value!==''){
    const basis=basisNames[record.weightBasis]||(readOnly?'База веса не указана':'');
    if(basis)cell.append(el('small',basis));
   }
   row.append(cell);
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
 $('#record-title').textContent=exercise.name+' · '+(circuit?'круг ':'подход ')+number;
 dialog.dataset.section=currentBlock;
 fields.replaceChildren();
 fields.classList.remove('with-sets');
 renderRecordFields(fields,exercise,changed,def,()=>{error.hidden=true});
 error.hidden=true;
 confirmPlan.hidden=!record.pending;
 $('#record-close').onclick=()=>dialog.close();
 form.onsubmit=event=>{
  event.preventDefault();
  const index=recordIndex();
  if(!ready||busy||writeBlocked||index<0)return;
  const next=clone(changed);
  if(event.submitter===confirmPlan){delete next.pending;next.marked=true}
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

function openPicker(section=null,groupId=null){$('#picker-filters').open=false;$('#close-picker').textContent=groupId?'Готово':'×';pickerSection=section;pickerGroupId=groupId;$('#picker-title').textContent=groupId?(draft.groups||[]).find(item=>item.id===groupId)?.name||'Комплекс':'Каталог упражнений';$('#picker-section').value=section?.id||'';$('#exercise-search').value='';$('#equipment-filter').value='all';$('#custom-name').value='';$('#custom-equipment').value='';renderPicker();$('#picker').showModal()}
function exerciseSection(id){if(id===rotationSwingId)return sectionDefinition('anaerobic');return pickerSection||sections.find(s=>s.id===blockId(catalog.find(d=>d.id===id)?.sectionId||Hybrid.personalSectionFor(id),id))||sections[1]}
function favoriteIn(def,sectionId=null){if(!def)return false;if(Array.isArray(def.favoriteSections))return sectionId?def.favoriteSections.some(id=>blockId(id)===sectionId):def.favoriteSections.length>0;return !!def.favorite&&(!sectionId||Hybrid.catalogGroups.some(g=>g.sectionId===sectionId&&g.exerciseIds.includes(def.id))||def.sectionId===sectionId)}
function toggleFavorite(id,name){const def=definition(id,name);if(pickerSection){const values=new Set((def.favoriteSections||sections.filter(s=>favoriteIn(def,s.id)).map(s=>s.id)).map(blockId));if(values.has(pickerSection.id))values.delete(pickerSection.id);else values.add(pickerSection.id);def.favoriteSections=[...values];def.favorite=values.size>0}else{def.favorite=!favoriteIn(def);delete def.favoriteSections}saveCatalog();renderPicker();renderQuickChoices()}
function libraryEntries(){
 const map=new Map(sections.flatMap(s=>s.exercises));catalog.filter(d=>d.id.startsWith('custom:')).forEach(d=>map.set(d.id,d.name));
 sorted().forEach(w=>w.sections.forEach(s=>s.exercises.forEach(e=>{if(e.exerciseId.startsWith('custom:')&&!map.has(e.exerciseId))map.set(e.exerciseId,e.name)})));
 const profiles=new Map(allProfiles().map(p=>[p.id,p])),retired=new Set(Hybrid.retiredIds||[]);
 return [...map].filter(([id])=>!retired.has(id)&&(id.startsWith('custom:')||Hybrid.activeExerciseIds.includes(id))&&profiles.get(id)?.status!=='hidden').map(([id,name])=>({id,name}));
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
  meta.append(el('span',records+' '+plural(records,['запись','записи','записей'])),el('span','','tile-time'));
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
 if(!currentBlock)return;renderWorkspaceBlocks();const section=sections.find(s=>s.id===currentBlock);$('#block-title').textContent=section.title;$('#block-workspace').dataset.section=currentBlock;$('#timer-toggle').disabled=!ready||busy||!!editingWorkoutId;$('#manual-time').disabled=!ready||busy;$('#manual-time').setCustomValidity('');$('#manual-time').value=model.formatDuration(Hybrid.timing.blockTotal(draft,currentBlock));updateTimerDisplay();
}
function updateTimerDisplay(){
 const activeBlock=Hybrid.timing.activeBlock(draft);
 for(const tile of document.querySelectorAll('#quick-blocks .block-tile')){
  const id=tile.dataset.section,value=Hybrid.timing.blockTotal(draft,id);
  tile.dataset.timing=String(activeBlock===id);
  const time=tile.querySelector('.tile-time');
  const label=value===null?'':model.formatDuration(Math.floor(value))+(activeBlock===id?' · идёт':' · остановлен');
  if(time.textContent!==label)time.textContent=label;
 }
 updateTrainingDock(activeBlock);
 if(!currentBlock)return;const t=draft.sectionTiming?.[currentBlock],value=Hybrid.timing.blockTotal(draft,currentBlock),active=Hybrid.timing.activeBlock(draft)===currentBlock;$('#timer-value').textContent=model.formatDuration(Math.floor(value||0));$('#timer-toggle').textContent=active?'Пауза':value===null?'Старт':'Продолжить';$('#timer-toggle').setAttribute('aria-pressed',String(active));$('#timer-started').textContent=t?.firstStartedAt?'Начало: '+new Date(t.firstStartedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 $('.block-clock').dataset.running=String(active);
 const other=activeBlock;$('#other-timer').textContent=other&&other!==currentBlock?'Идёт таймер «'+sectionDefinition(other).title+'». Старт переключит его на этот блок.':'';
}
function updateTrainingDock(activeBlock=Hybrid.timing.activeBlock(draft)){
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
 const elapsed=target?Hybrid.timing.blockTotal(draft,target):null;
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
 const summaryElapsed=activeBlock&&activeBlock!==target?Hybrid.timing.blockTotal(draft,activeBlock):elapsed;
 const summaryTime=summaryElapsed===null?'':model.formatDuration(Math.floor(summaryElapsed));
 if(summarySection)summary.dataset.section=summarySection.id;else delete summary.dataset.section;
 $('#dashboard-summary-clock').hidden=!summaryTime;
 const exercises=count(draft);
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
 const recent=recentFor(pickerSection?.id),entries=libraryEntries().filter(e=>{if(e.id===rotationSwingId&&pickerSection&&pickerSection.id!=='anaerobic')return false;const groups=Hybrid.catalogGroups.filter(g=>g.exerciseIds.includes(e.id));return (!q||((e.name+' '+groups.map(g=>g.title).join(' ')).toLocaleLowerCase('ru').includes(q)||(Hybrid.defaultVariants[e.id]||[]).some(v=>(' '+v.toLocaleLowerCase('ru').replace(/[(),]/g,' ')).includes(' '+q))))&&(equipment==='all'||(catalog.find(d=>d.id===e.id)?.equipment||Hybrid.equipment[e.id]||'')===equipment)}),byId=new Map(entries.map(e=>[e.id,e]));
 function rows(items,parent){for(const {id,name} of items){const row=el('div','','picker-option-row');row.dataset.exerciseId=id;const favorite=favoriteIn(catalog.find(d=>d.id===id),pickerSection?.id);row.append(btn(name+(pickerGroupId&&groupMembers(draft,(draft.groups||[]).find(g=>g.id===pickerGroupId)).some(m=>m.exercise.exerciseId===id)?'  ✓':'  +'),()=>addExercise(id,name),'exercise-option'),btn(favorite?'★':'☆',()=>toggleFavorite(id,name),'favorite-button',(favorite?'Убрать из избранного: ':'В избранное: ')+name));parent.append(row)}}
 if(q){rows(entries,root);if(!entries.length)root.append(el('p','Ничего не найдено. Можно добавить своё упражнение.','muted'));return}
 const favorites=entries.filter(e=>favoriteIn(catalog.find(d=>d.id===e.id),pickerSection?.id)),seen=new Set(favorites.map(e=>e.id)),last=entries.filter(e=>!seen.has(e.id)&&recent.has(e.id)).sort((a,b)=>recent.get(a.id)-recent.get(b.id)).slice(0,5);
 if(favorites.length){root.append(el('p','ИЗБРАННОЕ','picker-group-title'));rows(favorites,root)}if(last.length){root.append(el('p','НЕДАВНИЕ','picker-group-title'));rows(last,root)}
 const other=el('details','','other-catalog-groups');other.open=openFolders.has('other');other.append(el('summary','Другие группы каталога'));
 for(const group of Hybrid.catalogGroups){const items=group.exerciseIds.map(id=>byId.get(id)).filter(Boolean);if(!items.length)continue;const box=el('details','','catalog-folder');box.dataset.catalogGroup=group.id;box.open=!group.additional||openFolders.has(group.id);box.append(el('summary',group.title+' · '+items.length));rows(items,box);if(!pickerSection||group.sectionId===pickerSection.id)root.append(box);else other.append(box)}
 if(other.querySelector('.catalog-folder'))root.append(other);
 const grouped=new Set(Hybrid.catalogGroups.flatMap(g=>g.exerciseIds)),extra=entries.filter(e=>!grouped.has(e.id));if(extra.length){const box=el('details','','catalog-folder');box.append(el('summary','Свои и другие упражнения'));rows(extra,box);root.append(box)}
}
function addExercise(id,name){if(!ready||busy)return;if(pickerGroupId){const g=(draft.groups||[]).find(g=>g.id===pickerGroupId);if(!g)return;if(groupMembers(draft,g).some(m=>m.exercise.exerciseId===id)){toast('Уже в комплексе');return}}if(count(draft)>=100){toast('Максимум 100 упражнений.');return}ensureDraftOrder();const def=definition(id,name),record=makeRecord();if(def.bodyweight)record.bodyweightMode='self';const exercise={id:uid(),exerciseId:id,name,note:'',recording:Hybrid.recording.resolve(def),records:[record]};if(def.defaultVariant)exercise.variant=def.defaultVariant;if(exerciseSection(id).id==='anaerobic'&&Hybrid.catalogGroups.some(group=>group.id==='repeated'&&group.exerciseIds.includes(id)))exercise.format='intervals';if(pickerGroupId){const group=(draft.groups||[]).find(g=>g.id===pickerGroupId);if(!group)return;exercise.groupId=group.id;if(group.entryMode==='rounds')record.circuitRound=circuitRounds.get(group.id)||1;group.order??=groupMembers(draft,group).map(item=>item.exercise.id);group.order.push(exercise.id)}else draft.order.push('e:'+exercise.id);draft.sections.find(s=>s.id===exerciseSection(id).id).exercises.push(exercise);compactState().selected=exercise.id;saveDraft();renderToday();if(pickerGroupId){renderPicker();$('#close-picker').textContent='Готово'}else $('#picker').close()}
function sectionTitle(workout, section){
 return workout.legacyLayout==='four'&&section.id==='capacity'?'Работоспособность — старые записи':section.title;
}

const historyFilter={date:'',anchor:'',month:false};
const historyDayFormat=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
const historyMonthFormat=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
const historyDate=value=>new Date(value+'T00:00:00Z');
const historyDateKey=value=>value.toISOString().slice(0,10);
function shiftHistoryDay(value,days){
 const date=new Date(value);
 date.setUTCDate(date.getUTCDate()+days);
 return date;
}
function historyWeekStart(date){return shiftHistoryDay(date,-(date.getUTCDay()+6)%7)}
function historyHasResult(record){
 return model.isActual(record)&&(record.marked||record.attempts?.successful>0||record.attempts?.failed>0
  ||keys.some(key=>record[key]!=null&&record[key]!==''&&Number.isFinite(Number(record[key]))));
}
function historyBlockId(workout,id,exercise){
 if(id==='strength'||id==='capacity'&&(workout.legacyLayout==='four'||workout.legacyBlockLayout)){
  const mapped=Hybrid.catalogGroups.find(group=>group.exerciseIds.includes(exercise?.exerciseId))?.sectionId;
  return (id==='strength'?['lower','upper']:['capacity','anaerobic']).includes(mapped)?mapped:null;
 }
 return sections.some(section=>section.id===id)?id:null;
}
function historyFacts(workout){
 const ids=new Set(),measured=new Map(),performed=new Set();
 const noteBlock=(id,exercise)=>{
  if(id)performed.add(id);
  const mapped=historyBlockId(workout,id,exercise);
  if(mapped)ids.add(mapped);
 };
 for(const section of workout.sections){
  for(const exercise of section.exercises)if(exercise.records.some(historyHasResult))noteBlock(section.id,exercise);
 }
 for(const group of workout.groups||[]){
  if(group.rounds||group.result&&historyHasResult(group.result)||(group.roundResults||[]).some(historyHasResult)){
   const members=groupMembers(workout,group);
   noteBlock(group.sectionId||members[0]?.section.id);
  }
 }
 for(const [id,timing] of Object.entries(workout.sectionTiming||{})){
  if(timing.startedAt||!Number.isFinite(timing.elapsedSec))continue;
  measured.set(id,timing.elapsedSec);
  if(timing.elapsedSec>0)noteBlock(id);
 }
 const overlapping=measured.has('strength')&&(measured.has('lower')||measured.has('upper'))||
  (workout.legacyLayout==='four'||workout.legacyBlockLayout)&&measured.has('capacity')&&measured.has('anaerobic');
 const total=!overlapping&&measured.size&&[...performed].every(id=>measured.has(id))
  ?[...measured.values()].reduce((sum,time)=>sum+time,0):null;
 return {blocks:sections.filter(section=>ids.has(section.id)),total,measured};
}
function historySignature(blocks,compact=false){
 const signature=el('span','','history-spectrum'+(compact?' history-spectrum-compact':''));
 if(compact||!blocks.length)signature.setAttribute('aria-hidden','true');
 else{
  signature.setAttribute('role','img');
  signature.setAttribute('aria-label',blocks.map(section=>section.number+' · '+section.title).join(', '));
 }
 for(const section of blocks){
  const chip=el('span',compact?'':section.number,'history-spectrum-chip');
  chip.dataset.section=section.id;
  chip.title=section.title;
  signature.append(chip);
 }
 return signature;
}
function renderHistoryCalendar(days){
 const today=model.today(),anchor=historyDate(historyFilter.anchor||today);
 const month=historyFilter.month,first=new Date(anchor);
 if(month)first.setUTCDate(1);
 const start=historyWeekStart(first);
 const count=month?Math.ceil(((first.getUTCDay()+6)%7+new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate())/7)*7:7;
 const end=shiftHistoryDay(start,count-1);
 const weekStart=historyDayFormat.format(start)+(start.getUTCFullYear()!==end.getUTCFullYear()?' '+start.getUTCFullYear():'');
 $('#history-period').textContent=month?historyMonthFormat.format(anchor):weekStart+' – '+historyDayFormat.format(end)+' '+end.getUTCFullYear();
 const toggle=$('#history-month');
 toggle.textContent=month?'Неделя':'Месяц';
 toggle.setAttribute('aria-expanded',String(month));
 function changePeriod(direction){
  const next=month?new Date(Date.UTC(anchor.getUTCFullYear(),anchor.getUTCMonth()+direction,1)):shiftHistoryDay(anchor,direction*7);
  historyFilter.anchor=historyDateKey(next);
  renderHistoryCalendar(days);
 }
 $('#history-prev').setAttribute('aria-label',month?'Предыдущий месяц':'Предыдущая неделя');
 $('#history-next').setAttribute('aria-label',month?'Следующий месяц':'Следующая неделя');
 $('#history-prev').onclick=()=>changePeriod(-1);
 $('#history-next').onclick=()=>changePeriod(1);
 toggle.onclick=()=>{
  historyFilter.month=!month;
  renderHistoryCalendar(days);
  root.classList.add('calendar-reveal');
 };
 const root=$('#history-days');root.classList.remove('calendar-reveal');root.replaceChildren();
 root.dataset.month=String(month);
 for(let index=0;index<count;index++){
  const date=shiftHistoryDay(start,index),key=historyDateKey(date);
  const workouts=days.get(key)||[],ids=new Set(workouts.flatMap(item=>item.facts.blocks.map(section=>section.id)));
  const blocks=sections.filter(section=>ids.has(section.id));
  const select=btn(String(date.getUTCDate()),()=>{
   historyFilter.date=key;
   historyFilter.anchor=key;
   renderHistory();
   root.querySelector('[data-date="'+key+'"]')?.focus({preventScroll:true});
  },'history-day',dateLabel(key)+(workouts.length?' · '+workouts.length+' '+plural(workouts.length,['тренировка','тренировки','тренировок']):'')+
  (blocks.length?' · '+blocks.map(section=>section.title).join(', '):''));
  select.dataset.date=key;
  select.setAttribute('aria-pressed',String(historyFilter.date===key));
  if(key===today)select.setAttribute('aria-current','date');
  if(month&&date.getUTCMonth()!==anchor.getUTCMonth())select.classList.add('history-other-month');
  if(workouts.length)select.append(historySignature(blocks,true));
  root.append(select);
 }
}
function historyMetadata(record){
 return [
  record.bodyweightMode&&bodyweightNames[record.bodyweightMode],
  {warmup:'Разминка',technique:'Техника',working:'Рабочий'}[record.kind],
  record.attempts?'Удачные: '+record.attempts.successful+' · неудачные: '+record.attempts.failed:'',
  record.note
 ].filter(Boolean).join(' · ');
}
function historyWeightBasis(exercise,record){
 if(exercise.recording){
  const key=Hybrid.recording.key(exercise,record);
  if(key.startsWith('implement:')){
   const count=exercise.recording.implements;
   return 'на снаряд · '+count+' '+plural(count,['снаряд','снаряда','снарядов']);
  }
  if(key==='plates')return 'добавленные блины';
  if(key==='total')return 'общий вес';
 }
 return basisNames[record.weightBasis]||'база веса не указана';
}
function historyExercise(exercise,circuit=false){
 const item=el('div','','history-item');
 const label=[exercise.name,exercise.variant,Hybrid.formatLabels[exercise.format],exercise.rpe?'RPE '+exercise.rpe:''].filter(Boolean).join(' · ');
 item.append(el('strong',label));
 if(exercise.recording?.weight==='implement'&&exercise.records.some(record=>record.weightKg!=null)){
  item.append(el('p',historyWeightBasis(exercise,exercise.records[0]),'history-weight-basis'));
 }
 item.append(renderRecordTable(exercise,{fields:[],distanceUnit:'m'},exercise.records,circuit,true));
 exercise.records.forEach((record,index)=>{
  const extra=historyMetadata(record);
  if(extra)item.append(el('p',(circuit?'Круг '+(record.circuitRound||1):String(index+1))+'. '+extra,'muted note-text'));
 });
 if(exercise.note)item.append(el('p',exercise.note,'muted note-text'));
 return item;
}
function historyBody(workout,facts){
 const body=el('div','','history-content');
 const legacyStrength=facts.measured.get('strength'),legacyCapacity=facts.measured.get('capacity');
 if(legacyStrength!==undefined)body.append(el('p','Сила — прежний общий блок: '+model.formatDuration(legacyStrength),'muted'));
 const combined=workout.legacyLayout==='four'||workout.legacyBlockLayout;
 if(combined&&legacyCapacity!==undefined)body.append(el('p','Работоспособность — прежний общий блок: '+model.formatDuration(legacyCapacity),'muted'));
 const buckets=new Map();
 function append(id,node){
  if(!buckets.has(id))buckets.set(id,[]);
  buckets.get(id).push(node);
 }
 for(const flow of flowItems(workout)){
  if(flow.type==='exercise'){
   const id=historyBlockId(workout,flow.section.id,flow.exercise)||flow.section.id;
   append(id,historyExercise(flow.exercise));
   continue;
  }
  const group=flow.group,members=groupMembers(workout,group);
  const grouped=el('section','','history-group');
  grouped.append(el('h3','Комплекс «'+group.name+'»'+(group.rounds?' · '+group.rounds+' '+plural(group.rounds,['круг','круга','кругов']):'')+
   (group.restSec!==undefined?' · отдых '+fmt(group.restSec)+' сек':'')));
  if(group.note)grouped.append(el('p',group.note,'muted note-text'));
  const outcome=groupResultText(group);
  if(outcome)grouped.append(el('p',outcome,'muted note-text'));
  const source=group.sectionId||members[0]?.section.id;
  const groupBlock=historyBlockId(workout,source)||source;
  for(const {exercise,section} of members){
   const item=historyExercise(exercise,group.entryMode==='rounds');
   const id=historyBlockId(workout,section.id,exercise)||section.id;
   item.dataset.section=id;
   if(id!==groupBlock)item.append(el('p',sectionTitle(workout,sectionDefinition(id)),'muted'));
   grouped.append(item);
  }
  append(groupBlock,grouped);
 }
 for(const section of [...sections,...Hybrid.legacySections]){
  const id=section.id,time=id==='strength'||id==='capacity'&&combined?undefined:facts.measured.get(id);
  const effort=workout.sectionRpe?.[id];
  const items=buckets.get(id);
  if(!items&&time===undefined&&!effort)continue;
  const box=el('section','','history-block');
  box.dataset.section=id;
  const title=items&&id==='capacity'&&combined?sectionTitle(workout,section):section.title;
  box.append(el('h3',[title,time===undefined?'':model.formatDuration(time),effort?'RPE '+effort:''].filter(Boolean).join(' · '),'history-section'));
  box.append(...(items||[]));body.append(box);
 }
 body.append(...(buckets.get(undefined)||[]));
 if(workout.sessionRpe)body.append(el('p','RPE тренировки: '+workout.sessionRpe,'muted'));
 if(workout.note)body.append(el('p',workout.note,'note-text'));
 return body;
}
function historyHighlights(workout){
 const root=el('span','','history-highlights');
 for(const exercise of workout.sections.flatMap(section=>section.exercises)){
  const record=exercise.records.findLast(entry=>historyHasResult(entry)&&keys.some(key=>entry[key]!=null&&entry[key]!==''&&Number.isFinite(Number(entry[key]))));
  if(!record)continue;
  const stats=[];
  for(const key of ['weightKg','addedWeightKg','reps','durationSec','distanceM','rounds']){
   const value=record[key];
   if(value==null||value===''||!Number.isFinite(Number(value)))continue;
   if(key==='durationSec'){stats.push(model.formatDuration(value));continue}
   const inKm=key==='distanceM'&&exercise.recording?.distanceUnit==='km';
   const unit={weightKg:'кг',addedWeightKg:'кг доп.',reps:'повт.',distanceM:inKm?'км':'м',rounds:'кр.'}[key];
   stats.push(fmt(Number(value)/(inKm?1000:1))+' '+unit);
  }
  const item=el('span','','history-highlight');
  const basis=record.weightKg!=null&&record.weightKg!==''?historyWeightBasis(exercise,record):'';
  const context=[exercise.name,basis].filter(Boolean).join(' · ');
  item.append(el('strong',stats.join(' · ')),el('span',context));
  root.append(item);
  if(root.children.length===2)break;
 }
 return root;
}
function renderHistory(){
 const search=$('#history-search'),block=$('#history-block'),reset=$('#history-reset');
 if(block.options.length===1)for(const section of sections)block.add(new Option(section.number+' · '+section.title,section.id));
 search.oninput=renderHistory;
 block.onchange=renderHistory;
 reset.onclick=()=>{historyFilter.date='';search.value='';block.value='';renderHistory();search.focus({preventScroll:true})};
 const all=sorted().map(workout=>({workout,facts:historyFacts(workout)}));
 const days=new Map();
 for(const item of all){
  const date=item.workout.date;
  if(!days.has(date))days.set(date,[]);
  days.get(date).push(item);
 }
 renderHistoryCalendar(days);
 const query=search.value.trim().toLocaleLowerCase('ru-RU');
 const filtered=all.filter(({workout:w,facts})=>{
  if(historyFilter.date&&w.date!==historyFilter.date||block.value&&!facts.blocks.some(section=>section.id===block.value))return false;
  if(!query)return true;
  return [w.date,dateLabel(w.date),w.note,...w.sections.flatMap(section=>section.exercises.flatMap(exercise=>
   [exercise.name,exercise.variant,exercise.note,...exercise.records.map(record=>record.note)])),
   ...(w.groups||[]).flatMap(group=>[group.name,group.note])].join(' ').toLocaleLowerCase('ru-RU').includes(query);
 });
 reset.hidden=!(historyFilter.date||query||block.value);
 const summary=$('#history-summary'),n=filtered.length;
 summary.textContent=(historyFilter.date?dateLabel(historyFilter.date)+' · ':'')+n+' '+plural(n,['тренировка','тренировки','тренировок']);
 const root=$('#history-list');
 const expanded=new Set([...root.querySelectorAll('.history-card[open]')].map(card=>card.dataset.workout));
 root.replaceChildren();
 if(!n){root.append(el('p',all.length?'Нет тренировок по выбранным условиям.':'Здесь появятся завершённые тренировки.','history-empty'));return}
 for(const {workout:w,facts} of filtered){
  const card=el('details','','history-card'),head=el('summary');
  card.dataset.workout=w.id;card.open=expanded.has(w.id);
  const date=el('time',dateLabel(w.date),'history-date');date.dateTime=w.date;
  head.append(date,historySignature(facts.blocks));
  const details=count(w)+' '+plural(count(w),['упражнение','упражнения','упражнений']);
  head.append(el('span',details+(facts.total===null?'':' · '+model.formatDuration(facts.total)),'history-meta'));
  const highlights=historyHighlights(w);
  if(highlights.children.length)head.append(highlights);
  const body=historyBody(w,facts),actions=el('div','','history-actions'),secondary=el('div','','history-secondary');
  secondary.hidden=true;
  const more=btn('Действия',()=>{
   secondary.hidden=!secondary.hidden;
   more.setAttribute('aria-expanded',String(!secondary.hidden));
  },'text-button history-more');
  more.setAttribute('aria-expanded','false');
  secondary.append(
   btn('Время по блокам',()=>{switchView('stats');$('#stats-workout-panel').open=true;$('#stats-workout').value=w.id;renderWorkoutStats();$('#stats-workout').focus()},'text-button'),
   btn('Удалить тренировку',()=>deleteWorkout(w),'text-button danger','Удалить тренировку за '+dateLabel(w.date))
  );
  actions.append(btn('Редактировать',()=>editWorkout(w),'secondary'),btn('Повторить тренировку',()=>repeatWorkout(w),'secondary'),more,secondary);
  body.append(actions);
  card.append(head,body);root.append(card);
 }
}
function makeFreshDraft(source){
 const copy=clone(source),groupIds=new Map(),exerciseIds=new Map();
 for(const group of copy.groups||[]){const old=group.id;group.id=uid();groupIds.set(old,group.id);if(group.rounds){group.plannedRounds=group.rounds;delete group.rounds}if(group.result){group.result.id=uid();group.result.pending=true}(group.roundResults||[]).forEach(round=>{round.id=uid();round.pending=true})}
 for(const section of copy.sections)for(const exercise of section.exercises){const old=exercise.id;exercise.id=uid();exerciseIds.set(old,exercise.id);if(exercise.groupId)exercise.groupId=groupIds.get(exercise.groupId);if(!exercise.records.length&&exercise.note.trim())exercise.records.push({id:uid(),note:exercise.note,pending:true});exercise.records.forEach(record=>{record.id=uid();delete record.attempts;record.pending=true})}
 for(const group of copy.groups||[])if(group.order)group.order=group.order.map(id=>exerciseIds.get(id)).filter(Boolean);
 copy.order=flowItems(source).map(item=>item.type==='group'?'g:'+groupIds.get(item.group.id):'e:'+exerciseIds.get(item.exercise.id));
 delete copy.legacyLayout;delete copy.legacyBlockLayout;delete copy.sectionTiming;for(const section of copy.sections)for(const e of section.exercises)delete e.rpe;copy.date=model.today();copy.note='';delete copy.id;delete copy.completedAt;delete copy.sessionRpe;delete copy.sectionRpe;
 return model.validate(copy,false,true);
}
async function repeatWorkout(workout){
 if(!ready||busy)return;
 if(editingWorkoutId){toast('Сначала сохрани или отмени редактирование истории.');return}
 if(!empty(draft)&&!confirm('Заменить текущий черновик копией тренировки за '+dateLabel(workout.date)+'? Сначала экспортируй JSON, если хочешь сохранить черновик.'))return;
 let next;try{next=makeFreshDraft(workout)}catch(error){toast(error.message);return}
 setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;renderToday();switchView('today');storageOK();toast('Тренировка скопирована в черновик.')}catch(error){storageError(error);toast('Не удалось повторить тренировку.')}finally{setBusy(false)}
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
 setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;$('#templates-dialog').close();renderToday();switchView('today');storageOK();toast('Шаблон открыт в новом черновике.')}catch(error){storageError(error);toast('Не удалось открыть шаблон.')}finally{setBusy(false)}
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
 try{await enqueue(()=>db.deleteWorkout(workout.id));history=history.filter(w=>w.id!==workout.id);renderHistory();renderStats();toast('Тренировка удалена.')}catch(error){storageError(error);toast('Не удалось удалить тренировку.')}finally{setBusy(false)}
}
function editWorkout(workout){
 if(!ready||busy)return;
 if(editingWorkoutId===workout.id){switchView('today');return}
 if(editingWorkoutId&&!confirm('Отменить текущее редактирование и открыть другую тренировку?'))return;
 if(!editingWorkoutId)editingOriginalDraft=clone(draft);editingWorkoutId=workout.id;editingBase=clone(workout);draft=clone(workout);saveDraft();renderToday();switchView('today');$('#save-state').textContent='Редактирование истории';toast('Редактируй и нажми «Сохранить изменения». Черновик сохранён отдельно.')
}
async function cancelWorkoutEdit(){
 if(!ready||busy||!editingWorkoutId||writeBlocked)return;
 setBusy(true);
 try{await enqueue(()=>db.editing(null));draft=editingOriginalDraft?clone(editingOriginalDraft):model.empty();editingWorkoutId=undefined;editingOriginalDraft=undefined;editingBase=undefined;renderToday();storageOK();toast('Изменения в истории отменены.')}catch(error){storageError(error)}finally{setBusy(false)}
}
const blockColors=Object.fromEntries(sections.map(section=>[section.id,'var(--'+section.number.toLowerCase()+'-main)']));
const chartsSeen=new WeakSet();
function labAxis(values,adaptive,timeScale,integer){
 const peak=Math.max(...values),low=Math.min(...values);
 // Leave a meaningful amount of vertical space around small changes.
 const margin=peak*.12;
 const start=adaptive&&low>margin?low-margin:0;
 const limit=peak+margin||1;
 const target=Math.max((limit-start)/4,integer?1:0);
 const magnitude=10**Math.floor(Math.log10(target));
 const steps=timeScale&&target>=5&&target<=300?[5,10,15,20,30,60,90,120,180,240,300]:[1,2,2.5,5,10].map(n=>n*magnitude).filter(n=>!integer||Number.isInteger(n));
 const step=steps.find(n=>n>=target)??steps.at(-1);
 const first=Math.floor(start/step),last=Math.ceil(limit/step);
 return Array.from({length:last-first+1},(_,i)=>(first+i)*step);
}
function chart(root,series,type='line',{lab=false,adaptive=false,axisLabel=fmt,timeScale=false,integer=false}={}){
 root.replaceChildren();
 const points=series.flatMap(item=>item.points);
 const isPoint=point=>Number.isFinite(point.value);
 const values=points.filter(isPoint).map(point=>point.value);
 if(!values.length){
  root.append(el('p','Нет данных за выбранный период.','chart-caption chart-empty'));
  return;
 }
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 const W=440,H=lab?245:218,pad=lab?57:49,right=lab?18:pad,top=lab?14:pad,bottom=H-(lab?26:pad);
 const max=Math.max(...values)||1;
 const ticks=lab?labAxis(values,adaptive,timeScale,integer):Array.from({length:5},(_,i)=>max*i/4);
 const min=ticks[0],ceiling=ticks.at(-1),plotWidth=W-pad-right;
 const dates=[...new Set(points.map(point=>point.date))].sort();
 const x=i=>pad+(dates.length===1?plotWidth/2:
  (Date.parse(dates[i])-Date.parse(dates[0]))/(Date.parse(dates.at(-1))-Date.parse(dates[0]))*plotWidth);
 const y=value=>bottom-(value-min)/(ceiling-min)*(bottom-top);
 svg.setAttribute('viewBox','0 0 '+W+' '+H);
 if(!chartsSeen.has(root)&&(!lab||!root.closest('[hidden]'))){
  svg.setAttribute('class','chart-enter');chartsSeen.add(root)
 }
 svg.setAttribute('role','group');
 svg.setAttribute('aria-label','График результатов');
 const add=(tag,attrs)=>{
  const node=document.createElementNS(ns,tag);
  Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
  svg.append(node);
  return node;
 };
 for(const value of ticks){
  const yy=y(value);
  add('line',{x1:pad,x2:W-right,y1:yy,y2:yy,stroke:'var(--line)'});
  add('text',{x:pad-7,y:yy+4,'text-anchor':'end','font-size':13,fill:'var(--muted)'}).textContent=axisLabel(value);
 }
 const shade=lab&&type==='line'&&series.length===1&&min===0;
 if(shade){
  const definitions=add('defs',{});
  const gradient=add('linearGradient',{id:'lab-chart-fill',x1:'0%',x2:'0%',y1:'0%',y2:'100%'});
  definitions.append(gradient);
  for(const [offset,opacity] of [['0%',.19],['100%',0]]){
   gradient.append(add('stop',{offset,'stop-color':series[0].color,'stop-opacity':opacity}));
  }
 }
 if(type==='line')for(const item of series){
  let segment=[];
  const flush=()=>{
   if(segment.length>1){
    if(shade)add('polygon',{points:[segment[0][0]+','+bottom,...segment,segment.at(-1)[0]+','+bottom].join(' '),
     fill:'url(#lab-chart-fill)','aria-hidden':true,'pointer-events':'none'});
    add('polyline',{points:segment.join(' '),fill:'none',stroke:item.color,
     'stroke-width':2.5,'stroke-linecap':'round','stroke-linejoin':'round',...(item.dash?{'stroke-dasharray':item.dash}:{})});
   }
   segment=[];
  };
  for(const point of item.points){
   if(isPoint(point))segment.push([x(dates.indexOf(point.date)),y(point.value)]);
   else flush();
  }
  flush();
 }
 const caption=el('p',lab?'':'Выбери точку графика, чтобы увидеть день и значение.','chart-caption chart-readout');
 caption.setAttribute('role','status');
 const markers=[];
 for(const item of series)for(const point of item.points){
  if(!isPoint(point))continue;
  const xx=x(dates.indexOf(point.date)),yy=y(point.value);
  const width=Math.min(38,plotWidth/dates.length*.6);
  const marker=type==='bar'
   ?add('rect',{x:xx-width/2,y:yy,width,height:Math.max(1,bottom-yy),fill:item.color,rx:3})
   :add('circle',{cx:xx,cy:yy,r:4.5,fill:item.color});
  marker.setAttribute('class','chart-point');
  marker.setAttribute('role','button');
  marker.setAttribute('tabindex','-1');
  marker.dataset.date=point.date;
  const title=document.createElementNS(ns,'title');
  title.textContent=item.title+' · '+point.date+': '+(point.detail||fmt(point.value));
  marker.append(title);
  const label=other=>other.detail||(fmt(other.value)+(item.unit?' '+item.unit:''));
  marker.setAttribute('aria-label',dateLabel(point.date)+' · '+item.title+': '+label(point));
  const select=()=>{
   for(const node of markers)node.setAttribute('tabindex',node===marker?'0':'-1');
   svg.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
   marker.setAttribute('aria-pressed','true');
   const daily=series.flatMap(row=>row.points.filter(other=>other.date===point.date&&isPoint(other))
    .map(other=>(lab&&series.length===1?'':row.title+': ')+(other.detail||(fmt(other.value)+(row.unit?' '+row.unit:'')))));
   caption.textContent=dateLabel(point.date)+' · '+daily.join(' · ');
  };
  marker.setAttribute('aria-pressed','false');
  marker.onclick=select;
  marker.onfocus=select;
  marker.onkeydown=event=>{
   if(['Enter',' '].includes(event.key)){event.preventDefault();select();return}
   const direction=event.key==='ArrowRight'||event.key==='ArrowDown'?1:event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:0;
   if(direction){
    event.preventDefault();
    markers[(markers.indexOf(marker)+direction+markers.length)%markers.length].focus();
   }
  };
  markers.push(marker);
 }
 markers.sort((a,b)=>a.dataset.date.localeCompare(b.dataset.date));
 if(lab)markers.at(-1)?.onclick();
 else markers[0]?.setAttribute('tabindex','0');
 for(const i of [...new Set([0,Math.floor((dates.length-1)/2),dates.length-1])]){
  if(lab&&i>0&&i<dates.length-1&&Math.min(x(i)-x(0),x(dates.length-1)-x(i))<44)continue;
  add('text',{x:x(i),y:H-(lab?8:11),'text-anchor':'middle','font-size':13,fill:'var(--muted)'}).textContent=dates[i].slice(8)+'.'+dates[i].slice(5,7);
 }
 root.append(svg,caption);
}
function renderStats(){
 renderExerciseFrequency();
 renderMovementPatterns();
 const grid=$('#activity-grid'), detail=$('#activity-date');
 grid.replaceChildren();
 detail.textContent='Выбери день, чтобы увидеть число тренировок.';
 const counts=new Map();
 const lastDate=model.today();
 const {recent,previous:previousCount}=Hybrid.simpleStats.activity(history,lastDate);
 $('#activity-recent').textContent=recent+' '+plural(recent,['тренировка','тренировки','тренировок'])+
  ' за 4 недели · '+previousCount+' за предыдущие 4 недели';
 const end=new Date(lastDate+'T12:00:00Z'), start=new Date(end);
 const days=365;
 start.setUTCDate(start.getUTCDate()-days+1);
 const firstGridDate=start.toISOString().slice(0,10);
 let firstWorkoutDate=null, total=0;
 for(const workout of history){
  if(workout.date>lastDate)continue;
  total++;
  if(!firstWorkoutDate||workout.date<firstWorkoutDate)firstWorkoutDate=workout.date;
  if(workout.date>=firstGridDate)counts.set(workout.date,(counts.get(workout.date)||0)+1);
 }
 const firstWeekday=(start.getUTCDay()+6)%7;
 for(let i=0;i<firstWeekday;i++){
  const spacer=el('span');
  spacer.setAttribute('aria-hidden','true');
  grid.append(spacer);
 }
 const cells=[];
 for(const day=new Date(start);day<=end;day.setUTCDate(day.getUTCDate()+1)){
  const date=day.toISOString().slice(0,10), count=counts.get(date)||0;
  const label=dateLabel(date)+' · '+count+' '+plural(count,['тренировка','тренировки','тренировок']);
  const cell=btn('',()=>{
   detail.textContent=label;
   grid.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
   cell.setAttribute('aria-pressed','true');
   grid.querySelector('[tabindex="0"]')?.setAttribute('tabindex','-1');
   cell.tabIndex=0;
  },'activity-cell level-'+Math.min(count,4),label);
  cell.title=label;
  cell.setAttribute('aria-pressed','false');
  cell.dataset.date=date;
  cell.tabIndex=date===lastDate?0:-1;
  cells.push(cell);
  grid.append(cell);
 }
 grid.onkeydown=event=>{
  const index=cells.indexOf(event.target);
  if(index<0)return;
  const offset={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[event.key];
  const next=event.key==='Home'?0:event.key==='End'?cells.length-1:
   offset===undefined?null:Math.max(0,Math.min(cells.length-1,index+offset));
  if(next===null)return;
  event.preventDefault();
  cells[next].click();
  cells[next].focus({preventScroll:true});
  cells[next].scrollIntoView({block:'nearest',inline:'nearest'});
 };
 const average=$('#activity-average');
 if(firstWorkoutDate){
  const elapsedDays=(end-new Date(firstWorkoutDate+'T12:00:00Z'))/86400000+1;
  const weekly=total*7/elapsedDays, formatted=fmt(weekly);
  const unit=formatted.includes(',')?'тренировки':plural(Number(formatted.replace(/\s/g,'')),['тренировка','тренировки','тренировок']);
  average.textContent='С '+dateLabel(firstWorkoutDate)+' в среднем '+formatted+' '+unit+' в неделю';
 }else{
  average.textContent='Среднее появится после первой тренировки.';
 }
 scrollActivityToToday();
 renderStatsPicker();const workout=$('#stats-workout'),previous=workout.value;workout.replaceChildren(new Option('Все тренировки',''));sorted().forEach(w=>workout.add(new Option(dateLabel(w.date)+' · '+new Date(w.completedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),w.id)));workout.value=history.some(w=>w.id===previous)?previous:'';renderWorkoutStats();renderTimeStats();
}
function scrollActivityToToday(){
 const scroll=$('#activity-grid').parentElement;
 scroll.scrollLeft=scroll.scrollWidth;
}
$('#stats-activity-panel').addEventListener('toggle',event=>{
 if(event.currentTarget.open)scrollActivityToToday();
});
function exerciseStatsHistory(){
 if(!statsBlock)return history;
 return history.map(workout=>({...workout,sections:workout.sections.map(section=>({
  ...section,exercises:section.exercises.filter(exercise=>historyBlockId(workout,section.id,exercise)===statsBlock)
 }))}));
}
function renderStatsPicker(){
 const select=$('#stats-exercise'),previous=select.value;
 $('#lab-block-name').textContent=sections.find(section=>section.id===statsBlock)?.title||'Все блоки';
 for(const button of $('#lab-blocks').children)button.setAttribute('aria-pressed',String(button.dataset.labBlock===statsBlock));
 const query=$('#stats-search').value.toLocaleLowerCase('ru').trim();
 const available=new Map();
 for(const workout of exerciseStatsHistory())for(const section of workout.sections)for(const exercise of section.exercises){
  if(workout.date<=model.today()&&exercise.records.some(model.isActual))available.set(exercise.exerciseId,exercise.name);
 }
 select.replaceChildren(new Option('Выбери упражнение',''));
 for(const [id,name] of [...available].sort((a,b)=>a[1].localeCompare(b[1],'ru'))){
  if(name.toLocaleLowerCase('ru').includes(query))select.add(new Option(name,id));
 }
 select.value=previous&&[...select.options].some(option=>option.value===previous)?previous:(select.options[1]?.value||'');
 renderExerciseOptions();
}
function patternLoad({exercise,record,date}){
 const parts=[];
 const has=key=>record[key]!=null&&record[key]!=='';
 if(has('weightKg')){
  const basis=exercise.recording?Hybrid.recording.weightLabel(exercise.recording).replace(', кг','').toLowerCase():basisNames[record.weightBasis];
  if(basis)parts.push(basis+' '+fmt(record.weightKg)+' кг');
 }
 if(has('addedWeightKg'))parts.push('доп. вес '+fmt(record.addedWeightKg)+' кг');
 if(has('reps'))parts.push(fmt(record.reps)+' повт.');
 if(has('distanceM'))parts.push(fmt(record.distanceM)+' м');
 if(has('durationSec'))parts.push(model.formatDuration(record.durationSec));
 if(has('rounds'))parts.push(fmt(record.rounds)+' кр.');
 return parts.length?['Последняя запись с нагрузкой',dateLabel(date),exercise.variant,...parts].filter(Boolean).join(' · '):'';
}
function renderMovementPatterns(){
 const end=model.today(),from=new Date(end+'T00:00:00Z');
 from.setUTCDate(from.getUTCDate()-27);
 const analysis=Hybrid.coach.analyze(history,allProfiles(),{start:from.toISOString().slice(0,10),end});
 const root=$('#movement-patterns');
 root.replaceChildren();
 const keys=new Set(['rotation','antiRotation','antiLateralFlexion',...analysis.patternDetails.keys()]);
 for(const key of keys){
  const detail=analysis.patternDetails.get(key),row=el('details','','movement-pattern');
  const summary=el('summary'),title=el('strong',Hybrid.traitLabels.patterns[key]);
  const sessions=analysis.patterns[key]||0,sets=detail?.sets||0;
  summary.append(title,el('span',sessions+' '+plural(sessions,['тренировка','тренировки','тренировок'])+
   ' · '+sets+' '+plural(sets,['подход','подхода','подходов']),'pattern-metrics'));
  summary.append(el('small',detail?'Последнее выполнение · '+dateLabel(detail.lastDate):'Нет записей за период'));
  row.append(summary);
  if(detail){
   const list=el('ul','','pattern-exercises');
   for(const item of detail.exercises.values()){
    const entry=el('li');
    entry.append(el('strong',item.name),el('span',item.sets+' '+plural(item.sets,['подход','подхода','подходов'])));
    const load=item.sample&&patternLoad(item.sample);
    if(load)entry.append(el('small',load));
    list.append(entry);
   }
   row.append(list);
  }else row.append(el('p','За последние 28 дней нет фактических подходов.','chart-caption'));
  root.append(row);
 }
}
function renderExerciseFrequency(){
 const root=$('#exercise-frequency');
 const frequency=Hybrid.simpleStats.frequency(history);
 root.replaceChildren();
 for(const section of sections){
  const main=new Set(Hybrid.personalLibrary[section.id]?.main||[]);
  if(!main.size)continue;
  const group=el('section','','frequency-group');
  group.style.setProperty('--frequency-color',blockColors[section.id]);
  group.dataset.section=section.id;
  const list=el('ul','','exercise-frequency-list');
  for(const [id,name] of section.exercises){
   if(!main.has(id))continue;
   const item=frequency.get(id),count=item?.count28??0;
   let last='Нет записей';
   if(item){
    const {daysAgo}=item;
    const age=daysAgo===0?'сегодня':daysAgo===1?'вчера':
     daysAgo+' '+plural(daysAgo,['день','дня','дней'])+' назад';
    last=dateLabel(item.lastDate)+' · '+age;
   }
   const openExercise=()=>{
    $('#stats-search').value='';
    statsBlock=section.id;
    renderStatsPicker();
    if(![...$('#stats-exercise').options].some(option=>option.value===id)){
     statsBlock='';
     renderStatsPicker();
    }
    $('#stats-exercise').value=id;
    renderExerciseOptions();
    $('#stats-exercises-panel').open=true;
    $('#stats-exercise').focus();
   };
   const entry=el('li');
   const row=item?btn('',openExercise,'frequency-row'):el('div','','frequency-row');
   const exercise=el('span','','frequency-exercise');
   exercise.append(el('strong',name),el('span',last,'frequency-last'));
   const result=el('span',String(count),'frequency-count');
   result.dataset.zero=String(count===0);
   result.setAttribute('aria-label',count+' '+plural(count,['тренировка','тренировки','тренировок'])+' за 4 недели');
   row.append(exercise,result);
   entry.append(row);
   list.append(entry);
  }
  group.append(el('h3',section.title),list);
  root.append(group);
 }
}
function renderExerciseComparison(id,rows,key,block){
 const root=$('#exercise-comparison');
 root.replaceChildren();
 if(!id||!rows.length)return;
 const setText=set=>{
  const reps=fmt(set.reps)+' повт.';
  if(set.weighted)return fmt(set.weight)+' кг × '+reps;
  return set.weight?'+'+fmt(set.weight)+' кг × '+reps:reps+' со своим весом';
 };
 function show(points,describe,compare){
  const first=points[0],last=points.at(-1);
  if(!first)return;
  if(first!==last)root.append(el('p',dateLabel(first.date)+' · '+describe(first)));
  root.append(el('p',dateLabel(last.date)+' · '+describe(last)));
  if(first===last||!compare)return;
  const delta=compare(first,last);
  const labels={1:'Результат вырос',0:'Результат без изменений','-1':'Результат снизился'};
  if(delta!==null)root.prepend(el('strong',labels[delta]));
 }
 const sets=rows.filter(row=>row.set);
 if(sets.length){
  show(sets,row=>setText(row.set)+[row.set.variant,row.set.label].filter(Boolean).map(text=>' · '+text).join(''),
   (first,last)=>Hybrid.simpleStats.compareSets(first.set,last.set));
 }else if(id==='run'){
  show(rows.filter(row=>row.run),row=>fmt(row.run.meters/1000)+' км · '+model.formatDuration(row.run.seconds)+' · '+metricDisplay('pace',row.metrics.pace,true));
 }else if(Hybrid.attemptExerciseIds.includes(id)){
  show(rows.filter(row=>row.metrics.totalAttempts),row=>{
   const max=row.metrics.weightKgMax;
   return (max===undefined?'':fmt(max)+' кг · ')+row.metrics.successfulAttempts+'/'+row.metrics.totalAttempts+' удачных';
  });
 }else if(id==='farmer'||id==='suitcase-carry'){
  const carries=rows.filter(row=>row.carry);
  if(carries.length)show(carries,row=>fmt(row.carry.weightKg)+' кг · '+fmt(row.carry.distanceM)+' м · '+Hybrid.recording.basisLabel(row.carry._basis));
  else if(key)show(rows.filter(row=>row.metrics[key]!=null),row=>metricNames[key]+' · '+metricDisplay(key,row.metrics[key],true,block));
 }else if(key&&key!=='attemptOutcomes'){
  show(rows.filter(row=>row.metrics[key]!=null),row=>metricNames[key]+' · '+metricDisplay(key,row.metrics[key],true,block));
 }
}
function renderExerciseOptions(){
 const exercise=$('#stats-exercise');
 $('#lab-exercise-name').textContent=exercise.selectedOptions[0]?.textContent||'Выбери упражнение';
 const id=exercise.value,variants=new Set(),bases=new Set(),weights=new Set();
 const scoped=exerciseStatsHistory();
 for(const w of scoped){
  if(w.date>model.today())continue;
  for(const e of matches(w,id)){
   const records=e.records.filter(model.isActual);
   if(!records.length)continue;
   variants.add(e.variant||'');
   for(const r of records)if(r.weightKg!=null&&r.weightKg!==''){
    bases.add(Hybrid.recording.key(e,r));
    if(id==='farmer')weights.add(Number(r.weightKg));
   }
  }
 }
 for(const [selector,values,label] of [['#stats-variant',variants,'Все варианты'],['#stats-basis',bases,'Все способы веса']]){
  const select=$(selector),old=select.value,all=new Option(label,'all');
  all.disabled=values.size>1;
  select.replaceChildren(all);
  const list=[...values].sort();
  for(const v of list)select.add(new Option(selector==='#stats-basis'?Hybrid.recording.basisLabel(v):v||'Без отметки',v));
  select.value=values.size>1?(old!=='all'&&values.has(old)?old:list[0]):'all';
  select.parentElement.hidden=values.size<2;
 }
 const weight=$('#stats-weight'),previous=weight.value;
 weight.replaceChildren(new Option('Любой вес','all'));
 [...weights].sort((a,b)=>a-b).forEach(value=>weight.add(new Option(fmt(value)+' кг',String(value))));
 weight.value=[...weight.options].some(option=>option.value===previous)?previous:'all';
 $('#stats-weight-label').hidden=id!=='farmer'||!weights.size;
 renderExerciseStats();
}
const statsUnits={
 weightKgMax:'кг',successfulWeightKgMax:'кг',addedWeightKgMax:'кг',
 repsSum:'повт.',repsMax:'повт.',repsMin:'повт.',distanceMMax:'м',speed:'км/ч',
 volume:'кг·повт.',carryVolume:'кг·м',setsCount:'подх.',successRate:'%'
};
const dailyExtremes=new Set(['weightKgMax','successfulWeightKgMax','addedWeightKgMax','distanceMMax','repsMax','repsMin']);
const adaptiveMetrics=new Set([...dailyExtremes,'pace','speed','durationSecSum']);
const countMetrics=new Set(['repsSum','repsMax','repsMin','setsCount','roundsSum','successfulAttempts','failedAttempts','totalAttempts']);
function metricPlotValue(key,value,block){
 if(value==null)return null;
 if(key==='pace')return value*60;
 if(block==='endurance'&&(key==='distanceMSum'||key==='distanceMMax'))return value/1000;
 return value;
}
function metricUnit(key,block){
 if(key==='pace')return 'мин/км';
 if(key==='distanceMSum'||key==='distanceMMax')return block==='endurance'?'км':'м';
 return statsUnits[key]||'';
}
function metricDisplay(key,value,precise=false,block){
 if(key==='durationSecSum')return model.formatDuration(value);
 if(key==='pace')return model.formatDuration(Math.round(value*60))+' мин/км';
 const display=metricPlotValue(key,value,block);
 const unit=metricUnit(key,block);
 const number=precise?display.toLocaleString('ru-RU',{maximumFractionDigits:20}):fmt(display);
 return number+(unit?' '+unit:'');
}
function metricChange(key,rows,last,block,basis){
 const comparable=row=>{
  const value=row.metrics[key];
  if(value==null)return false;
  if(key==='pace'||key==='speed')return Boolean(row.run);
  if(key==='durationSecSum'&&block==='endurance'){
   return Boolean(row.run&&last.run&&row.run.meters===last.run.meters&&row.run.seconds===value);
  }
  if(key==='weightKgMax'&&block==='skill')return basis;
  if(key==='weightKgMax'&&block==='capacity')return basis&&row.carry?._basis===basis;
  if(key==='weightKgMax'||key==='addedWeightKgMax'){
   return Boolean(last.set&&row.set&&row.set.weighted===last.set.weighted&&
    row.set.weight===value&&row.set.context===last.set.context&&
    (key==='addedWeightKgMax'?!row.set.weighted:basis&&row.set.weighted));
  }
  return false;
 };
 if(!comparable(last))return '';
 const first=rows.find(comparable);
 if(!first||first===last)return '';
 const difference=last.metrics[key]-first.metrics[key];
 if(difference===0)return 'Без изменений к первому замеру';
 const displayResolution=key==='pace'?1/60:key==='durationSecSum'?0.001:0.01;
 if(Math.abs(difference)<displayResolution/2)return '';
 return (difference<0?'−':'+')+metricDisplay(key,Math.abs(difference),false,block)+' к первому замеру';
}
function renderExerciseStats(){
 const id=$('#stats-exercise').value,root=$('#stats-graph'),metric=$('#stats-metric');
 const basisSelect=$('#stats-basis'),variantSelect=$('#stats-variant');
 const basis=basisSelect.value,variant=variantSelect.value;
 let block=statsBlock||sections.find(section=>section.exercises.some(([key])=>key===id))?.id||'';
 if(id&&!block){
  for(const workout of sorted()){
   const section=workout.sections.find(item=>item.exercises.some(exercise=>exercise.exerciseId===id));
   if(section)block=historyBlockId(workout,section.id,section.exercises.find(exercise=>exercise.exerciseId===id))||'';
   if(block)break;
  }
 }
 const view=$('#stats-view'),hero=$('#exercise-key'),cards=$('#exercise-metrics'),caption=$('#exercise-unit');
 const scoped=exerciseStatsHistory();
 const rows=Hybrid.simpleStats.exercise(scoped,id,{
  period:statsPeriod,variant,basis,weight:id==='farmer'?$('#stats-weight').value:'all'
 });
 view.dataset.section=block;
 const contexts=$('#exercise-context');
 const contextOption=select=>select.value!=='all'?select.selectedOptions[0]:select.options.length===2?select.options[1]:null;
 const variantOption=contextOption(variantSelect),basisOption=contextOption(basisSelect);
 contexts.textContent=[variantOption?.value?variantOption.textContent:'',basisOption?.textContent]
  .filter(Boolean).join(' · ');
 contexts.hidden=!contexts.textContent;
 const available=new Set(rows.flatMap(row=>Object.keys(row.metrics))),old=metric.value;
 if(available.has('totalAttempts'))available.add('attemptOutcomes');
 metric.replaceChildren();
 for(const [key,title] of Object.entries(metricNames))if(available.has(key)){
  metric.add(new Option(key==='weightKgMax'&&Hybrid.attemptExerciseIds.includes(id)?'Максимальный успешный вес':title,key));
 }
 const preferences=block==='capacity'?['carryVolume','weightKgMax','distanceMSum']:
  block==='anaerobic'?['repsSum','durationSecSum']:
  block==='endurance'?['pace','durationSecSum','distanceMSum']:
  ['weightKgMax','addedWeightKgMax','attemptOutcomes','repsSum'];
 const fallback=[...preferences,'setsCount'].find(key=>available.has(key))||metric.options[0]?.value||'';
 metric.value=statsExerciseId===id&&available.has(old)?old:fallback;
 statsExerciseId=id;
 metric.disabled=!available.size;
 if(!metric.options.length)metric.add(new Option(id?'Нет данных за период':'Выбери упражнение',''));
 const key=metric.value;
 $('#lab-metric-name').textContent=available.size?'Показатель':metric.selectedOptions[0]?.textContent||'';
 renderExerciseComparison(id,rows,key,block);
 cards.replaceChildren();hero.replaceChildren();caption.textContent='';
 hero.hidden=!id||!available.size;
 $('#chart-type').disabled=key==='attemptOutcomes';
 if(!id){root.replaceChildren(el('p','Выбери упражнение из истории.','chart-caption chart-empty'));return}
 const totals=rows.reduce((sum,row)=>({
  successful:sum.successful+(row.metrics.successfulAttempts||0),failed:sum.failed+(row.metrics.failedAttempts||0)
 }),{successful:0,failed:0});
 const color='var(--tile-main,var(--f-main))',contrast='var(--tile-sub,var(--f-sub))';
 if(key==='attemptOutcomes'){
  $('#chart-type').value='line';
  chart(root,[
   {title:'Удачные',color,unit:'подх.',points:rows.map(row=>({date:row.date,value:row.metrics.successfulAttempts??null}))},
   {title:'Неудачные',color:contrast,unit:'подх.',dash:'6 4',points:rows.map(row=>({date:row.date,value:row.metrics.failedAttempts??null}))}
  ],'line',{lab:true,integer:true});
  const legend=el('div','','attempt-legend');
  legend.append(el('span','● Удачные','success'),el('span','┄ Неудачные','failure'));
  root.prepend(legend);
  hero.append(el('span','Удачные / неудачные за период'),el('strong',totals.successful+' / '+totals.failed));
 }else{
  const title=metric.selectedOptions[0]?.textContent||'';
  const type=$('#chart-type').value,timeScale=key==='durationSecSum'||key==='pace';
  chart(root,[{title,color,points:rows.map(row=>({
   date:row.date,value:metricPlotValue(key,row.metrics[key],block),
   detail:row.metrics[key]==null?'':metricDisplay(key,row.metrics[key],true,block)
  }))}],type,{lab:true,adaptive:type==='line'&&adaptiveMetrics.has(key),
   axisLabel:timeScale?model.formatDuration:fmt,timeScale,integer:countMetrics.has(key)});
  const last=rows.findLast(row=>row.metrics[key]!=null);
  if(last){
   const formatted=metricDisplay(key,last.metrics[key],false,block);
   const unit=metricUnit(key,block),value=el('strong',unit?formatted.slice(0,-unit.length):formatted);
   if(unit)value.append(el('small',unit,'metric-unit'));
   hero.append(el('span',title),value);
   const change=metricChange(key,rows,last,block,basisOption?.value);
   if(change)hero.append(el('span',change,'metric-change'));
  }
 }
 for(const option of metric.options){
  const other=option.value;
  if(!other||other===key)continue;
  const last=rows.findLast(row=>row.metrics[other]!=null);
  const value=other==='attemptOutcomes'?totals.successful+' / '+totals.failed:last?metricDisplay(other,last.metrics[other],false,block):'';
  if(!value)continue;
  const card=btn('',()=>{
   metric.value=other;renderExerciseStats();
   cards.querySelector('[data-metric="'+key+'"]')?.focus({preventScroll:true});
  },'metric-card');
  card.dataset.metric=other;
  const date=last?new Date(last.date+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):'';
  const scope=last?(dailyExtremes.has(other)?'Последний замер':other==='pace'||other==='speed'?'Среднее за день':'За день')+' · '+date:'За период';
  card.append(el('span',option.textContent),el('strong',value),el('small',scope));
  cards.append(card);
 }
 const total=totals.successful+totals.failed;
 caption.textContent=total?'Удачные '+totals.successful+' · неудачные '+totals.failed+' · успешность '+fmt(totals.successful/total*100)+'%':'';
}
function renderWorkoutStats(){
 const root=$('#workout-stats');root.replaceChildren();
 const selected=$('#stats-workout').value;
 const period=$('#workout-period').value;
 $('#workout-period').disabled=!!selected;
 const workouts=selected?history.filter(workout=>workout.id===selected):Hybrid.simpleStats.inRange(history,period);
 if(!workouts.length){root.append(el('p','Пока нет сохранённых тренировок.','muted'));return}
 const times=sections.map(section=>{
  let count=0,total=0,measured=0;
  for(const workout of workouts){
   const seconds=Hybrid.timing.statTotal(workout,section.id);
   if(seconds!==null){total+=seconds;measured++}
   const performed=workout.sections.some(source=>source.exercises.some(exercise=>
    blockId(source.id,exercise.exerciseId)===section.id&&exercise.records.some(model.isActual)));
   if(performed||seconds>0)count++;
  }
  return {section,count,value:measured?total:null};
 });
 const known=times.filter(item=>item.value!==null),sum=known.reduce((total,item)=>total+item.value,0);
 if(!selected){
  const measured=workouts.filter(workout=>sections.some(section=>Hybrid.timing.statTotal(workout,section.id)!==null)).length;
  root.append(el('p','Тренировок: '+workouts.length+' · с записанным временем: '+measured+(known.length?' · всего '+model.formatDuration(sum):''),'chart-caption'));
 }

 if(sum>0){let angle=0;const stops=known.map(t=>{const start=angle;angle+=t.value/sum*360;return blockColors[t.section.id]+' '+start+'deg '+angle+'deg'}),pie=el('div','','time-pie');pie.style.background='conic-gradient('+stops.join(',')+')';pie.setAttribute('role','img');pie.setAttribute('aria-label','Время по блокам: '+known.map(t=>t.section.title+' '+model.formatDuration(t.value)).join(', '));root.append(pie)}else root.append(el('p',known.length?'Записано 0:00.':'Время блоков не записано.','muted'));
 const legend=el('div','','time-legend');for(const {section:s,value,count} of times){const row=el('div','','time-legend-row');row.style.setProperty('--block-color',blockColors[s.id]);row.append(el('strong',s.title),el('span',(value===null?'Нет времени':model.formatDuration(value))+' · '+count+' '+plural(count,['тренировка','тренировки','тренировок'])));legend.append(row)}root.append(legend);if(known.length<sections.length)root.append(el('p','Секторы показывают только записанное время. Пропуски не считаются нулём.','chart-caption'));

}
function renderTimeStats(){const series=Hybrid.simpleStats.timeSeries(history,$('#time-period').value);chart($('#time-graph'),series.map(s=>({...s,color:blockColors[s.id],unit:'мин'})));const legend=$('#time-legend');legend.replaceChildren();series.forEach(s=>{const item=el('span',s.title);item.style.setProperty('--block-color',blockColors[s.id]);legend.append(item)});if(history.some(w=>w.legacyLayout||w.sectionTiming?.strength))legend.append(el('p','Прежние общие таймеры силы и смешанной работоспособности сохранены в истории и не включены в новые блоки.','chart-caption'))}
function switchView(name){document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!==name+'-view');document.querySelectorAll('[data-view]').forEach(b=>{const active=b.dataset.view===name;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});if(name==='history')renderHistory();if(name==='stats')renderStats();if(name==='data'){renderTemplates();renderLibrarySettings()};updateTrainingDock();syncEntryViewport();window.scrollTo(0,0)}
function validateDefinition(d){
 if(!d||typeof d.id!=='string'||!d.id||d.id.length>150||typeof d.name!=='string'||!d.name.trim()||d.name.length>100||!Array.isArray(d.fields)||d.fields.some(k=>!keys.includes(k))||!['m','km'].includes(d.distanceUnit)||typeof d.volumeEnabled!=='boolean'||(d.bodyweight!==undefined&&typeof d.bodyweight!=='boolean')||(d.favorite!==undefined&&typeof d.favorite!=='boolean'))throw Error('Некорректная настройка упражнения.');
 const equipment=d.equipment??Hybrid.equipment[d.id]??'',allowed=new Set(Hybrid.equipmentLabels.map(([key])=>key));
 if(equipment!==''&&!allowed.has(equipment)||equipment==='all'||(d.variants!==undefined&&(!Array.isArray(d.variants)||d.variants.length>50||d.variants.some(value=>typeof value!=='string'||!value.trim()||value.length>100))))throw Error('Некорректные варианты или инвентарь упражнения.');
 if(d.progressChoices!==undefined&&(!d.progressChoices||typeof d.progressChoices!=='object'||Array.isArray(d.progressChoices)||Object.entries(d.progressChoices).some(([key,value])=>!sectionDefinition(key)||typeof value!=='string'||value.length>500000)))throw Error('Некорректный выбор показателей.');
 if(d.favoriteSections!==undefined&&(!Array.isArray(d.favoriteSections)||d.favoriteSections.some(id=>!sectionDefinition(id))))throw Error('Некорректное избранное по направлениям.');
 if(d.status!==undefined&&!['main','additional','hidden'].includes(d.status))throw Error('Некорректная видимость упражнения.');if(d.excluded!==undefined&&typeof d.excluded!=='boolean')throw Error('Некорректное исключение упражнения.');if(d.sectionId!=null&&!sectionDefinition(d.sectionId))throw Error('Некорректный блок упражнения.');
 return{...(d.recording!==undefined?{recording:Hybrid.recording.validate(d.recording)}:{}),...(d.defaultVariant!==undefined?{defaultVariant:typeof d.defaultVariant==='string'&&d.defaultVariant.length<=100?d.defaultVariant:(()=>{throw Error('Некорректный вариант упражнения.')})()}:{}),...(d.progressChoices!==undefined?{progressChoices:{...d.progressChoices}}:{}),...(d.favoriteSections!==undefined?{favoriteSections:[...new Set(d.favoriteSections)]}:{}),...(d.status!==undefined?{status:d.status}:{}),...(d.excluded!==undefined?{excluded:d.excluded}:{}),...(d.profile!==undefined?{profile:Hybrid.coach.validateProfile(d.profile)}:{}),id:d.id,name:d.name,sectionId:d.sectionId||null,fields:[...new Set(d.fields)],distanceUnit:d.distanceUnit,volumeEnabled:d.volumeEnabled,bodyweight:d.bodyweight??Hybrid.bodyweightIds.includes(d.id),equipment,favorite:d.favorite??false,variants:[...new Set(d.variants||[])]};
}
function validateEditing(value){if(!value||typeof value.workoutId!=='string')throw Error('Некорректное редактирование истории.');const base=model.validate(value.base,true),workout=model.validate(value.workout,true,true);if(base.id!==value.workoutId||workout.id!==value.workoutId)throw Error('ID редактируемой тренировки не совпадает.');return{workoutId:value.workoutId,base,workout}}
function validateBackup(raw){if(!raw||raw.app!=='hybrid-training'||![1,2,3,4,5,6,7,8].includes(raw.schemaVersion)||!Array.isArray(raw.history)||raw.history.length>10000)throw Error('Нужен JSON-экспорт «Гибрид» версии 1–8.');const data={editing:raw.editing==null?null:validateEditing(raw.editing),legacySnapshot:raw.legacySnapshot??null,lastBackup:raw.lastBackup??null,history:raw.history.map(w=>raw.schemaVersion===1?model.legacy(w,true):model.validate(w,true)),draft:raw.draft==null?null:raw.schemaVersion===1?model.legacy(raw.draft):model.validate(raw.draft,false,true),catalog:raw.schemaVersion>=2&&Array.isArray(raw.catalog)?raw.catalog.map(validateDefinition):[],templates:raw.schemaVersion>=2&&Array.isArray(raw.templates)?raw.templates.map(model.template):[]},ids=new Set(),templateIds=new Set();data.history.forEach(w=>{if(ids.has(w.id))throw Error('Повторяются ID тренировок.');ids.add(w.id)});data.templates.forEach(template=>{if(templateIds.has(template.id))throw Error('Повторяются ID шаблонов.');templateIds.add(template.id)});if(raw.historyCorrections!==undefined){if(![6,7,8].includes(raw.schemaVersion)||!Array.isArray(raw.historyCorrections)||raw.historyCorrections.length>data.history.length)throw Error('Некорректные исправления истории.');data.historyCorrections=raw.historyCorrections.map(w=>model.validate(w,true));const seen=new Set();for(const w of data.historyCorrections){if(seen.has(w.id)||!ids.has(w.id))throw Error('Исправление не соответствует тренировке в файле.');seen.add(w.id)}}return data}
function planImport(backup,current){if(backup.editing){const local=editingState()||current.editing;if(local&&JSON.stringify(local)!==JSON.stringify(backup.editing))throw Error('Сначала сохрани или отмени текущее редактирование истории.');const target=current.history.find(w=>w.id===backup.editing.workoutId)||backup.history.find(w=>w.id===backup.editing.workoutId);if(JSON.stringify(model.validate(target,true))!==JSON.stringify(backup.editing.base))throw Error('Редактируемая тренировка изменилась: правка из файла конфликтует с историей.');if(backup.draft&&!empty(current.draft)&&JSON.stringify(current.draft)!==JSON.stringify(backup.draft))throw Error('Черновики различаются. Сначала сохрани текущий, чтобы восстановить оба состояния из файла.')}const byId=new Map(current.history.map(w=>[w.id,w])),corrections=new Map((backup.historyCorrections||[]).map(w=>[w.id,w])),replaced=[],added=[];let skipped=0;backup.history.forEach(w=>{const old=byId.get(w.id);if(!old)added.push(w);else if(JSON.stringify(model.validate(old,true))===JSON.stringify(w))skipped++;else if(corrections.has(w.id)&&JSON.stringify(model.validate(old,true))===JSON.stringify(corrections.get(w.id))){if((editingState()||current.editing)?.workoutId===w.id)throw Error('Сначала сохрани или отмени редактирование исправляемой тренировки.');replaced.push({before:corrections.get(w.id),after:w})}else throw Error('Конфликт: тренировки с одинаковым ID отличаются. Импорт отменён.')});const nextCatalog=clone(catalog);backup.catalog.forEach(d=>{const old=nextCatalog.find(e=>e.id===d.id);if(!old)nextCatalog.push(d);else{if(old.favoriteSections&&d.favoriteSections)old.favoriteSections=[...new Set([...old.favoriteSections,...d.favoriteSections])];else if(!old.favorite&&d.favoriteSections)old.favoriteSections=[...d.favoriteSections];else if(d.favorite&&!d.favoriteSections)delete old.favoriteSections;old.favorite=old.favorite||d.favorite;old.variants=[...new Set([...(old.variants||[]),...(d.variants||[])])].slice(0,50);if(!old.equipment)old.equipment=d.equipment}});const nextTemplates=clone(current.templates||[]),knownTemplates=new Map(nextTemplates.map(template=>[template.id,template]));backup.templates.forEach(template=>{const old=knownTemplates.get(template.id);if(!old){nextTemplates.push(template);knownTemplates.set(template.id,template)}else if(JSON.stringify(old)!==JSON.stringify(template))throw Error('Конфликт: шаблоны с одинаковым ID отличаются. Импорт отменён.')});return{added,replaced,skipped,draft:backup.draft&&(!current.draft||empty(current.draft))?backup.draft:null,catalog:nextCatalog,templates:nextTemplates,editing:backup.editing||null,legacySnapshot:current.legacySnapshot||backup.legacySnapshot||null,backup:current.backup||backup.lastBackup||null}}
async function finish(){if(!ready||busy||(!count(draft)&&!(draft.groups||[]).length&&!Hybrid.timing.has(draft)))return;const invalid=[...document.querySelectorAll('#today-view input')].find(e=>!e.closest('.pending-record,#compact-entry')&&!e.checkValidity());if(invalid){invalid.reportValidity();return}if(compactEntries.get(draft)?.edits.size&&!confirm('В панели быстрого ввода есть незаписанные значения. Завершить тренировку без них?'))return;const editingId=editingWorkoutId;const pending=model.pendingCount(draft),actual=Hybrid.timing.stopAll(model.actualize(draft));if(pending){const actualRecords=actual.sections.reduce((n,s)=>n+s.exercises.reduce((m,e)=>m+e.records.filter(model.isActual).length,0),0),groupResults=(actual.groups||[]).some(g=>g.rounds||g.result&&model.isActual(g.result)||g.roundResults?.some(model.isActual));if(!actualRecords&&!groupResults&&!Hybrid.timing.has(actual)){toast('Нет выполненных записей. Подтверди выполненное или продолжи позже; заготовки сохранены.');return}if(!confirm('Сохранить выполненные записи: '+actualRecords+'? Неподтверждённых заготовок: '+pending+'. Они не войдут в историю.'))return}let workout;try{workout=model.validate({...actual,id:editingId||uid(),completedAt:editingId?draft.completedAt:new Date().toISOString()},true)}catch(e){toast(e.message);return}if(!workout.sections.some(s=>s.exercises.some(e=>e.records.length||e.note.trim()))&&!(workout.groups||[]).some(g=>g.rounds||g.result||g.roundResults?.length)&&!Hybrid.timing.has(workout)&&!workout.note.trim()){toast('Добавь результат или заметку.');return}setBusy(true);try{if(editingId){await enqueue(()=>db.updateWorkout(workout));history=history.map(item=>item.id===editingId?workout:item);draft=editingOriginalDraft?clone(editingOriginalDraft):model.empty();editingWorkoutId=undefined;editingOriginalDraft=undefined;editingBase=undefined;toast('Тренировка обновлена.')}else{await enqueue(()=>db.finish(workout));history.push(workout);draft=model.empty();toast('Тренировка сохранена.');$('#toast').firstChild.classList.add('toast-completion')}renderToday();storageOK();switchView('history')}catch(e){storageError(e)}finally{setBusy(false)}}
async function exportData(){
 if(!ready||busy)return;
 await queue;
 if(writeBlocked){downloadBackup(conflictCopy,'hybrid-training-conflict-');conflictDownloaded=true;return}
 let stored;
 try{stored=await db.read()}catch(error){storageError(error);return}
 const data={
  app:'hybrid-training',schemaVersion:8,exportedAt:new Date().toISOString(),
  history:stored.history,draft:stored.draft||model.empty(),editing:stored.editing||null,
  catalog:stored.catalog||[],templates:stored.templates||[],lastBackup:stored.backup||null
 };
 if(stored.legacySnapshot)data.legacySnapshot=stored.legacySnapshot;
 downloadBackup(data);
 $('#backup-info').textContent='Файл подготовлен. Сохрани его в «Файлы» или iCloud Drive.';
 enqueue(async()=>{
  try{await db.backup(data.exportedAt)}
  catch(error){if(error.code!=='REVISION_CONFLICT')throw error}
 }).catch(storageError);
}
async function previewImport(ev){const file=ev.target.files[0];ev.target.value='';pendingImport=null;const box=$('#import-preview');box.replaceChildren();box.hidden=true;if(!file||!ready||busy)return;let backup;try{if(file.size>10*1024*1024)throw Error('Максимальный размер файла — 10 МБ.');backup=validateBackup(JSON.parse(await file.text()));await queue;const current=await db.read(),plan=planImport(backup,{history:current.history,draft:editingWorkoutId?editingOriginalDraft:draft,templates:current.templates,editing:current.editing,legacySnapshot:current.legacySnapshot,backup:current.backup});pendingImport=backup;box.append(el('p','Новых тренировок: '+plan.added.length+'. Исправлений: '+plan.replaced.length+'. Уже есть: '+plan.skipped+'. Шаблонов: '+backup.templates.length+'. '+(plan.draft?'Черновик восстановится.':backup.draft&&!empty(backup.draft)?'Черновик из файла не будет импортирован; текущий черновик сохранится.':'Текущий черновик сохранится.')+(backup.editing?' Несохранённая правка истории восстановится отдельно.':'')));if(plan.replaced.length){box.append(el('p','Будут заменены только указанные тренировки: '+plan.replaced.map(r=>dateLabel(r.after.date)).join(', ')+'. Остальная история сохранится.'))}const b=btn('Импортировать',applyImport,'primary');b.id='confirm-import';box.append(b)}catch(e){box.append(el('p',e instanceof SyntaxError?'Не удалось прочитать JSON.':e.message))}if(backup)appendRestoreActions(box,backup);box.hidden=false}
async function applyImport(){if(!pendingImport||busy||!ready)return;setBusy(true);try{const plan=await enqueue(async()=>{const current=await db.read(),plan=planImport(pendingImport,{history:current.history,draft:editingWorkoutId?editingOriginalDraft:draft,templates:current.templates,editing:current.editing,legacySnapshot:current.legacySnapshot,backup:current.backup});await db.import(plan.added,plan.draft,plan.catalog,plan.templates,{editing:plan.editing,legacySnapshot:plan.legacySnapshot,backup:plan.backup,corrections:plan.replaced});const corrected=new Map(plan.replaced.map(r=>[r.after.id,r.after]));history=[...current.history.map(w=>corrected.get(w.id)||model.validate(w,true)),...plan.added];catalog=plan.catalog;templates=plan.templates;return plan});if(plan.draft){if(editingWorkoutId)editingOriginalDraft=clone(plan.draft);else draft=plan.draft;}if(plan.legacySnapshot)legacySnapshot=plan.legacySnapshot;if(plan.editing){if(!editingWorkoutId)editingOriginalDraft=clone(draft);editingWorkoutId=plan.editing.workoutId;editingBase=clone(plan.editing.base);draft=clone(plan.editing.workout)}pendingImport=null;$('#import-preview').hidden=true;renderToday();renderHistory();renderTemplates();storageOK();toast('Добавлено тренировок: '+plan.added.length+'.'+(plan.replaced.length?' Исправлено: '+plan.replaced.length+'.':''))}catch(e){toast(e.message)}finally{setBusy(false)}}
function setupWorker(){if(!('serviceWorker'in navigator)){$('#connection').textContent='Офлайн недоступен';return}const state=()=>$('#connection').textContent=!navigator.onLine?(navigator.serviceWorker.controller?'Без сети · офлайн':'Без сети'):(navigator.serviceWorker.controller?'Офлайн готов':'Готовим офлайн…');navigator.serviceWorker.addEventListener('controllerchange',state);window.addEventListener('online',state);window.addEventListener('offline',state);navigator.serviceWorker.register('./service-worker.js').then(reg=>{const show=()=>{if(reg.waiting&&navigator.serviceWorker.controller){waitingWorker=reg.waiting;$('#update-banner').hidden=false}};show();reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',show));state()}).catch(e=>{console.error(e);$('#connection').textContent='Офлайн недоступен'});$('#update-app').onclick=async()=>{if(!waitingWorker||busy||!ready)return;if(editingWorkoutId){toast('Сначала сохрани изменения истории или отмени редактирование.');return}setBusy(true);try{await enqueue(()=>db.draft(clone(draft)));navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});waitingWorker.postMessage({type:'SKIP_WAITING'})}catch(e){storageError(e);setBusy(false)}}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{if(b.dataset.view==='today'&&currentBlock){currentBlock=null;renderToday()}switchView(b.dataset.view)});$('#training-dock').onclick=()=>{currentBlock=$('#training-dock').dataset.section||null;switchView('today');renderToday();(currentBlock?$('#back-blocks'):$('#quick-blocks button'))?.focus({preventScroll:true})};$('#close-picker').onclick=()=>$('#picker').close();$('#exercise-search').oninput=renderPicker;
Hybrid.equipmentLabels.forEach(([key,label])=>$('#equipment-filter').add(new Option(label,key)));$('#custom-equipment').add(new Option('Не указывать',''));Hybrid.equipmentLabels.filter(([key])=>key!=='all').forEach(([key,label])=>$('#custom-equipment').add(new Option(label,key)));$('#equipment-filter').onchange=renderPicker;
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
$('#custom-form').onsubmit=ev=>{ev.preventDefault();const name=$('#custom-name').value.trim();if(!name)return;pickerSection??=sections[1];const normalized=name.toLocaleLowerCase('ru').replace(/\s+/g,' '),match=pickerSection.exercises.find(([,n])=>n.toLocaleLowerCase('ru')===normalized)||catalog.find(e=>e.id.startsWith('custom:')&&(!e.sectionId||e.sectionId===pickerSection.id)&&e.name.toLocaleLowerCase('ru').replace(/\s+/g,' ')===normalized),id=match?(Array.isArray(match)?match[0]:match.id):'custom:'+uid();if(!match){catalog.push({id,name,sectionId:pickerSection.id,fields:['weightKg','reps'],distanceUnit:'m',volumeEnabled:false,bodyweight:false,equipment:$('#custom-equipment').value,favorite:false,variants:[]});saveCatalog()}addExercise(id,name)};
const labPeriods=[...document.querySelectorAll('[data-lab-period]')];
const extendedPeriod=$('#exercise-period');
function selectStatsPeriod(period){
 statsPeriod=period;
 for(const button of labPeriods)button.setAttribute('aria-pressed',String(button.dataset.labPeriod===period));
 extendedPeriod.value=['half','all'].includes(period)?period:'';
 renderExerciseStats();
}
for(const button of labPeriods)button.onclick=()=>selectStatsPeriod(button.dataset.labPeriod);
extendedPeriod.options[0].disabled=true;
extendedPeriod.onchange=()=>selectStatsPeriod(extendedPeriod.value);
for(const [id,label,title] of [['','Все','Все блоки'],...sections.map(section=>[section.id,section.number,section.title])]){
 const button=btn(label,()=>{statsBlock=id;renderStatsPicker()},'workspace-block');
 button.dataset.labBlock=id;
 button.dataset.section=id;
 button.setAttribute('aria-label',id?label+' · '+title:title);
 button.setAttribute('aria-pressed',String(id===statsBlock));
 $('#lab-blocks').append(button);
}
$('#workout-date').oninput=()=>{draft.date=$('#workout-date').value;saveDraft();renderBlockReminder()};$('#workout-note').oninput=()=>{draft.note=$('#workout-note').value;saveDraft();updateTotal()};$('#finish').onclick=finish;$('#clear-draft').onclick=()=>{if(!ready||busy||!confirm('Очистить черновик?'))return;draft=model.empty();saveDraft();renderToday()};$('#save-template').onclick=openTemplateDialog;$('#close-template').onclick=()=>$('#template-dialog').close();$('#template-form').onsubmit=event=>{event.preventDefault();saveTemplate()};$('#export').onclick=exportData;$('#import-file').onchange=previewImport;$('#stats-workout').onchange=renderWorkoutStats;$('#workout-period').onchange=renderWorkoutStats;$('#stats-search').oninput=renderStatsPicker;$('#stats-exercise').onchange=renderExerciseOptions;$('#stats-variant').onchange=renderExerciseStats;$('#stats-basis').onchange=renderExerciseStats;$('#stats-weight').onchange=renderExerciseStats;$('#stats-metric').onchange=renderExerciseStats;$('#chart-type').onchange=renderExerciseStats;$('#time-period').onchange=renderTimeStats;
$('#back-blocks').onclick=()=>{currentBlock=null;renderToday();window.scrollTo(0,0)};$('#timer-toggle').onclick=()=>{if(!ready||busy||!currentBlock||editingWorkoutId)return;Hybrid.timing.toggleBlock(draft,currentBlock);saveDraft();renderToday()};$('#manual-time').onchange=()=>{try{const seconds=model.parseDuration($('#manual-time').value);Hybrid.timing.setBlock(draft,currentBlock,seconds);$('#manual-time').setCustomValidity('');saveDraft();updateTimerDisplay();updateTotal()}catch(e){$('#manual-time').setCustomValidity(e.message)}};setInterval(updateTimerDisplay,1000);document.addEventListener('visibilitychange',updateTimerDisplay);

new ResizeObserver(syncEntryViewport).observe($('#compact-entry'));
window.visualViewport?.addEventListener('resize',syncEntryViewport);
window.visualViewport?.addEventListener('scroll',syncEntryViewport);
document.addEventListener('focusin',syncEntryViewport);
document.addEventListener('focusout',()=>requestAnimationFrame(syncEntryViewport));

setBusy(true);renderToday();db.open().then(async()=>{let data=await db.read();db.adoptRevision(data.revision);if(data.history.some(w=>w.schemaVersion!==2)||(data.draft&&data.draft.schemaVersion!==2)){const snapshot={migratedAt:new Date().toISOString(),history:data.history,draft:data.draft},migrated=data.history.map(w=>w.schemaVersion===2?w:model.legacy(w,true)),next=data.draft?(data.draft.schemaVersion===2?data.draft:model.legacy(data.draft)):null;await db.migrate(migrated,next,snapshot);data=await db.read();toast('Старая история перенесена.')}applyLoadedData({...data,editing:null});if(data.editing){const session=validateEditing(data.editing),base=history.find(w=>w.id===session.workoutId);if(JSON.stringify(base)!==JSON.stringify(session.base)){editingOriginalDraft=clone(draft);editingWorkoutId=session.workoutId;editingBase=session.base;draft=session.workout;ready=true;setBusy(false);storageError(Object.assign(new Error('Сохранённая правка истории основана на другой версии тренировки.'),{code:'REVISION_CONFLICT'}));return}applyLoadedData(data)}await renderConflictCopies();ready=true;renderToday();renderTemplates();storageOK();setBusy(false);if(data.backup)$('#backup-info').textContent='Последний экспорт: '+new Date(data.backup).toLocaleString('ru-RU')}).catch(e=>{setBusy(false);storageError(e)});setupWorker();
$('#clear-draft').onclick=async()=>{if(editingWorkoutId){cancelWorkoutEdit();return}if(!ready||busy||writeBlocked||!confirm('Очистить черновик?'))return;const next=model.empty();setBusy(true);try{await enqueue(()=>db.draft(next));draft=next;renderToday();storageOK()}catch(error){storageError(error)}finally{setBusy(false)}};
window.addEventListener('hybrid-db-closed',()=>storageError(new Error('Хранилище обновлено в другой вкладке. Скачай локальную копию перед закрытием страницы.')));
})();
