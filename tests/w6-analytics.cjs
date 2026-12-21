'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const c=vm.createContext({window:{}});
for(const f of ['data','timing','running-engine','storage-model','model','history-facts','simple-stats','weekly-plan','weekly-storage','analytics','analytics-export']){vm.runInContext(fs.readFileSync(f+'.js','utf8'),c);if(f==='data')c.Hybrid=c.window.Hybrid;}
const h=c.Hybrid, {week,progress}=h.analytics;
const ex=(id,records,extra={})=>({exerciseId:id,name:id,records,...extra}), sec=(id,...exercises)=>({id,exercises});
const w=(date,...sections)=>({id:date,date,sections});
const history=[w('2026-11-23',sec('lower',ex('squat',[{weightKg:70,reps:5},{weightKg:90,reps:5}])),sec('upper',ex('pullup',[{bodyweightMode:'self',reps:5}]))),w('2026-11-24',sec('skill',ex('barbell-snatch',[{weightKg:70,reps:1},{weightKg:90,reps:0}])) )];
const plans=[{weekStart:'2026-11-23',revisions:[{status:'approved',plannedSessions:4,goals:[{exerciseId:'squat',metric:'reps',target:10}]}]}];
let a=week('2026-11-23',history,plans,[]);assert.equal(a.sessions.fact,2);assert.equal(a.sessions.target,4);assert.equal(a.goals[0].fact,10);assert.equal(a.totalSeconds,null);assert.equal(a.days[0].count,1);
const refs=[{weekStart:'2026-11-23',exerciseId:'squat',algorithmVersion:1,windowDays:21,sourceKind:'recent',sourceDate:'2026-11-20',referenceWeightKg:100,thresholdRatio:.8,thresholdWeightKg:80}];
a=week('2026-11-23',history,plans,refs);assert.equal(a.goals[0].fact,10);assert.equal(a.goals[0].total,10);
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
a=week('2026-11-23',[run],oneCorrectionPlan,refs);assert.equal(a.goals[0].fact,250);assert.equal(a.goals[0].percent,50);
console.log('PASS: protocol isolation, history immutability and weekly running segments match W5.');

p=progress([interval],{block:'anaerobic',exerciseId:'burpee',metric:'rounds',period:'week',end:'2026-11-29'});assert.equal(p.points[0].value,0);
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
a=week('2026-11-23',[correctionOnly],planFor('run','distanceM'),[]);assert.equal(a.goals[0].fact,5);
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
assert.equal(progress(largeHistory,{block:'lower',exerciseId:'squat',metric:'weight',end:'2026-11-29'}).points.reduce((best,point)=>Math.max(best,point.value),-Infinity),400);
assert.deepEqual(Array.from(h.analytics.exerciseOptions(largeHistory,'lower'),x=>x.id),['squat']);
assert.equal(h.model.metrics({exerciseId:'squat',records:largeHistory.flatMap(x=>x.sections[0].exercises[0].records)}).weightKgMax,400);
console.log('PASS: observed interval comparability, skill profiles and large history.');

const day = '2026-11-25';
const strengthA = { ...w(day, sec('lower', ex('squat', [{ weightKg: 80, reps: 5, sets: 3 }]))), id: 'strength-a' };
const strengthB = { ...w(day, sec('lower', ex('squat', [{ weightKg: 80, reps: 4 }]))), id: 'strength-b' };
const strengthPoints = progress([strengthA,strengthB],{block:'lower',exerciseId:'squat',metric:'reps',end:day}).points;
assert.deepEqual(Array.from(strengthPoints, point=>[point.workoutId,point.value]),[['strength-a',5],['strength-b',4]]);
assert.equal(week('2026-11-23',[strengthA,strengthB],planFor('squat','reps')).goals[0].fact,19);
const farmer = distanceM=>w(day,sec('capacity',ex('farmer',[{weightKg:24,distanceM,sets:3}])));
assert.equal(week('2026-11-23',[farmer(undefined)],planFor('farmer','distanceM')).goals[0].fact,null);
assert.equal(week('2026-11-23',[farmer(0)],planFor('farmer','distanceM')).goals[0].fact,0);
assert.equal(week('2026-11-23',[farmer(20)],planFor('farmer','distanceM')).goals[0].fact,60);
assert.equal(progress([farmer(20)],{block:'capacity',exerciseId:'farmer',metric:'distance',end:day}).points[0].value,20);
const runningPair = {...run,runningRuns:[
  {...run.runningRuns[0],id:'run-a'},
  {...run.runningRuns[0],id:'run-b',corrections:{activeMs:36000,distanceM:50}}
]};
const runSeries=progress([runningPair],{block:'endurance',exerciseId:'run',metric:'speed',end:day,allSeries:true});
assert.deepEqual(Array.from(runSeries.allSeries.flatMap(series=>series.points),
  point=>[point.sourceId,point.value]),[['run-a',12.5],['run-b',5]]);
