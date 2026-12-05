'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),cp=require('node:child_process');
let sequence=0;
const ctx=vm.createContext({window:{},crypto:{randomUUID:()=>`uuid-${++sequence}`}});
for(const file of ['data','timing','model','coach','backup']){vm.runInContext(fs.readFileSync(file+'.js','utf8'),ctx);if(file==='data')ctx.Hybrid=ctx.window.Hybrid;}
const source=cp.execFileSync('git',['show','f4a5fb57abe7dbef7e90a838459ff0e13da7c385:app.js'],{encoding:'utf8'});
const original=source.slice(source.indexOf('function validateDefinition(d){'),source.indexOf('\nasync function finish()',source.indexOf('function validateDefinition(d){')));
vm.runInContext(`const {model,sections}=Hybrid,{keys}=model;const clone=x=>JSON.parse(JSON.stringify(x));const sectionDefinition=id=>[...sections,...Hybrid.legacySections].find(s=>s.id===id);const count=w=>w.sections.reduce((n,s)=>n+s.exercises.length,0),empty=w=>!count(w)&&!w.note&&!w.sessionRpe&&!Object.keys(w.sectionRpe||{}).length&&!(w.groups?.length)&&!Hybrid.timing.has(w);let catalog=[],localEditing=null;function editingState(){return localEditing} ${original}\nthis.oracle={validateBackup,planImport,set:(c,e)=>{catalog=c;localEditing=e}};`,ctx);
const {model:m,backup:b}=ctx.Hybrid,oracle=ctx.oracle,copy=x=>JSON.parse(JSON.stringify(x));
function outcome(fn){try{return {value:JSON.stringify(fn())}}catch(e){return {error:e.message}}}
assert.throws(()=>b.validateBackup({app:'hybrid-training',kind:'analytics',schemaVersion:1,history:[]}),/резервную копию/);
function compare(a,c){assert.deepEqual(a,c)}
function validate(raw){const before=JSON.stringify(raw);sequence=0;const old=outcome(()=>oracle.validateBackup(raw));sequence=0;const next=outcome(()=>b.validateBackup(raw));compare(next,old);assert.equal(JSON.stringify(raw),before);return next.error?null:JSON.parse(next.value)}
const draft=copy(m.empty());draft.date='2026-01-01';const workout={...copy(draft),id:'workout-1',completedAt:'2026-01-01T10:00:00Z'};
workout.sections[0].exercises.push({id:'exercise-1',exerciseId:'squat',name:'Присед',note:'',records:[{id:'record-1',reps:5}]});
const legacy={id:'legacy',date:'2026-01-01',completedAt:'2026-01-01T10:00:00Z',items:[{sectionId:'strength',exerciseId:'squat',name:'Присед',sets:'2',reps:'5',weight:'80',time:'',note:''}]};
const definition={id:'custom:test',name:'Тест',fields:['reps'],distanceUnit:'m',volumeEnabled:false,favorite:true,variants:['A']};
const template={id:'template-1',name:'Шаблон',createdAt:'2026-01-01T10:00:00Z',workout};
for(let v=1;v<=8;v++){const raw={app:'hybrid-training',schemaVersion:v,history:[v===1?legacy:workout],draft:v===1?{date:'2026-01-01',items:[],note:''}:draft,catalog:[definition],templates:[template]};const normalized=validate(raw);assert(normalized, 'version '+v+' '+JSON.stringify(outcome(()=>b.validateBackup(raw))));if(v===1){assert.equal(normalized.history[0].id,'legacy');assert.equal(validate(raw).history[0].sections.find(s=>s.id==='strength').exercises[0].id,normalized.history[0].sections.find(s=>s.id==='strength').exercises[0].id)}}
for(const bad of [null,{}, {app:'hybrid-training',schemaVersion:9,history:[]},{app:'hybrid-training',schemaVersion:8,history:[workout,workout]}, {app:'hybrid-training',schemaVersion:8,history:[],templates:[template,template]}, {app:'hybrid-training',schemaVersion:5,history:[workout],historyCorrections:[workout]}, {app:'hybrid-training',schemaVersion:8,history:[],catalog:[{...definition,fields:['bad']}]}, {app:'hybrid-training',schemaVersion:8,history:[],editing:{workoutId:'bad',base:workout,workout}}])assert.equal(validate(bad),null);
const normalized=validate({app:'hybrid-training',schemaVersion:8,history:[workout],draft,catalog:[definition],templates:[template]});
const base=copy(normalized.history[0]),changed={...copy(base),note:'исправлено'},correction={...copy(normalized),history:[changed],historyCorrections:[base]};
const blank=copy(m.empty()),current={history:[base],draft:blank,templates:[],editing:null,legacySnapshot:{saved:true},backup:'saved'};
const localCatalog=[{...copy(normalized.catalog[0]),favorite:false,variants:['local']}];
function plan(backup,state,cat=[],editing=null){const inputs=JSON.stringify([backup,state,cat,editing]);oracle.set(cat,editing);compare(outcome(()=>b.planImport(backup,state,cat,editing)),outcome(()=>oracle.planImport(backup,state)));assert.equal(JSON.stringify([backup,state,cat,editing]),inputs)}
plan(normalized,current,localCatalog);plan(correction,current,localCatalog);plan(correction,{...current,history:[changed]},localCatalog);plan({...correction,historyCorrections:[]},current,localCatalog);plan(correction,current,localCatalog,{workoutId:base.id});plan(correction,{...current,editing:{workoutId:base.id}},localCatalog,{workoutId:'different'});plan(normalized,{...current,templates:[{...template,name:'другое'}]},localCatalog);plan(normalized,{...current,draft:{...blank,note:'занят'}},localCatalog);const session={workoutId:base.id,base,workout:base};plan({...normalized,editing:session},current,localCatalog);plan({...normalized,editing:session},{...current,editing:{...session,workout:{...base,note:'saved'}}},localCatalog,session);plan({...normalized,editing:session},{...current,history:[changed]},localCatalog);plan({...normalized,editing:session},{...current,draft:{...blank,note:'занят'}},localCatalog);
for(const raw of [{app:'hybrid-training',schemaVersion:8,history:[changed],historyCorrections:[base]},{app:'hybrid-training',schemaVersion:8,history:[changed],historyCorrections:[{...base,id:'unknown'}]}])validate(raw);
const timestamp='2026-01-02T03:04:05.000Z',data={history:[base],draft,editing:session,catalog:localCatalog,templates:[template],lastBackup:'previous',legacySnapshot:{old:true}};const snapshot=JSON.stringify(data);assert.equal(JSON.stringify(b.buildExport(data,timestamp)),JSON.stringify({app:'hybrid-training',schemaVersion:8,exportedAt:timestamp,history:data.history,draft:data.draft,editing:data.editing,catalog:data.catalog,templates:data.templates,lastBackup:data.lastBackup,legacySnapshot:data.legacySnapshot}));assert.equal(JSON.stringify(data),snapshot);assert(!('legacySnapshot' in b.buildExport({...data,legacySnapshot:null},timestamp)));

