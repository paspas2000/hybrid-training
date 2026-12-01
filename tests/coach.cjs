const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');const c={window:{},crypto};vm.createContext(c);for(const f of ['data.js','model.js','coach.js']){vm.runInContext(fs.readFileSync(f,'utf8'),c);if(f==='data.js')c.Hybrid=c.window.Hybrid}const h=c.Hybrid,k=h.coach,profiles=k.profiles([]),today='2026-10-27';
const work=(id,date,exerciseId='squat')=>{const w=h.model.empty();w.id=id;w.date=date;w.completedAt=date+'T10:00:00Z';w.sections[1].exercises.push({id:'e',exerciseId,name:'Название',note:'',records:[{id:'r',reps:5}]});return w};
const hist=[work('1','2026-10-25'),work('2','2026-10-23'),work('3','2026-10-21')];assert.equal(k.analyze(hist,profiles).patterns.squat,3);
const duplicate=work('d',today);duplicate.sections[1].exercises.push({...duplicate.sections[1].exercises[0],id:'other',exerciseId:'front-squat'});assert.equal(k.analyze([duplicate],profiles).patterns.squat,1);
const custom={id:'custom:test',name:'Новое движение',sectionId:'strength',fields:['reps'],profile:{patterns:['verticalPull'],primaryQualities:['relativeStrength']},status:'main'};
const expanded=k.profiles([custom]);assert(expanded.some(profile=>profile.id===custom.id&&profile.patterns.includes('verticalPull')));
assert.throws(()=>k.validateProfile({patterns:['fake']}));const unknown=k.profiles([{id:'custom:unknown',name:'Unknown',sectionId:'strength',fields:['reps'],equipment:''}]).find(p=>p.id==='custom:unknown');assert.equal(unknown.patterns.length,0);assert.equal(unknown.primaryQualities.length,0);
for(const ids of [['squat','front-squat','zercher-squat'],['clean','barbell-jerk','clean-and-jerk'],['kb-snatch','kb-jerk','kb-swing','kb-long-cycle'],['press','bench','dip','push-press']]){assert.equal(new Set(ids.map(id=>profiles.find(p=>p.id===id).id)).size,ids.length)}
const swingId='kb-rotational-swing';
const swing=profiles.find(profile=>profile.id===swingId);
assert.deepEqual(Array.from(swing.patterns),['rotation']);
assert.deepEqual(Array.from(swing.primaryQualities),['power']);
assert.deepEqual(Array.from(swing.secondaryQualities),['coordination','strengthEndurance']);
assert.deepEqual(Array.from(profiles.find(profile=>profile.id==='suitcase-carry').patterns),['carry','antiLateralFlexion']);
assert.deepEqual(Array.from(k.validateProfile({patterns:['antiRotation']}).patterns),['antiRotation']);
const windowStart='2026-09-30',boundary=work('boundary',windowStart,swingId),later=work('later',today,swingId);
const excludeBefore=work('old','2026-09-29',swingId),excludeAfter=work('future','2026-10-28',swingId);
later.sections[1].exercises[0].records=[
 {id:'grouped',weightKg:12,reps:10,sets:3},
 {id:'planned',weightKg:16,reps:10,sets:4,pending:true},
 {id:'empty',sets:5},
 {id:'note-only',note:'Без результата'}
];
later.sections[1].exercises.push({id:'carry',exerciseId:'suitcase-carry',name:'Перенос в одной руке',
 records:[{id:'one',weightKg:24,distanceM:40,sets:2}]});
const load=k.analyze([boundary,later,excludeBefore,excludeAfter],profiles,{start:windowStart,end:today});
assert.equal(load.patterns.rotation,2);
assert.equal(load.patterns.carry,1);
assert.equal(load.patterns.antiLateralFlexion,1);
assert.equal(load.patterns.antiRotation,undefined);
assert.equal(load.totalSets,6);
const rotation=load.patternDetails.get('rotation');
assert.equal(rotation.lastDate,today);
assert.equal(rotation.sets,4);
assert.equal(rotation.exercises.get(swingId).sample.record.id,'grouped');
assert.equal(load.patternDetails.get('antiLateralFlexion').sets,2);
assert.equal(k.preferences,undefined);console.log('PASS: profile analysis, 28-day boundaries, grouped actual sets, distinct core patterns, and no doubled totals.');