assert.equal(runSeries.protocols.length,2);
assert.equal(runSeries.comparable,false);
assert.equal(week('2026-11-23',[runningPair],planFor('run','distanceM')).goals[0].fact,300);
const explicit = {...interval, sections:[sec('anaerobic',ex('burpee',[{
  id:h.historyFacts.intervalMeasurementId('observed','0','manual'),durationSec:20,reps:5
}]))], intervalRuns:[{...interval.intervalRuns[0],id:'observed',results:[{phaseId:'0',durationMs:20000,status:'interrupted'}]}]};
assert.equal(week('2026-11-23',[explicit],planFor('burpee','activeMs')).goals[0].fact,20000);
assert.equal(week('2026-11-23',[explicit],planFor('burpee','reps')).goals[0].fact,5);
console.log('PASS: shared execution and progress facts, per-workout strength, per-set carry, and per-run corrections.');

const session=(id,date,block,exerciseId,records,extra={})=>({...w(date,sec(block,ex(exerciseId,records,extra))),id});
const result=(history,block,exerciseId,metric,options={})=>progress(history,{
  block,exerciseId,metric,end:'2027-01-03',period:'rolling28',allSeries:true,...options
});
const lifted = [
  session('lift-1','2026-12-29','skill','barbell-snatch',[
    {weightKg:70,weightBasis:'total',attempts:{successful:1,failed:1}},{weightKg:95,weightBasis:'total'}
  ]),
  session('lift-2','2027-01-02','skill','barbell-snatch',[
    {weightKg:70,weightBasis:'total',attempts:{successful:3,failed:1}},
    {weightKg:75,weightBasis:'total',attempts:{successful:1,failed:0}}
  ])
];
assert.deepEqual(Array.from(result(lifted,'skill','barbell-snatch','weight').points,point=>point.value),[70,75]);
const attempts=result(lifted,'skill','barbell-snatch','successRate');
assert.deepEqual(Array.from(attempts.points,point=>[point.value,point.successful,point.failed]),[[50,1,1],[75,3,1]]);
assert.equal(attempts.observations,6);
assert.equal(attempts.unknownAttempts.length,1);
assert.deepEqual(Array.from(result(lifted,'skill','barbell-snatch','failedAttempts').points,point=>point.value),[1,1]);
const muscle=result([session('muscle','2027-01-02','skill',h.muscleUpId,[
  {bodyweightMode:'self',reps:5},{bodyweightMode:'weighted',addedWeightKg:10,reps:3}
])],'skill',h.muscleUpId,'reps');
assert.equal(muscle.protocols.length,2);
assert.deepEqual(Array.from(muscle.allSeries.flatMap(series=>series.points),point=>point.value),[5,3]);
assert(!muscle.metrics.some(metric=>metric.id==='successRate'));
const explosiveData=[session('bar','2027-01-02','skill',h.explosiveLiftId,[
  {weightBasis:'total',weightKg:50,reps:3,sets:2},{weightBasis:'total',weightKg:50,reps:2}
])];
const explosive=result(explosiveData,'skill',h.explosiveLiftId,'reps');
assert.equal(explosive.points[0].value,8);
assert(!explosive.metrics.some(metric=>metric.id==='successRate'));
assert.equal(result(explosiveData,'skill',h.explosiveLiftId,'volume').points[0].value,400);
const powerExport=h.analyticsExport.build({history:explosiveData},'2027-01-02','2027-01-02T18:00:00Z');
assert.equal(powerExport.progress.exercises[0].periods[0].metrics.find(m=>m.id==='reps').series[0].points[0].value,8);
const strengthData=[
  session('s1','2026-12-28','upper','bench',[{weightKg:80,weightBasis:'total',reps:5}]),
  session('s2','2026-12-30','upper','bench',[{weightKg:80,weightBasis:'total',reps:5,sets:3},{weightKg:80,weightBasis:'total',reps:4}]),
  session('s3','2027-01-02','upper','bench',[{weightKg:85,weightBasis:'total',reps:5},{weightKg:80,weightBasis:'total',reps:6}])
];
assert.deepEqual(Array.from(result(strengthData,'upper','bench','reps').points,point=>point.value),[5,5,6]);
assert.deepEqual(Array.from(result(strengthData,'upper','bench','weight').points,point=>point.value),[80,80,85]);
assert.equal(result(strengthData,'upper','bench','volume',{period:'workout',workoutId:'s2'}).points[0].value,1520);
assert.equal(result(strengthData,'upper','bench','repsTotal',{period:'workout',workoutId:'s2'}).points[0].value,19);
const carries2=[
  session('c1','2026-12-30','capacity','farmer',[{weightKg:32,distanceM:20}],{recording:h.recording.defaults.farmer}),
  session('c2','2027-01-02','capacity','farmer',[{weightKg:32,distanceM:20,sets:3}],{recording:h.recording.defaults.farmer}),
  session('c3','2027-01-02','capacity','farmer',[{weightKg:32,distanceM:25}],
    {recording:{...h.recording.defaults.farmer,implements:1}})
];
assert.deepEqual(Array.from(result(carries2,'capacity','farmer','distance').points,point=>point.value),[20,20]);
assert.equal(result(carries2,'capacity','farmer','distance').protocols.length,2);
assert.deepEqual(Array.from(result(carries2,'capacity','farmer','distanceTotal').points,point=>point.value),[20,60]);
const burpees=(id,reps,workMs=30000,elapsedMs=30000,weightKg,standard=true)=>{
  const runId=standard?h.historyFacts.intervalRunId(id):id;
  const journal=reps==null?[]:[{id:h.historyFacts.intervalMeasurementId(runId,'0','journal'),reps,durationSec:elapsedMs/1000}];
  return {...session(id,'2027-01-02','anaerobic','burpee',journal),intervalRuns:[{
    id:runId,phases:[{id:'0',kind:'work',exerciseId:'burpee',round:1,durationMs:workMs,...(weightKg===undefined?{}:{weightKg})}],
    results:[{phaseId:'0',status:elapsedMs===workMs?'completed':'interrupted',durationMs:elapsedMs}]
  }]};
};
const intervalSamples=[burpees('e1',12),burpees('e2',15),burpees('e3',9,30000,27000),
  burpees('e4',18,40000,40000),burpees('e5',12,30000,30000,10),burpees('e6',null,30000,16000)];