// Compare the previous stored-snapshot export expression at a fixed clock.
const exportSource=source.slice(source.indexOf('async function exportData(){'),source.indexOf('async function previewImport('));
const exportBody=exportSource.slice(exportSource.indexOf(' const data={'),exportSource.indexOf(' downloadBackup(data);'));
ctx.stored={history:data.history,draft:data.draft,editing:data.editing,catalog:data.catalog,templates:data.templates,backup:data.lastBackup,legacySnapshot:data.legacySnapshot};
ctx.fixedTime=timestamp;
const oldExport=vm.runInContext(`(()=>{const Date=class {toISOString(){return fixedTime}};${exportBody};return data})()`,ctx);
assert.equal(JSON.stringify(b.buildExport(data,timestamp)),JSON.stringify(oldExport));
const originalLocal=source.slice(source.indexOf('function localBackup(){'),source.indexOf('function downloadBackup(',source.indexOf('function localBackup(){')));
ctx.localData={history:data.history,draft:{...draft,note:'edited'},originalDraft:draft,editing:session,catalog:data.catalog,templates:data.templates,legacySnapshot:data.legacySnapshot};
const oldLocal=vm.runInContext(`(()=>{const Date=class {toISOString(){return fixedTime}};const {history,draft,catalog,templates,legacySnapshot}=localData,editingWorkoutId='workout-1',editingOriginalDraft=localData.originalDraft;function editingState(){return clone(localData.editing)} ${originalLocal};return localBackup()})()`,ctx);
const newLocal=b.buildExport({history:copy(data.history),draft:copy(draft),editing:copy(session),catalog:copy(data.catalog),templates:copy(data.templates),lastBackup:null,legacySnapshot:copy(data.legacySnapshot)},timestamp);
assert.equal(JSON.stringify(newLocal),JSON.stringify(oldLocal));

