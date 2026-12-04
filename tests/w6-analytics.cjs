'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const c=vm.createContext({window:{}});
for(const f of ['data','timing','storage-model','model','history-facts','simple-stats','weekly-plan','weekly-storage','analytics']){vm.runInContext(fs.readFileSync(f+'.js','utf8'),c);if(f==='data')c.Hybrid=c.window.Hybrid;}
const h=c.Hybrid, {week,progress}=h.analytics;
const ex=(id,records,extra={})=>({exerciseId:id,name:id,records,...extra}), sec=(id,...exercises)=>({id,exercises});
const w=(date,...sections)=>({id:date,date,sections});
const history=[w('2026-11-23',sec('lower',ex('squat',[{weightKg:70,reps:5},{weightKg:90,reps:5}])),sec('upper',ex('pullup',[{bodyweightMode:'self',reps:5}]))),w('2026-11-24',sec('skill',ex('barbell-snatch',[{weightKg:70,reps:1},{weightKg:90,reps:0}])) )];
const plans=[{weekStart:'2026-11-23',revisions:[{status:'approved',plannedSessions:4,goals:[{exerciseId:'squat',metric:'reps',target:10}]}]}];
let a=week('2026-11-23',history,plans,[]);assert.equal(a.sessions.fact,2);assert.equal(a.sessions.target,4);assert.equal(a.goals[0].fact,null);assert.equal(a.totalSeconds,null);assert.equal(a.days[0].count,1);
const refs=[{weekStart:'2026-11-23',exerciseId:'squat',algorithmVersion:1,windowDays:21,sourceKind:'recent',sourceDate:'2026-11-20',referenceWeightKg:100,thresholdRatio:.8,thresholdWeightKg:80}];
a=week('2026-11-23',history,plans,refs);assert.equal(a.goals[0].fact,5);assert.equal(a.goals[0].total,10);
let p=progress(history,{block:'lower',exerciseId:'squat',metric:'workingVolume',period:'week',end:'2026-11-29',references:refs});assert.equal(p.points[0].value,450);
p=progress(history,{block:'lower',exerciseId:'squat',metric:'workingVolume',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,null);
p=progress(history,{block:'upper',exerciseId:'pullup',metric:'volume',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,null);
p=progress(history,{block:'skill',exerciseId:'barbell-snatch',metric:'successRate',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.equal(p.points[0].value,100);
p=progress(history,{block:'skill',exerciseId:'barbell-snatch',metric:'weight',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,70);
const run=w('2026-11-25',sec('endurance'));run.runningRuns=[{segments:[{durationMs:36000,speedKmh:10}],corrections:{activeMs:72000,distanceM:250}}];
p=progress([run],{block:'endurance',exerciseId:'run',metric:'speed',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,12.5);
const interval=w('2026-11-25',sec('anaerobic'));interval.intervalRuns=[{phases:[{id:'0',kind:'work',exerciseId:'burpee',durationMs:30000},{id:'1',kind:'rest',exerciseId:'burpee',durationMs:10000}],results:[{phaseId:'0',durationMs:20000,status:'interrupted'},{phaseId:'1',durationMs:5000,status:'interrupted'}]}];
p=progress([interval],{block:'anaerobic',exerciseId:'burpee',metric:'activeMs',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,20000);
p=progress([interval],{block:'anaerobic',exerciseId:'burpee',metric:'restMs',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,5000);
console.log('PASS: W6 frozen references, missing facts, attempts, bodyweight, timer facts and corrections.');
const variants=[w('2026-11-25',sec('lower',ex('squat',[{weightKg:80,reps:5}],{variant:'Пауза'}),ex('squat',[{weightKg:90,reps:3}],{variant:'Обычный'})))];
p=progress(variants,{block:'lower',exerciseId:'squat',metric:'weight',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.equal(p.points.length,1);
const saved=JSON.stringify(history);week('2026-11-23',history,plans,refs);progress(history,{block:'lower',exerciseId:'squat',end:'2026-11-29'});assert.equal(JSON.stringify(history),saved);
const oneCorrectionPlan=[{weekStart:'2026-11-23',revisions:[{status:'approved',plannedSessions:1,goals:[{exerciseId:'run',metric:'distanceM',target:500}]}]}];
a=week('2026-11-23',[run],oneCorrectionPlan,refs);assert.equal(a.goals[0].fact,100);assert.equal(a.goals[0].percent,20);
console.log('PASS: protocol isolation, history immutability and weekly running segments match W5.');

p=progress([interval],{block:'anaerobic',exerciseId:'burpee',metric:'rounds',period:'week',end:'2026-11-29'});assert.equal(p.points.length,0);
interval.intervalRuns[0].results[0]={phaseId:'0',durationMs:30000,status:'completed'};
p=progress([interval],{block:'anaerobic',exerciseId:'burpee',metric:'rounds',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,1);
console.log('PASS: rest attributed to preceding exercise; interrupted work is not a completed round.');

const partial=[w('2026-11-25',sec('lower',ex('squat',[{weightKg:80,reps:5},{reps:3}])) )];
p=progress(partial,{block:'lower',exerciseId:'squat',metric:'volume',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,null);
console.log('PASS: incomplete tonnage remains unknown.');
// A confirmed group round is a W5 fact even without a per-record round number.
const grouped=w('2026-11-25',sec('capacity',ex('farmer',[],{id:'farmer-ex',groupId:'g'})));
grouped.groups=[{id:'g',sectionId:'capacity',roundResults:[{marked:true}]}];
const planFor=(exerciseId,metric)=>[{weekStart:'2026-11-23',revisions:[{status:'approved',plannedSessions:1,goals:[{exerciseId,metric,target:5}]}]}];
a=week('2026-11-23',[grouped],planFor('farmer','rounds'),[]);assert.equal(a.goals[0].fact,1);
a=week('2026-11-23',[interval],planFor('burpee','sets'),[]);assert.equal(a.goals[0].fact,null);
const measurement=w('2026-11-25',sec('anaerobic',ex('burpee',[{reps:8,note:'Контрольный замер · раунд 1'},{reps:9,note:''},{rounds:3}])));
p=progress([measurement],{block:'anaerobic',exerciseId:'burpee',metric:'reps',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.equal(p.points[0].value,8);
p=progress([measurement],{block:'anaerobic',exerciseId:'burpee',metric:'rounds',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,3);
const legacyInterval=w('2026-11-25',sec('anaerobic'));legacyInterval.intervalRuns=[{phases:[{id:'0',kind:'work',exerciseId:'burpee',durationMs:30000,weightKg:12},{id:'1',kind:'rest',durationMs:10000}],results:[{phaseId:'0',durationMs:30000,status:'completed'},{phaseId:'1',durationMs:10000,status:'completed'}]}];
p=progress([legacyInterval],{block:'anaerobic',exerciseId:'burpee',metric:'weight',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,12);
p=progress([legacyInterval],{block:'anaerobic',exerciseId:'burpee',metric:'restMs',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,10000);
const carries=[w('2026-11-25',sec('capacity',ex('farmer',[{weightKg:20,distanceM:50},{weightKg:30,distanceM:60}])) )];
p=progress(carries,{block:'capacity',exerciseId:'farmer',metric:'distance',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.equal(p.points[0].value,50);
const formats=[w('2026-11-25',sec('lower',ex('squat',[{weightKg:80,reps:5}],{format:'sets'}),ex('squat',[{weightKg:80,reps:5}],{format:'continuous'})))];
p=progress(formats,{block:'lower',exerciseId:'squat',metric:'reps',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);
const clean=[w('2026-11-25',sec('skill',ex('clean',[{weightKg:60,reps:1}])))];
p=progress(clean,{block:'skill',exerciseId:'clean',metric:'weight',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,60);
const legacyBody=[w('2026-11-25',sec('upper',ex('pullup',[{reps:5},{reps:5,addedWeightKg:10}])) )];
p=progress(legacyBody,{block:'upper',exerciseId:'pullup',metric:'reps',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.ok(p.protocols.some(v=>v.label.includes('weighted')));
const legacyRun={...run,runningRuns:[{segments:[{durationMs:36000,speedKmh:10}],correctedDistanceM:200}]};
p=progress([legacyRun],{block:'endurance',exerciseId:'run',metric:'distance',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,200);
const notes=[w('2026-11-25',sec('lower',ex('squat',[{weightKg:90,reps:5},{note:'Заметка'}])))];
a=week('2026-11-23',notes,plans,refs);assert.equal(a.goals[0].fact,5);
console.log('PASS: independent gate regressions: group rounds, metric evidence, controls, legacy, comparable protocols and notes.');
const failed=[w('2026-11-25',sec('skill',ex('barbell-snatch',[{weightKg:80,reps:0}])))];
a=week('2026-11-23',failed,planFor('barbell-snatch','successfulAttempts'),[]);assert.equal(a.goals[0].fact,0);
const noAttempts=[w('2026-11-25',sec('lower',ex('squat',[{weightKg:90,reps:5}])))];
a=week('2026-11-23',noAttempts,planFor('squat','successfulAttempts'),refs);assert.equal(a.goals[0].fact,null);
const correctionOnly=w('2026-11-25',sec('endurance'));correctionOnly.runningRuns=[{segments:[],corrections:{activeMs:1000,distanceM:5}}];
a=week('2026-11-23',[correctionOnly],planFor('run','distanceM'),[]);assert.equal(a.goals[0].fact,null);
const controlWorkout=(date,duration,reps)=>{const x=w(date,sec('anaerobic',ex('burpee',[{id:'m'+date,reps,note:'Контрольный замер · раунд 1'}])));x.intervalRuns=[{phases:[{id:'0',kind:'work',exerciseId:'burpee',round:1,durationMs:duration}],results:[{phaseId:'0',status:'completed',durationMs:duration}]}];return x;};
const controls=[controlWorkout('2026-11-23',10000,8),controlWorkout('2026-11-25',60000,15)];
p=progress(controls,{block:'anaerobic',exerciseId:'burpee',metric:'reps',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.equal(p.points.length,1);
const ambiguous=controlWorkout('2026-11-23',10000,8);ambiguous.intervalRuns.push({...ambiguous.intervalRuns[0]});ambiguous.sections[0].exercises[0].records.push({id:'m2',reps:9,note:'Контрольный замер · раунд 1'});
p=progress([ambiguous],{block:'anaerobic',exerciseId:'burpee',metric:'reps',period:'week',end:'2026-11-29'});assert.equal(p.protocols.length,2);assert.ok(p.protocols.every(v=>v.label.includes('связь не определена')));
console.log('PASS: observed failed attempts, missing attempts/segments, and interval control attribution.');

const partialControl=controlWorkout('2026-11-23',60000,8);
partialControl.intervalRuns[0].results[0]={phaseId:'0',status:'interrupted',durationMs:10000};
const fullControl=controlWorkout('2026-11-25',60000,15);
const anotherFullControl=controlWorkout('2026-11-27',60000,16);
const controlOptions={block:'anaerobic',exerciseId:'burpee',metric:'reps',period:'week',end:'2026-11-29'};
p=progress([partialControl,fullControl,anotherFullControl],controlOptions);
assert.equal(p.protocols.length,2);
assert.match(p.protocols[0].label,/10 с/);
assert.deepEqual(Array.from(progress([partialControl,fullControl,anotherFullControl],{...controlOptions,protocol:p.protocols[1].key}).points,x=>x.value),[15,16]);

const skillLoads=[w('2026-11-25',sec('skill',
  ex('kb-snatch',[{weightKg:16,reps:5,sets:2}],{recording:h.recording.defaults['kb-snatch']}),
  ex('kb-rotational-swing',[{weightKg:10,reps:8,weightBasis:'perImplement'}],{recording:h.recording.defaults['kb-rotational-swing']}),
  ex('kb-jerk',[{weightKg:16,reps:0},{weightKg:12,reps:4}])
))];
const skill={block:'skill',period:'week',end:'2026-11-29'};
for(const metric of ['volume','workingVolume']) {
  assert.equal(progress(skillLoads,{...skill,exerciseId:'kb-snatch',metric}).points[0]?.value,160);
  assert.equal(progress(skillLoads,{...skill,exerciseId:'kb-rotational-swing',metric}).points[0]?.value,80);
}
assert.equal(progress(skillLoads,{...skill,exerciseId:'kb-jerk',metric:'weight'}).points[0]?.value,12);
assert.equal(progress(skillLoads,{...skill,exerciseId:'kb-snatch',metric:'successRate'}).points.length,0);

const manyRecords=Array.from({length:400},(_,i)=>({id:'record-'+i,weightKg:i+1,reps:1}));
const largeHistory=Array.from({length:500},(_,i)=>({...w('2026-11-25',sec('lower',ex('squat',manyRecords))),id:'workout-'+i}));
assert.equal(progress(largeHistory,{block:'lower',exerciseId:'squat',metric:'weight',end:'2026-11-29'}).points[0]?.value,400);
assert.deepEqual(Array.from(h.analytics.exerciseOptions(largeHistory,'lower'),x=>x.id),['squat']);
assert.equal(h.model.metrics({exerciseId:'squat',records:largeHistory.flatMap(x=>x.sections[0].exercises[0].records)}).weightKgMax,400);
console.log('PASS: observed interval comparability, skill profiles and large history.');