const rate=result(intervalSamples,'anaerobic','burpee','workRate');
assert.equal(rate.protocols.length,4);
assert.deepEqual(Array.from(rate.points,point=>point.value),[24,30]);
assert.equal(rate.comparable,true);
assert.equal(result([burpees('old',12,30000,30000,undefined,false)],'anaerobic','burpee','workRate').comparable,false);
assert.equal(result([intervalSamples[5]],'anaerobic','burpee','workRate').points.length,0);
assert.equal(result([intervalSamples[5]],'anaerobic','burpee','activeMs').points[0].value,16000);
assert.equal(result([intervalSamples[5]],'anaerobic','burpee','rounds').points[0].value,0);
const duplicate=burpees('dedup',10);
duplicate.sections[0].exercises[0].records.push({id:h.historyFacts.intervalMeasurementId(duplicate.intervalRuns[0].id,'0','duplicate'),reps:10,durationSec:30});
assert.equal(result([duplicate],'anaerobic','burpee','reps').observations,1);
assert.equal(result([duplicate],'anaerobic','burpee','activeMs').points[0].value,30000);
const runners = {...w('2027-01-02',sec('endurance',ex('run',[{distanceM:200,durationSec:72}],{variant:'Непрерывно'}))),id:'r10',
 runningRuns:[
   {id:'t1',segments:[{durationMs:36000,speedKmh:10}],corrections:{activeMs:72000,distanceM:200}},
   {id:'t2',segments:[{durationMs:36000,speedKmh:10}],corrections:{distanceM:200}},
   {id:'t3',segments:[{durationMs:36000,speedKmh:10}],corrections:{distanceM:0}}
 ]};
const speeds=result([runners],'endurance','run','speed');
assert.equal(speeds.protocols.length,3);
assert.deepEqual(Array.from(speeds.allSeries.flatMap(series=>series.points).map(point=>point.value)).sort((a,b)=>a-b),[0,10,10,20]);
const weeklyRun=result([runners],'endurance','run','weeklyDistance',{period:'calendarWeek'});
assert.equal(weeklyRun.start,'2026-12-28');
assert.equal(weeklyRun.end,'2027-01-03');
assert.equal(weeklyRun.allSeries.find(series=>series.label.includes('дорожка')).points[0].value,400);
const dateScope=result([
  session('outside-old','2026-12-06','lower','squat',[{weightKg:70,reps:5}]),
  session('first','2026-12-07','lower','squat',[{weightKg:80,reps:5}]),
  session('last','2027-01-03','lower','squat',[{weightKg:85,reps:5}]),
  session('outside-new','2027-01-04','lower','squat',[{weightKg:90,reps:5}])
 ],'lower','squat','weight');
assert.equal(dateScope.start,'2026-12-07');
assert.equal(dateScope.end,'2027-01-03');
assert.deepEqual(Array.from(dateScope.points,point=>point.workoutId),['first','last']);
const beforeAnalysis=JSON.stringify(strengthData);
const amendedStrength=structuredClone(strengthData);
amendedStrength[2].sections[0].exercises[0].records[0].weightKg=89;
assert.equal(result(amendedStrength,'upper','bench','weight').points.at(-1).value,89);
assert.equal(JSON.stringify(strengthData),beforeAnalysis);
assert.equal(result(strengthData,'upper','bench','weight',{plans:[]}).points.at(-1).value,
  result(strengthData,'upper','bench','weight',{plans:[{revisions:[{goals:[]}]}]}).points.at(-1).value);
console.log('PASS: A–F results, exact comparability, interval evidence, calendar boundaries and corrected history.');

const scopedIds = session('scoped','2027-01-02','capacity','farmer',
  [{ id:'locally-scoped',weightKg:32,distanceM:5 }],{id:'carry-entry-1',recording:h.recording.defaults.farmer});
scopedIds.sections[0].exercises.push(ex('farmer',[{ id:'locally-scoped',weightKg:32,distanceM:10 }],
  {id:'carry-entry-2',recording:h.recording.defaults.farmer}));
assert.deepEqual(Array.from(result([scopedIds],'capacity','farmer','distance').points,point=>point.value),[5,10]);
console.log('PASS: journal record identifiers remain scoped to their exercise entry.');