// The recovery branch clones the stored snapshot before saving a conflict copy.
const preserveStart=source.indexOf('const preserved={app:');
const preserveEnd=source.indexOf('await db.saveConflict',preserveStart);
const preserveSource=source.slice(preserveStart,preserveEnd);
ctx.recoveryData={history:data.history,draft:data.draft,editing:data.editing,catalog:data.catalog,templates:data.templates,backup:data.lastBackup,legacySnapshot:data.legacySnapshot};
const oldPreserved=vm.runInContext(`(()=>{const Date=class {toISOString(){return fixedTime}};const data=recoveryData;${preserveSource}return preserved})()`,ctx);
const newPreserved=b.buildExport({history:copy(data.history),draft:copy(data.draft),editing:copy(data.editing),catalog:copy(data.catalog),templates:copy(data.templates),lastBackup:data.lastBackup,legacySnapshot:copy(data.legacySnapshot)},timestamp);
assert.equal(JSON.stringify(newPreserved),JSON.stringify(oldPreserved));
console.log('PASS: backup differential validation, import planning and export');

// Exercise the real call sites with a clock that advances during snapshot reads/clones.
const workingSource=fs.readFileSync('app.js','utf8');
function callerSnapshot(app,branch){
  let tick=0;
  const advancingClone=value=>{tick+=50;return copy(value)};
  const advancingStored={};
  for(const [key,value] of Object.entries({history:data.history,draft:data.draft,editing:data.editing,catalog:data.catalog,templates:data.templates,backup:data.lastBackup,legacySnapshot:data.legacySnapshot})){
    Object.defineProperty(advancingStored,key,{get(){tick+=50;return value}});
  }
  const sandbox={weeklyData:{},weeklyPending:undefined,weeklyStorage:{keys:[],settings:()=>({})},Hybrid:ctx.Hybrid,clone:advancingClone,model:{empty:()=>{tick+=50;return draft}},stored:advancingStored,data:advancingStored,history:data.history,draft,editingWorkoutId:'workout-1',editingOriginalDraft:draft,catalog:data.catalog,templates:data.templates,legacySnapshot:data.legacySnapshot,editingState:()=>copy(session),timerConflictDraft:()=>draft,db:{revision:()=>1},hasV3Workouts:()=>false,Date:class{toISOString(){return String(tick)}}};
  let code;
  if(branch==='local'){
    const begin=app.includes('function conflictBackup(')?app.indexOf('function conflictBackup('):app.indexOf('function localBackup(){');
    const end=app.includes('const downloadableBackup')?app.indexOf('const downloadableBackup'):app.indexOf('function downloadBackup(',begin);
    code=app.slice(begin,end)+';localBackup()';
  }else if(branch==='recovery'){
    const begin=app.indexOf('if(JSON.stringify(base)!==JSON.stringify(session.base)){')+'if(JSON.stringify(base)!==JSON.stringify(session.base)){'.length;
    const helper=app.includes('function conflictBackup(')?app.slice(app.indexOf('function conflictBackup('),app.indexOf('function localBackup(){')):'';
    code=helper+app.slice(begin,app.indexOf('await db.saveConflict',begin))+';preserved';
  }else{
    const marker='try{stored=await db.read()}catch(error){storageError(error);return}';
    const begin=app.indexOf(marker)+marker.length;
    code=app.slice(begin,app.indexOf(' downloadBackup(data);',begin))+';data';
  }
  return JSON.stringify(vm.runInNewContext(code,sandbox));
}
const differences=[];
for(const branch of ['local','recovery','regular']){
  const actual=JSON.parse(callerSnapshot(workingSource,branch)),expected=JSON.parse(callerSnapshot(source,branch));
  if(actual.exportedAt!==expected.exportedAt)differences.push(`${branch}: ${actual.exportedAt} vs ${expected.exportedAt}`);
  assert.equal(JSON.stringify({...actual,exportedAt:expected.exportedAt}),JSON.stringify(expected),branch+' snapshot payload');
}
assert.deepEqual(differences,[],differences.join(', '));
console.log('PASS: actual backup callers preserve timestamp order');
