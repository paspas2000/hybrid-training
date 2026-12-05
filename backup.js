'use strict';
(() => {
const {model,sections}=Hybrid, {keys}=model;
const clone=x=>JSON.parse(JSON.stringify(x));
const sectionDefinition=id=>[...sections,...Hybrid.legacySections].find(section=>section.id===id);
const count=w=>w.sections.reduce((n,s)=>n+s.exercises.length,0),empty=w=>!count(w)&&!w.note&&!w.sessionRpe&&!Object.keys(w.sectionRpe||{}).length&&!(w.groups?.length)&&!Hybrid.timing.has(w);
function validateDefinition(d){
 if(!d||typeof d.id!=='string'||!d.id||d.id.length>150||typeof d.name!=='string'||!d.name.trim()||d.name.length>100||!Array.isArray(d.fields)||d.fields.some(k=>!keys.includes(k))||!['m','km'].includes(d.distanceUnit)||typeof d.volumeEnabled!=='boolean'||(d.bodyweight!==undefined&&typeof d.bodyweight!=='boolean')||(d.favorite!==undefined&&typeof d.favorite!=='boolean'))throw Error('Некорректная настройка упражнения.');
 const equipment=d.equipment??Hybrid.equipment[d.id]??'',allowed=new Set(Hybrid.equipmentLabels.map(([key])=>key));
 if(equipment!==''&&!allowed.has(equipment)||equipment==='all'||(d.variants!==undefined&&(!Array.isArray(d.variants)||d.variants.length>50||d.variants.some(value=>typeof value!=='string'||!value.trim()||value.length>100))))throw Error('Некорректные варианты или инвентарь упражнения.');
 if(d.progressChoices!==undefined&&(!d.progressChoices||typeof d.progressChoices!=='object'||Array.isArray(d.progressChoices)||Object.entries(d.progressChoices).some(([key,value])=>!sectionDefinition(key)||typeof value!=='string'||value.length>500000)))throw Error('Некорректный выбор показателей.');
 if(d.favoriteSections!==undefined&&(!Array.isArray(d.favoriteSections)||d.favoriteSections.some(id=>!sectionDefinition(id))))throw Error('Некорректное избранное по направлениям.');
 if(d.status!==undefined&&!['main','additional','hidden'].includes(d.status))throw Error('Некорректная видимость упражнения.');if(d.excluded!==undefined&&typeof d.excluded!=='boolean')throw Error('Некорректное исключение упражнения.');if(d.sectionId!=null&&!sectionDefinition(d.sectionId))throw Error('Некорректный блок упражнения.');
 return{...(d.recording!==undefined?{recording:Hybrid.recording.validate(d.recording)}:{}),...(d.defaultVariant!==undefined?{defaultVariant:typeof d.defaultVariant==='string'&&d.defaultVariant.length<=100?d.defaultVariant:(()=>{throw Error('Некорректный вариант упражнения.')})()}:{}),...(d.progressChoices!==undefined?{progressChoices:{...d.progressChoices}}:{}),...(d.favoriteSections!==undefined?{favoriteSections:[...new Set(d.favoriteSections)]}:{}),...(d.status!==undefined?{status:d.status}:{}),...(d.excluded!==undefined?{excluded:d.excluded}:{}),...(d.profile!==undefined?{profile:Hybrid.coach.validateProfile(d.profile)}:{}),id:d.id,name:d.name,sectionId:d.sectionId||null,fields:[...new Set(d.fields)],distanceUnit:d.distanceUnit,volumeEnabled:d.volumeEnabled,bodyweight:d.bodyweight??Hybrid.bodyweightIds.includes(d.id),equipment,favorite:d.favorite??false,variants:[...new Set(d.variants||[])]};
}
function checkRunningHistory(base,workout){
 if(base.runningVersion!==1&&workout.runningVersion!==1)return;
 const facts=run=>[run.id,run.speedKmh,run.incomplete??false,
  run.segments.map(segment=>[segment.speedKmh,segment.durationMs])];
 if(base.runningVersion!==workout.runningVersion||
    JSON.stringify(base.runningRuns.map(facts))!==JSON.stringify(workout.runningRuns.map(facts))){
  throw Error('Завершённые сегменты бега нельзя изменить.');
 }
}
function validateEditing(value, validate = model.validate){
 if(!value||typeof value.workoutId!=='string')throw Error('Некорректное редактирование истории.');
 const base=model.validateStored(value.base,true),workout=validate(value.workout,true,true);
 if(base.id!==value.workoutId||workout.id!==value.workoutId)throw Error('ID редактируемой тренировки не совпадает.');
 checkRunningHistory(base,workout);
 return{workoutId:value.workoutId,base,workout};
}
function validateBackup(raw){
 if(raw?.app==='hybrid-training'&&['analytics','weekly-plans','weekly-plan'].includes(raw.kind)){
  throw Error(raw.kind==='weekly-plan'?'Для этого файла используй импорт недельного плана.':'Этот файл предназначен для анализа или обмена. Для восстановления выбери резервную копию.');
 }
 if(!raw||raw.app!=='hybrid-training'||![1,2,3,4,5,6,7,8].includes(raw.schemaVersion)||!Array.isArray(raw.history)||raw.history.length>10000)throw Error('Нужен JSON-экспорт «Гибрид» версии 1–8.');
 const isV3 = workout => workout?.schemaVersion === 3;
 if (raw.history.some(isV3) || isV3(raw.draft) || isV3(raw.editing?.base) || isV3(raw.editing?.workout) ||
   Array.isArray(raw.templates) && raw.templates.some(template => isV3(template?.workout)) ||
   Array.isArray(raw.historyCorrections) && raw.historyCorrections.some(isV3)) {
  throw Error('Для данных модели v3 нужен полный снимок версии 9.');
 }
 const data={editing:raw.editing==null?null:validateEditing(raw.editing),legacySnapshot:raw.legacySnapshot??null,lastBackup:raw.lastBackup??null,history:raw.history.map(w=>raw.schemaVersion===1?model.legacy(w,true):model.validate(w,true)),draft:raw.draft==null?null:raw.schemaVersion===1?model.legacy(raw.draft):model.validate(raw.draft,false,true),catalog:raw.schemaVersion>=2&&Array.isArray(raw.catalog)?raw.catalog.map(validateDefinition):[],templates:raw.schemaVersion>=2&&Array.isArray(raw.templates)?raw.templates.map(model.template):[]},ids=new Set(),templateIds=new Set();
 data.history.forEach(w=>{if(ids.has(w.id))throw Error('Повторяются ID тренировок.');ids.add(w.id)});
 data.templates.forEach(template=>{if(templateIds.has(template.id))throw Error('Повторяются ID шаблонов.');templateIds.add(template.id)});
 if(raw.historyCorrections!==undefined){if(![6,7,8].includes(raw.schemaVersion)||!Array.isArray(raw.historyCorrections)||raw.historyCorrections.length>data.history.length)throw Error('Некорректные исправления истории.');data.historyCorrections=raw.historyCorrections.map(w=>model.validateStored(w,true));const seen=new Set();for(const w of data.historyCorrections){if(seen.has(w.id)||!ids.has(w.id))throw Error('Исправление не соответствует тренировке в файле.');seen.add(w.id)}}return data}
function planImport(backup,current,localCatalog,localEditing){
 if(current.draft?.lifecycle?.timerVersion===1&&backup.history.some(workout=>workout.id===current.draft.lifecycle.sessionId))
  throw Error('В файле есть тренировка с ID активного черновика. Импорт отменён.');
 if(backup.editing){const local=localEditing||current.editing;if(local&&JSON.stringify(local)!==JSON.stringify(backup.editing))throw Error('Сначала сохрани или отмени текущее редактирование истории.');const target=current.history.find(w=>w.id===backup.editing.workoutId)||backup.history.find(w=>w.id===backup.editing.workoutId);if(JSON.stringify(model.validateStored(target,true))!==JSON.stringify(backup.editing.base))throw Error('Редактируемая тренировка изменилась: правка из файла конфликтует с историей.');if(backup.draft&&!empty(current.draft)&&JSON.stringify(current.draft)!==JSON.stringify(backup.draft))throw Error('Черновики различаются. Сначала сохрани текущий, чтобы восстановить оба состояния из файла.')}const byId=new Map(current.history.map(w=>[w.id,w])),corrections=new Map((backup.historyCorrections||[]).map(w=>[w.id,w])),replaced=[],added=[];
 let skipped=0;
 backup.history.forEach(w=>{const old=byId.get(w.id);if(!old)added.push(w);else if(JSON.stringify(model.validateStored(old,true))===JSON.stringify(w))skipped++;else if(corrections.has(w.id)&&JSON.stringify(model.validateStored(old,true))===JSON.stringify(corrections.get(w.id))){if((localEditing||current.editing)?.workoutId===w.id)throw Error('Сначала сохрани или отмени редактирование исправляемой тренировки.');replaced.push({before:corrections.get(w.id),after:w})}else throw Error('Конфликт: тренировки с одинаковым ID отличаются. Импорт отменён.')});
 const nextCatalog=clone(localCatalog);
 backup.catalog.forEach(d=>{const old=nextCatalog.find(e=>e.id===d.id);if(!old)nextCatalog.push(d);else{if(old.favoriteSections&&d.favoriteSections)old.favoriteSections=[...new Set([...old.favoriteSections,...d.favoriteSections])];else if(!old.favorite&&d.favoriteSections)old.favoriteSections=[...d.favoriteSections];else if(d.favorite&&!d.favoriteSections)delete old.favoriteSections;old.favorite=old.favorite||d.favorite;old.variants=[...new Set([...(old.variants||[]),...(d.variants||[])])].slice(0,50);if(!old.equipment)old.equipment=d.equipment}});
 const nextTemplates=clone(current.templates||[]),knownTemplates=new Map(nextTemplates.map(template=>[template.id,template]));
 backup.templates.forEach(template=>{const old=knownTemplates.get(template.id);if(!old){nextTemplates.push(template);knownTemplates.set(template.id,template)}else if(JSON.stringify(old)!==JSON.stringify(template))throw Error('Конфликт: шаблоны с одинаковым ID отличаются. Импорт отменён.')});
 return{added,replaced,skipped,draft:backup.draft&&(!current.draft||empty(current.draft))?backup.draft:null,catalog:nextCatalog,templates:nextTemplates,editing:backup.editing||null,legacySnapshot:current.legacySnapshot??backup.legacySnapshot??null,backup:current.backup||backup.lastBackup||null}
}
function buildExport(data,exportedAt){
 const result={app:'hybrid-training',schemaVersion:8,exportedAt,history:data.history,draft:data.draft,editing:data.editing,catalog:data.catalog,templates:data.templates,lastBackup:data.lastBackup};
 if(data.legacySnapshot!=null)result.legacySnapshot=data.legacySnapshot;return result;
}
Hybrid.backup={validateDefinition,validateEditing,validateBackup,planImport,buildExport,checkRunningHistory};
})();