const releaseDate = '2026-11-25';
const releaseStart = '2026-11-23';
const releaseWorkout = (id, fields = {}) => ({ ...h.model.empty(), id, date: releaseDate,
  completedAt: releaseDate + 'T10:00:00Z', ...fields });
const releaseGoal = { block:'endurance', exerciseId:'run', mode:'treadmill', metric:'distanceM', target:250 };
const releaseRevision = { status:'approved', plannedSessions:1, goals:[releaseGoal] };
const releasePlan = { weekStart:releaseStart, revisions:[releaseRevision] };
const correctedWithoutSegments = h.model.validate(releaseWorkout('corrected-without-segments', {
  schemaVersion:3, sectionTiming:{ endurance:{ elapsedSec:0 } },
  lifecycle:{sessionId:'corrected-without-segments',state:'finished',timerVersion:1,elapsedMs:0}, runningVersion:1,
  runningRuns:[{id:'corrected-only',status:'finished',speedKmh:10,segments:[],
    corrections:{activeMs:72000,distanceM:250}}]
}),true);
const correctionInW5 = h.weeklyPlan.summarize(releaseStart,releaseRevision,[correctedWithoutSegments],[]).goals[0];
const correctionInW6 = week(releaseStart,[correctedWithoutSegments],[releasePlan]);
assert.equal(correctionInW5.fact,250);
assert.equal(correctionInW6.goals[0].fact,250);
assert.equal(correctionInW6.goals[0].percent,100);
assert.equal(correctionInW6.sessions.fact,1);

const staleAttempt = { id:'old-conflict',weightKg:80,weightBasis:'total',reps:0,attempts:{successful:1,failed:0} };
const staleHistory = releaseWorkout('stale-attempt');
staleHistory.sections[0].exercises.push({id:'stale-exercise',...ex('barbell-snatch',[staleAttempt])});
assert.throws(()=>h.model.validate(staleHistory,true),/Противоречивый исход/);
const readableStale = h.model.validateStored(staleHistory,true);
const staleLift = readableStale.sections[0].exercises[0];
assert.deepEqual({...h.model.attemptOutcome(staleLift,staleLift.records[0])},{successful:0,failed:0});
assert.equal(progress([readableStale],{block:'skill',exerciseId:'barbell-snatch',metric:'weight',end:releaseDate}).points.length,0);
assert.equal(progress([readableStale],{block:'skill',exerciseId:'barbell-snatch',metric:'successRate',end:releaseDate}).points.length,0);
const unknownLift = week(releaseStart,[readableStale],planFor('barbell-snatch','successfulAttempts')).goals[0];
assert.equal(unknownLift.fact,null);
const statuses = [
  [{reps:2,attempts:{successful:2,failed:1}},{successful:2,failed:1}],
  [{reps:0,attempts:{successful:0,failed:1}},{successful:0,failed:1}],
  [{reps:1},{successful:1,failed:0}],
  [{attempts:{successful:0,failed:0}},{successful:0,failed:0}],
  [{weightKg:70},{successful:0,failed:0}]
];
for(const [record,expected] of statuses){
  assert.deepEqual({...h.model.attemptOutcome(staleLift,record)},expected);
}
assert.deepEqual({...h.model.attemptOutcome({exerciseId:h.muscleUpId},{reps:0,attempts:{successful:0,failed:1}})},
  {successful:0,failed:0});

const modeWorkout = (id,record)=>{
 const item=releaseWorkout(id);
 item.sections[0].exercises.push({id:'muscle',...ex(h.muscleUpId,[{id:'one',...record}])});
 return h.model.validate(item,true);
};
const muscleModes = progress([modeWorkout('known-self',{reps:5,bodyweightMode:'self'}),modeWorkout('unknown-mode',{reps:7})],
 {block:'skill',exerciseId:h.muscleUpId,metric:'reps',end:releaseDate,allSeries:true});
assert.equal(muscleModes.protocols.length,2);
assert.deepEqual(Array.from(muscleModes.allSeries,series=>series.points[0].value),[5,7]);
assert.equal(muscleModes.allSeries[1].comparable,false);
const unconfirmedMode = modeWorkout('zero-without-mode',{reps:7,addedWeightKg:0});
const muscleGoal = {block:'skill',exerciseId:h.muscleUpId,metric:'successfulAttempts',target:7,intensity:{basis:'added',weightKg:0}};
const muscleExecution = h.weeklyPlan.summarize(releaseStart,{plannedSessions:1,goals:[muscleGoal]},[unconfirmedMode],[]).goals[0];
assert.equal(muscleExecution.fact,7);
assert.equal(muscleExecution.onTarget.fact,0);
assert.equal(muscleExecution.intensityVolumes.unknown,7);
console.log('PASS: corrected-only running, consistent attempt outcomes and isolated unknown muscle-up mode.');

