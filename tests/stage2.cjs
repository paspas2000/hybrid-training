const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto'),cp=require('node:child_process');
const ctx={window:{},crypto};vm.createContext(ctx);vm.runInContext(fs.readFileSync('data.js','utf8'),ctx);ctx.Hybrid=ctx.window.Hybrid;vm.runInContext(fs.readFileSync('model.js','utf8'),ctx);const m=ctx.Hybrid.model;
for(const file of ['data.js','model.js','app.js','service-worker.js'])cp.execFileSync(process.execPath,['--check',file]);
const workout=m.empty();workout.id='test';workout.completedAt='2026-10-27T10:00:00Z';workout.sections[0].exercises.push({id:'e',exerciseId:'barbell-snatch',name:'Рывок',note:'',records:[{id:'r1',weightKg:60,reps:1},{id:'r2',weightKg:74,attempts:{successful:2,failed:1},kind:'working'},{id:'r3',attempts:{successful:0,failed:2}}]});
const valid=m.validate(workout,true);assert(!valid.sections[0].exercises[0].records[0].attempts);assert.equal(valid.sections[0].exercises[0].records.length,3);
assert.equal(JSON.stringify(m.validate(JSON.parse(JSON.stringify(valid)),true)),JSON.stringify(valid));
const metrics=m.metrics(valid.sections[0].exercises[0]);assert.equal(metrics.totalAttempts,6);assert.equal(metrics.successfulAttempts,3);assert.equal(metrics.failedAttempts,3);assert.equal(metrics.successRate,50);assert.equal(metrics.volume,60);
assert.equal(m.dailyMetrics([valid,valid],'barbell-snatch')[0].metrics.successRate,50);
for(const attempts of [{successful:-1,failed:0},{successful:1.5,failed:0},{successful:1},{successful:true,failed:0},{successful:' ',failed:0},{successful:1,failed:0,total:4}]){const bad=structuredClone(workout);bad.sections[0].exercises[0].records[1].attempts=attempts;assert.throws(()=>m.validate(bad,true))}
const old=m.legacy({date:'2026-10-26',items:[{id:'old',sectionId:'strength',exerciseId:'squat',name:'Присед',sets:'3',reps:'5',weight:'80',time:'',note:''}],note:''});assert.equal(old.sections.find(s=>s.id==='strength').exercises[0].records.length,3);assert.equal(m.metrics(old.sections.find(s=>s.id==='strength').exercises[0]).volume,1200);assert.equal(m.metrics(old.sections.find(s=>s.id==='strength').exercises[0]).successRate,undefined);
const mixed=structuredClone(workout);mixed.sections[1].exercises.push({id:'s',exerciseId:'pullup',name:'Подтягивания',note:'',records:[{id:'p',reps:5,addedWeightKg:16,bodyweightMode:'weighted'}]});mixed.sections.find(s=>s.id==='endurance').exercises.push({id:'run',exerciseId:'run',name:'Бег',note:'',records:[{id:'b',durationSec:1200,distanceM:3400}]});mixed.groups=[{id:'g',name:'Комплекс',rounds:5,sectionId:'capacity',result:{id:'gr',durationSec:600},roundResults:[{id:'round',round:1,reps:15}]}];m.validate(mixed,true);assert.equal(m.metrics(mixed.sections.find(s=>s.id==='endurance').exercises[0]).pace,1200/3400*1000/60);assert.equal(m.template({id:'t',name:'Шаблон',createdAt:valid.completedAt,workout:valid}).workout.sections[0].exercises[0].records[1].attempts.successful,2);
const legacyItem = {
  sectionId: 'strength', exerciseId: 'squat', name: 'Присед',
  sets: '2', reps: '5', weight: '80', time: '', note: ''
};
const longWorkoutId = 'x'.repeat(149) + 'Я';
const legacyWorkout = {
  id: longWorkoutId, date: '2026-10-26', completedAt: '2026-10-26T10:00:00Z',
  items: [legacyItem, legacyItem, { ...legacyItem, id: 'explicit' }]
};
const legacyExercises = w => w.sections.find(section => section.id === 'strength').exercises;
const normalized = m.legacy(legacyWorkout, true);
assert.equal(JSON.stringify(m.legacy(legacyWorkout, true)), JSON.stringify(normalized));
const [first, second, explicit] = legacyExercises(normalized);
assert.equal(normalized.id, longWorkoutId);
assert.notEqual(first.id, second.id);
assert.equal(new Set([first, second].flatMap(e => e.records.map(r => r.id))).size, 4);
assert.equal(explicit.id, 'explicit');
assert.equal(explicit.records[0].id, 'explicit:record:1');
const otherWorkout = m.legacy({ ...legacyWorkout, id: 'x'.repeat(149) + 'Ю' }, true);
assert.notEqual(legacyExercises(otherWorkout)[0].id, first.id);

const collidingSource = { ...legacyWorkout, items: [legacyItem, { ...legacyItem, id: first.id }] };
const collision = m.legacy(collidingSource, true);
assert.equal(JSON.stringify(m.legacy(collidingSource, true)), JSON.stringify(collision));
const [generated, reserved] = legacyExercises(collision);
assert.notEqual(generated.id, reserved.id);
assert.equal(reserved.id, first.id);

const longExerciseId = 'x'.repeat(139);
const longExercise = { ...legacyWorkout, items: [{ ...legacyItem, id: longExerciseId }] };
const normalizedLong = m.legacy(longExercise, true);
assert.equal(JSON.stringify(m.legacy(longExercise, true)), JSON.stringify(normalizedLong));
assert.equal(legacyExercises(normalizedLong)[0].id, longExerciseId);
assert.equal(legacyExercises(normalizedLong)[0].records[0].id, longExerciseId + ':record:1');

const legacyDraft = { date: '', items: [legacyItem, legacyItem] };
const draft = m.legacy(legacyDraft);
assert.equal(JSON.stringify(legacyExercises(m.legacy(legacyDraft))), JSON.stringify(legacyExercises(draft)));
assert.notEqual(legacyExercises(draft)[0].id, legacyExercises(draft)[1].id);

console.log('PASS: model, legacy ID stability, old/new JSON roundtrip, attempts validation, analytics and template compatibility.');