const intervalAtRelease = workMs => h.model.validate(releaseWorkout(workMs ? 'work-measured' : 'prepare-only', {
  schemaVersion:3,intervalVersion:1,sectionTiming:{anaerobic:{elapsedSec:(5000+workMs)/1000}},
  lifecycle:{sessionId:workMs?'work-measured':'prepare-only',state:'finished',timerVersion:1,elapsedMs:5000+workMs},
  intervalRuns:[{id:'burpee-v1-release',status:'finished',phases:[{id:'0',kind:'prepare',durationMs:5000},
    {id:'1',kind:'work',durationMs:30000,exerciseId:'burpee',exerciseIndex:0,round:1}],
    results:[{phaseId:'0',status:'completed',durationMs:5000},
      ...(workMs?[{phaseId:'1',status:'interrupted',durationMs:workMs}]:[])]}]
}),true);
const intervalReleaseRevision={status:'approved',plannedSessions:2,goals:[{
  block:'anaerobic',exerciseId:'burpee',metric:'activeMs',target:30000
}]};
const intervalReleaseHistory=[intervalAtRelease(0),intervalAtRelease(3000)];
const intervalReleaseWeek=week(releaseStart,intervalReleaseHistory,[{weekStart:releaseStart,revisions:[intervalReleaseRevision]}]);
assert.equal(intervalReleaseWeek.sessions.fact,1);
assert.equal(intervalReleaseWeek.goals[0].fact,3000);
assert.equal(h.weeklyPlan.summarize(releaseStart,intervalReleaseRevision,intervalReleaseHistory,[]).goals[0].fact,3000);
console.log('PASS: interval preparation is excluded from session counts; interrupted measured work is retained.');

const analysisDay='2026-11-25',analysisStart='2026-11-23',stampedAt=analysisDay+'T12:00:00Z';
const analysisHistory=[
 w('2026-11-24',sec('upper',ex('bench',[{weightKg:75,reps:5},{weightKg:80,reps:15},
   {weightKg:82.5,reps:10},{reps:5}],{recording:h.recording.resolve({id:'bench'})}))),
 run,interval
];
const goal={block:'upper',exerciseId:'bench',metric:'reps',target:30,intensity:{weightKg:80,basis:'total'}};
const revisions=[{id:'one',status:'approved',plannedSessions:2,goals:[goal]},
 {id:'two',status:'approved',plannedSessions:2,goals:[{...goal,target:25}]}];
const analysisPlans=[{id:'one',weekStart:analysisStart,revisions}];
const analysisState={history:analysisHistory,plans:analysisPlans,references:[],revision:2,draft:{note:'transient'}};
const original=JSON.stringify(analysisState);
const json=JSON.parse(JSON.stringify(h.analyticsExport.build(analysisState,analysisDay,stampedAt)));
assert.equal(JSON.stringify(analysisState),original);
assert.equal(json.kind,'analytics');
assert.equal(json.asOf,analysisDay);
assert.equal(json.sourceRevision,2);
assert.equal(Object.hasOwn(json,'draft'),false);
const [planned,amended]=json.planExecution[0].revisions;
assert.equal(planned.goals[0].fact,35);
assert.equal(planned.goals[0].onTarget.fact,25);
assert.equal(planned.goals[0].intensityVolumes.unknown,5);
assert.equal(planned.completedGoals.fact,0);
assert.equal(amended.completedGoals.fact,1);
assert.deepEqual(planned.goals,JSON.parse(JSON.stringify(h.weeklyPlan.summarize(analysisStart,revisions[0],analysisHistory,[]).goals)));
assert.deepEqual(json.progress.weeks[0],JSON.parse(JSON.stringify(week(analysisStart,analysisHistory,analysisPlans,[]))));
for(const exercise of json.progress.exercises)for(const period of exercise.periods)for(const metric of period.metrics){
 const expected=progress(analysisHistory,{block:exercise.block,exerciseId:exercise.exerciseId,period:period.period,
   metric:metric.id,end:analysisDay,allSeries:true});
 assert.deepEqual(metric.series,JSON.parse(JSON.stringify(expected.allSeries)));
 assert.equal(metric.start,expected.start);
 assert.equal(metric.end,expected.end);
}
console.log('PASS: versioned analytical export preserves W5 evidence and matches W6 periods and comparable series.');

const complex = (id, restMs, transitionMs, weightKg) => {
  const phases = [
    {kind:'work', exerciseId:'kb-rotational-swing', exerciseIndex:0, round:1, durationMs:30000, restMs, weightKg},
    {kind:'rest', exerciseId:'kb-rotational-swing', exerciseIndex:0, round:1, durationMs:restMs},
    {kind:'transition', exerciseId:'burpee', exerciseIndex:1, round:1, durationMs:transitionMs},
    {kind:'work', exerciseId:'burpee', exerciseIndex:1, round:1, durationMs:30000, restMs}
  ].map((phase, index) => ({...phase, id:String(index)}));
  return {...w(day,sec('anaerobic')),id,intervalVersion:1,intervalRuns:[{
    id:'burpee-v1-'+id, phases, results:phases.map(phase=>({phaseId:phase.id,status:'completed',durationMs:phase.durationMs}))
  }]};
};
const intervalLoads = [complex('fast-change',15000,1000,16),complex('slow-change',15000,30000,16),
  complex('different-rest',20000,1000,16),complex('different-load',15000,1000,20),
  complex('unknown-load',15000,1000,undefined)];
const swingProgress = metric => progress(intervalLoads,{
  block:'anaerobic',exerciseId:'kb-rotational-swing',metric,period:'week',end:day,allSeries:true
}).allSeries;
assert.equal(swingProgress('activeMs').length,2);
const matchedSwing = swingProgress('activeMs').find(series=>series.points.length===4);
assert(matchedSwing.comparable);
assert.deepEqual(Array.from(matchedSwing.points,point=>point.loadsKg[0]),[16,16,20,null]);
assert.deepEqual(Array.from(swingProgress('weight').flatMap(series=>series.points.map(point=>point.value))).sort(),[16,16,16,20]);
assert(swingProgress('restMs').some(series=>series.points.length===4 && series.points.every(point=>point.value===15000)));
const swingGoal={block:'anaerobic',exerciseId:'kb-rotational-swing',metric:'activeMs',target:90000,
  intensity:{workMs:30000,restMs:15000,weightKg:16}};
const swingWeek=h.weeklyPlan.summarize(h.weeklyPlan.weekStart(day),{plannedSessions:5,goals:[swingGoal]},intervalLoads,[]);
assert.deepEqual(JSON.parse(JSON.stringify(swingWeek.goals[0].intensityVolumes)),{exact:120000,different:30000,unknown:0});
console.log('PASS: independent transition time, base protocols, and measured interval load in W5/W6.');

const swing = 'kb-rotational-swing';
const legacyPhases = [
  ['prepare', 5000], ['work', 30000, 'burpee', 0, 1], ['rest', 15000, 'burpee', 0, 1],
  ['work', 30000, 'burpee', 0, 2], ['rest', 15000, 'burpee', 0, 2],
  ['work', 30000, 'burpee', 0, 3], ['rest', 25000, 'burpee', 0, 3],
  ['transition', 0, swing, 1, 1], ['work', 30000, swing, 1, 1], ['rest', 15000, swing, 1, 1],
  ['work', 30000, swing, 1, 2], ['rest', 15000, swing, 1, 2], ['work', 30000, swing, 1, 3]
].map(([kind,durationMs,exerciseId,exerciseIndex,round],index)=>({id:String(index),kind,durationMs,
  ...(exerciseId ? {exerciseId,exerciseIndex,round} : {})}));
const historical = {...w('2026-12-09',sec('anaerobic')), intervalVersion:1, intervalRuns:[{
  id:'burpee-v1-historical', status:'finished', phases:legacyPhases,
  results:[4911,29951,14985,29948,14966,26357,24908,0,29948,14972,29953,14958,29941].map(
    (durationMs,index)=>({phaseId:String(index),durationMs,status:index===7?'completed':'interrupted'}))
}]};
const historicalCopy=structuredClone(historical);
const legacySwingGoal={block:'anaerobic',exerciseId:swing,metric:'activeMs',target:90000,
  intensity:{workMs:30000,restMs:15000,weightKg:16}};
const legacyRevision={status:'approved',id:'legacy',plannedSessions:1,goals:[legacySwingGoal]};
const legacyStart='2026-12-07';
const runGoal = workout => h.weeklyPlan.summarize(legacyStart,legacyRevision,[workout],[]).goals[0];
assert.equal(runGoal(historical).onTarget.fact,90000);
assert.equal(runGoal(historical).onTarget.percent,100);
const historicalFacts = workout => Array.from(h.historyFacts.trainingFacts(workout))
  .filter(fact=>fact.source==='interval' && fact.phase.kind==='work');
assert.deepEqual(historicalFacts(historical).map(fact=>fact.values.calculatedActiveMs),[30000,30000,26357,30000,30000,30000]);
assert(historicalFacts(historical).every(fact=>fact.values.rounds===0));
assert.deepEqual(historical,historicalCopy);
assert.equal(runGoal(historical).measuredActiveMs,89842);
const legacyPlan={id:'december',weekStart:legacyStart,revisions:[legacyRevision]};
const legacyExport=workout=>h.analyticsExport.build({history:[workout],plans:[legacyPlan]},'2026-12-10','2026-12-10T09:00:00Z');
const exported=legacyExport(historical);
const phase8=exported.intervalPhases.find(phase=>phase.phaseId==='8');
assert.equal(phase8.calculation,'normalized');
assert.equal(phase8.measuredActiveMs,29948);
assert.equal(phase8.calculatedActiveMs,30000);
assert.equal(phase8.measuredStatus,'interrupted');
assert.equal(exported.planExecution[0].revisions[0].goals[0].onTarget.fact,90000);
const swingSeries = archive => archive.progress.exercises.find(exercise=>exercise.exerciseId===swing)
  .periods[0].metrics.find(metric=>metric.id==='activeMs').series[0];
assert.equal(swingSeries(exported).points[0].value,90000);
assert.equal(swingSeries(exported).points[0].measuredActiveMs,89842);
assert.deepEqual(Array.from(swingSeries(exported).points[0].loadsKg),[null]);

const corrected=structuredClone(historical);
corrected.intervalRuns[0].results[5].correction={durationMs:30000,status:'completed'};
corrected.intervalRuns[0].phases[8].weightKg=16;
const manual=legacyExport(corrected);
const thirdBurpee=manual.intervalPhases.find(phase=>phase.phaseId==='5');
assert.equal(thirdBurpee.measuredActiveMs,26357);
assert.equal(thirdBurpee.measuredStatus,'interrupted');
assert.equal(thirdBurpee.calculation,'manual');
assert.equal(thirdBurpee.calculatedActiveMs,30000);
assert.equal(thirdBurpee.status,'completed');
assert.equal(historicalFacts(corrected).find(fact=>fact.phase.id==='5').values.rounds,1);
assert.equal(runGoal(corrected).onTarget.fact,90000);
assert.deepEqual(Array.from(swingSeries(manual).points[0].loadsKg),[16,null]);

const boundary=(durationMs,status,advanced=true)=> {
  const copy=structuredClone(historical);
  const run=copy.intervalRuns[0];
  Object.assign(run.results[1],{durationMs,status});
  if(!advanced)run.results.length=2;
  return historicalFacts(copy)[0].values.calculatedActiveMs;
};
assert.equal(boundary(29000,'completed',false),30000);
assert.equal(boundary(28999,'completed',false),28999);
assert.equal(boundary(29000,'interrupted'),30000);
assert.equal(boundary(28999,'interrupted'),28999);
assert.equal(boundary(29000,'interrupted',false),29000);
assert.equal(boundary(29000,'skipped'),29000);
assert.equal(boundary(0,'interrupted'),0);
const noSignature=structuredClone(historical);
noSignature.intervalRuns[0].results[11].status='skipped';
assert.equal(historicalFacts(noSignature).at(-1).values.calculatedActiveMs,29941);
console.log('PASS: historical interval evidence, one-second boundary, manual overrides, raw data, and unified export.');

{
 const id='trap-bar-farmer-carry';
 const carry=w('2026-12-07',sec('capacity',
  ex('farmer',[{weightKg:50,distanceM:80,weightBasis:'perImplement'}],{recording:h.recording.defaults.farmer}),
  ex(id,[{weightKg:100,distanceM:40,weightBasis:'total'}],{recording:h.recording.defaults[id]})));
 assert.equal(h.simpleStats.exercise([carry],id,{period:'all',end:carry.date})[0].metrics.carryVolume,4000);
 const carryGoal={block:'capacity',exerciseId:id,metric:'distanceM',target:40,intensity:{basis:'total',weightKg:100}};
 const carryFact=h.weeklyPlan.summarize(carry.date,{plannedSessions:1,goals:[carryGoal]},[carry],[]).goals[0];
 assert.equal(carryFact.onTarget.fact,40);
 assert.equal(carryFact.intensityVolumes.exact,40);
 assert.equal(progress([carry],{block:'capacity',exerciseId:id,metric:'weight',period:'all',end:carry.date}).points[0].value,100);

 const session=(date,count,restMs)=>{
  const phases=[],results=[];
  for(let round=1;round<=count;round++){
   for(const kind of round===count?['work']:['work','rest']){
    const durationMs=kind==='work'?30000:restMs,id=String(phases.length);
    phases.push({id,kind,durationMs,exerciseId:'interval-run',exerciseIndex:0,round,...(kind==='work'?{restMs}:{})});
    results.push({phaseId:id,durationMs,status:'completed'});
   }
  }
  return {...w(date,sec('anaerobic')),intervalVersion:1,intervalRuns:[{id:date,status:'finished',phases,results}]};
 };
 const eight=session('2026-12-07',8,60000),other=session('2026-12-08',2,15000),ten=session('2026-12-09',10,60000);
 const goal={block:'anaerobic',exerciseId:'interval-run',metric:'activeMs',target:300000,intensity:{workMs:30000,restMs:60000}};
 const continuous={block:'endurance',exerciseId:'run',mode:'treadmill',metric:'distanceM',target:5000};
 const revision={status:'approved',plannedSessions:2,goals:[goal,continuous]};
 const summary=h.weeklyPlan.summarize(eight.date,revision,[eight,other],[]);
 assert.equal(summary.goals[0].onTarget.fact,240000);
 assert.equal(summary.goals[0].onTarget.percent,80);
 assert.equal(summary.goals[0].intensityVolumes.different,60000);
 assert.equal(summary.goals[1].fact,0);
 assert.equal(h.weeklyPlan.completedGoals(summary.goals).fact,0);
 const mixed=[eight,other,ten,{...run,date:ten.date}];
 for(const metric of ['activeMs','rounds']){
  const result=progress(mixed,{exerciseId:goal.exerciseId,block:goal.block,metric,period:'all',end:ten.date,allSeries:true});
  assert.deepEqual(Array.from(result.metrics,m=>m.id),['activeMs','rounds','restMs','totalMs','distance','workDistanceM','restDistanceM','speed','reps','weeklyReps']);
  assert.equal(result.allSeries.length,2);
  assert.deepEqual(Array.from(result.allSeries.find(s=>s.points.length===2).points,p=>p.value),
   metric==='activeMs'?[240000,300000]:[8,10]);
 }
 const report=h.analyticsExport.build({history:mixed,plans:[]},ten.date,'2026-12-09T12:00:00Z');
 assert.equal(report.intervalPhases.length,20);
 assert(report.intervalPhases.every(phase=>!('loadKg' in phase)&&!('reps' in phase)));
 assert.equal(h.simpleStats.frequency(mixed,ten.date).get('interval-run').count28,3);
 console.log('PASS: independent trap-bar carry, work/rest qualification, comparable rounds and isolated running export.');
}

{
 const plan=JSON.parse(fs.readFileSync('examples/weekly-plan-2026-12-21.json','utf8'));
 const exerciseId='interval-run',block='anaerobic',start=plan.weekStart;
 const sprints=reps=>ex(exerciseId,[{reps}],{recording:h.recording.create('repetitions')});
 const one=w(start,sec('upper',ex('pullup',[
  {bodyweightMode:'weighted',addedWeightKg:35,reps:5,sets:2},
  {bodyweightMode:'weighted',addedWeightKg:20,reps:6},
  {bodyweightMode:'self',reps:8,sets:2},{reps:9}
 ])),sec(block,sprints(3)));
 const two=w('2026-12-22',sec(block,sprints(5)));
 const speeds={workSpeedKmh:18,restSpeedKmh:9};
 const work={kind:'work',exerciseId,durationMs:10000,restMs:5000,speeds};
 const run={id:'timed',phases:[{...work,id:'0'},{kind:'rest',id:'1',exerciseId,durationMs:5000},{...work,id:'2'}],
  results:[{phaseId:'0',durationMs:10000,status:'completed'},{phaseId:'1',durationMs:2000,status:'interrupted'},
   {phaseId:'2',durationMs:3000,status:'interrupted'}]};
 one.intervalRuns=[run];
 const goal={exerciseId,block,metric:'activeMs',target:13000,intensity:{workMs:10000,restMs:5000,...speeds}};
 const rows=(goals)=>h.weeklyPlan.summarize(start,{...plan,goals},[one,two],[]).goals;
 const targets=plan.goals.slice(5,7);
 for(const pair of [targets,targets.slice().reverse()]){
  const values=rows(pair);
  for(const item of values)assert.equal(item.onTarget.fact,item.target);
  assert.equal(values.reduce((sum,g)=>sum+g.fact,0),26);
 }
 assert.equal(rows([targets[1]])[0].onTarget.fact,32);
 assert.equal(rows([plan.goals[9],goal])[0].fact,8);
 assert.equal(rows([plan.goals[9],goal])[1].onTarget.fact,13000);
 const points=metric=>Array.from(progress([one,two],{exerciseId,block,metric,period:'all',end:two.date}).points,p=>p.value);
 assert.deepEqual(points('reps'),[3,5]);
 assert.deepEqual(points('weeklyReps'),[8]);
 assert.deepEqual(points('distance'),[70]);
 assert.deepEqual(points('speed'),[16.8]);
 assert.deepEqual(points('rounds'),[1]);
 run.results[0].correction={durationMs:6000,status:'interrupted'};
 run.results[1].correction={durationMs:1000};
 speeds.restSpeedKmh=0;
 assert.deepEqual(points('totalMs'),[10000]);
 assert.deepEqual(points('rounds'),[0]);
 assert.deepEqual(points('distance'),[45]);
 assert.deepEqual(points('speed'),[16.2]);
 assert.equal(rows([goal])[0].onTarget.fact,0);
 const report=h.analyticsExport.build({history:[one,two]},two.date,'2026-12-23T00:00:00Z');
 assert.equal(report.intervalPhases[0].estimate.restDistanceM,0);
 assert.equal(report.intervalPhases[0].estimate.workDistanceM,30);
 delete run.phases[0].speeds;
 assert.equal(rows([goal])[0].intensityVolumes.unknown,6000);
 assert.equal(rows([{...goal,intensity:{workMs:10000,restMs:5000}}])[0].onTarget.fact,9000);
 assert.equal([...h.historyFacts.trainingFacts(one)][0].estimate.distanceM,null);
 assert.equal(progress([one],{exerciseId,block,metric:'activeMs',period:'all',end:start}).protocols.length,2);
 console.log('PASS: independent load thresholds, separated sprints, partial phases, corrections, weighted speed and legacy protocols.');
}

{
 const goal=JSON.parse(fs.readFileSync('examples/weekly-plan-2026-12-21-revised.json','utf8')).goals.find(g=>g.exerciseId==='press');
 const old=w('2026-12-21',sec('strength',ex('press',[{weightKg:50,reps:3}],{name:'Жим стоя'})));
 const current=w('2026-12-22',sec('upper',ex('press',[{weightKg:50,reps:3}],{recording:h.recording.defaults.press})));
 const history=[old,current];
 const summary=h.weeklyPlan.summarize(old.date,{plannedSessions:2,goals:[goal]},history,[]);
 assert.equal(summary.goals[0].onTarget.fact,6);
 const result=progress(history,{exerciseId:'press',block:'upper',metric:'volume',period:'all',end:current.date,allSeries:true});
 assert.deepEqual(Array.from(result.allSeries.flatMap(series=>series.points),point=>point.value),[150,150]);
 assert.equal(old.sections[0].exercises[0].name,'Жим стоя');
 console.log('PASS: press retains both legacy strength and current upper results in W5 and W6.');
}
