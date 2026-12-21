'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({ window: {}, TextEncoder });
for (const name of ['data', 'timing', 'storage-model', 'model', 'coach', 'history-facts', 'backup',
  'full-backup', 'weekly-plan', 'weekly-storage']) {
  vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), context, { filename: name + '.js' });
  if (name === 'data') context.Hybrid = context.window.Hybrid;
}

vm.runInContext(`
const { weeklyStorage, fullBackup, model } = Hybrid;
let nextId = 0;
const uid = () => 'id-' + ++nextId;
const today = '2026-11-25';
const at = today + 'T10:00:00Z';
const start = '2026-11-23';
const next = '2026-11-30';
const goals = [{ exerciseId: 'front-squat', metric: 'reps', target: 20 }];
const source = { ...model.empty(), id: 'workout', date: '2026-11-22', completedAt: '2026-11-22T11:00:00Z' };
source.sections.find(section => section.id === 'lower').exercises.push({ id: 'item', exerciseId: 'front-squat', name: 'Фронтальный присед',
  note: '', records: [{ id: 'record', reps: 3, weightKg: 100 }] });
const workout = model.validate(source, true);
const approved = weeklyStorage.confirm({}, start, 3, goals, [workout], today, uid, at);
const future = weeklyStorage.confirm(approved, next, 3, goals, [workout], today, uid, at);
const amended = weeklyStorage.confirm({ ...approved, ...future }, start, 2, [], [], today, uid, at);
const before = weeklyStorage.activate({ ...approved, ...future }, [], start);
const activated = weeklyStorage.activate({ ...approved, ...future }, [workout], next);
const deleted = weeklyStorage.activate({ ...approved, ...future,
  references: approved.references.map(ref => ({ ...ref, exerciseId: 'squat' })) }, [], next);
const recognized = weeklyStorage.activeReferences(deleted.references);
const recoverable = weeklyStorage.recoverable(approved, future, start);
const compatible = { ...approved.references[0], algorithmVersion: 2, windowDays: 28 };
const compatibleBackup = fullBackup.build({ revision: 1, history: [], conflicts: [], references: [compatible] }, at);
const storedCompatible = fullBackup.parse(fullBackup.serialize(compatibleBackup)).settings.references[0];
const noHistory = weeklyStorage.confirm({}, start, 2, [], [], today, uid, at);
const copy = { ...approved.references[0] };
const scope = { ...approved, ...future, references: activated.references, preferences: { collapsedHint: true },
  revision: 3, history: [workout], conflicts: [] };
const backup = fullBackup.build(scope, at);
globalThis.results = {
  approved, future, amended, before, activated, noHistory, deleted, recognized, recoverable, storedCompatible,
  invalid: [
    { ...copy, sourceDate: '2026-10-25' }, { ...copy, sourceDate: '2026-11-31' },
    { ...copy, thresholdWeightKg: 70 }, { ...copy, algorithmVersion: 3 },
    { ...copy, referenceWeightKg: 0, thresholdWeightKg: 0 }
  ].map(ref => weeklyStorage.activeReferences([ref]).length),
  roundTrip: JSON.stringify(fullBackup.parse(fullBackup.serialize(backup))),
  backup: JSON.stringify(backup),
  invalidPlan: () => weeklyStorage.confirm({}, '2026-11-16', 3, goals, [], today, uid, at)
};
`, context);

const { approved, future, amended, before, activated, noHistory, invalid, roundTrip, backup, invalidPlan,
  deleted, recognized, recoverable, storedCompatible } = context.results;
assert.equal(approved.references[0].thresholdWeightKg, 80);
assert.equal(future.references, undefined);
assert.equal(future.plans.length, 2);
assert.equal(amended.plans[0].id, approved.plans[0].id);
assert.equal(amended.plans[0].revisions.length, 2);
assert.equal(amended.plans[0].revisions[1].plannedSessions, 2);
assert.equal(amended.references, undefined);
assert.equal(before, null);
assert.equal(activated.references.length, 2);
assert.equal(activated.references[1].weekStart, '2026-11-30');
assert.equal(noHistory.references[0].sourceKind, 'none');
for (const count of invalid) assert.equal(count, 0);
assert.equal(deleted.references[1].exerciseId, 'squat');
assert.equal(deleted.references[1].sourceKind, 'stale');
assert.equal(recognized[1].thresholdWeightKg, 80);
assert.equal(recoverable.length, 1);
assert.equal(recoverable[0].plan.weekStart, '2026-11-30');
assert.equal(storedCompatible.algorithmVersion, 2);
assert.throws(invalidPlan, /текущую или следующую/);
assert.equal(roundTrip, backup);
console.log('Weekly plan storage and backup contracts passed.');

const typedPlanBackup = vm.runInContext(`
  const typed = weeklyStorage.confirm(approved, start, 3,
    [{block:'lower',exerciseId:'front-squat',metric:'reps',target:30,intensity:{basis:'total',weightKg:80}}],
    [workout], today, uid, at);
  fullBackup.build({...typed, revision:4, history:[workout], conflicts:[]}, at);
`, context);
assert.equal(typedPlanBackup.storageVersion,6);
assert.equal(typedPlanBackup.settings.plans[0].revisions.length,2);
assert.equal(typedPlanBackup.settings.plans[0].revisions[0].goals[0].target,20);
context.typedPlanBackup = typedPlanBackup;
const testBackup = expression => vm.runInContext(expression,context);
assert.equal(testBackup('fullBackup.parse(fullBackup.serialize(typedPlanBackup)).settings.plans[0].revisions[1].goals[0].intensity.weightKg'),80);
assert.throws(()=>testBackup('fullBackup.validate({...typedPlanBackup,storageVersion:5})'),/протокол хранилища v6/);
assert.throws(()=>testBackup('fullBackup.validate({...typedPlanBackup,storageVersion:99})'),/протокол хранилища/);
assert.throws(()=>testBackup('(({storageVersion,...rest})=>fullBackup.validate(rest))(typedPlanBackup)'),/протокол хранилища v6/);
console.log('PASS: typed plans survive backup round-trip and require protocol 6.');

context.planExample = fs.readFileSync('examples/weekly-plan.v1.json','utf8');
vm.runInContext(
  "const exchanged = weeklyStorage.parsePlanFile(planExample);" +
  "const exchangeState = weeklyStorage.importPlan({},exchanged,null,[],'2026-12-04',uid,at);" +
  "const exchangeRevision = exchangeState.plans[0].revisions[0];", context);
const exchange = expression => vm.runInContext(expression, context);
assert.deepEqual(Array.from(exchange('exchanged.goals.map(goal=>goal.block)')),
  ['skill','lower','upper','capacity','anaerobic','skill','lower','upper','upper','skill','skill','upper','endurance']);
for(const index of [9,10,11]) {
  assert.throws(()=>exchange(`weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,goals:[
    {...exchanged.goals[${index}],intensity:{weightKg:5,basis:'implement'}}]}))`),/общий вес/);
}
assert.equal(exchange('JSON.stringify(weeklyStorage.exportPlan(exchanged.weekStart,exchangeRevision))'),
  exchange('JSON.stringify(exchanged)'));
assert.equal(exchange('weeklyStorage.importPlan(exchangeState,{...exchanged,goals:exchanged.goals.slice().reverse()},exchangeRevision.id,[],\'2026-12-04\',uid,at)'),null);
assert.throws(()=>exchange('weeklyStorage.importPlan(exchangeState,exchanged,null,[],\'2026-12-04\',uid,at)'),/План изменился/);
assert.throws(()=>exchange('weeklyStorage.previewPlan({},exchanged,\'2026-11-25\')'),/текущей или следующей/);
assert.throws(()=>exchange('weeklyStorage.previewPlan({catalog:[{id:"bench",status:"hidden"}]},exchanged,"2026-12-04")'),/скрыто в локальном каталоге/);
assert.throws(()=>exchange('weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,schemaVersion:9}))'),/Версия JSON/);
assert.throws(()=>exchange('weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,goals:[{...exchanged.goals[0],exerciseId:\'missing\'}]}))'),/актуального каталога/);
assert.throws(()=>exchange('weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,goals:[{...exchanged.goals[0],intensity:{weightKg:-1,basis:\'total\'}}]}))'),/число/);
assert.throws(()=>exchange('weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,goals:[exchanged.goals[0],exchanged.goals[0]]}))'),/повторяющийся/);
assert.equal(exchange('weeklyStorage.importPlan(exchangeState,{...exchanged,plannedSessions:4},exchangeRevision.id,[],\'2026-12-04\',uid,at).plans[0].revisions[0].id'),
  exchange('exchangeRevision.id'));
console.log('PASS: versioned weekly plan exchange, exact catalog, round trip and revision idempotence.');

assert.equal(exchange("weeklyStorage.exportPlans(amended.plans,at).kind"),'weekly-plans');
assert.equal(exchange("weeklyStorage.exportPlans(amended.plans,at).plans[0].revisions.length"),2);
assert.throws(()=>exchange("weeklyStorage.removePlan(amended,start,amended.plans[0].id,'stale')"),/План изменился/);
assert.equal(exchange("JSON.stringify(weeklyStorage.removePlan(amended,start,amended.plans[0].id,amended.plans[0].revisions[1].id))"),
  exchange("JSON.stringify({plans:[amended.plans[1]]})"));
console.log('PASS: revision-preserving plan export and guarded deletion of one plan.');

for(const patch of [
 {exerciseId:'farmer',block:'capacity',metric:'distanceM',intensity:{basis:'implement',weightKg:24}},
 {exerciseId:'trap-bar-farmer-carry',block:'capacity',metric:'distanceM',intensity:{basis:'implement',weightKg:100}},
 {exerciseId:'trap-bar-deadlift',block:'lower',metric:'reps',intensity:{basis:'implement',weightKg:100}},
 {exerciseId:'interval-run',block:'anaerobic',metric:'activeMs'},
 {exerciseId:'interval-run',block:'anaerobic',metric:'activeMs',intensity:{workMs:30000,restMs:60000,weightKg:12}}
]){
 context.invalidGoal={...patch,target:10};
 assert.throws(()=>exchange("weeklyStorage.parsePlanFile(JSON.stringify({...exchanged,goals:[invalidGoal]}))"));
}

// Restoration preserves former exercises. Only newly approved goals use the active catalogue.
exchange(`
 const oldGoals = [
  {exerciseId:'farmer',block:'capacity',metric:'distanceM',target:100,intensity:{basis:'implement',weightKg:24}},
  {exerciseId:'burpee',block:'anaerobic',metric:'activeMs',target:90000,intensity:{workMs:30000,restMs:15000}},
  {exerciseId:'deadlift',block:'lower',metric:'reps',target:15}
 ];
 const oldPlan = { ...approved.plans[0], revisions:[{...approved.plans[0].revisions[0], goals:oldGoals}] };
 const oldState = {...approved, plans:[oldPlan],revision:10,history:[workout],conflicts:[]};
 const oldBackup = fullBackup.build(oldState,at);
 const restored = fullBackup.parse(fullBackup.serialize(oldBackup)).settings;
 const updated = weeklyStorage.confirm(restored,start,3,exchanged.goals,[workout],today,uid,at);
 const updatedBackup = fullBackup.build({...oldState,...updated,revision:11},at);
 const reread = fullBackup.parse(fullBackup.serialize(updatedBackup)).settings;
`);
assert.throws(()=>exchange('weeklyStorage.confirm(restored,start,3,oldGoals,[],today,uid,at)'),/farmer/);
assert.equal(exchange('JSON.stringify(reread.plans[0].revisions[0])'),exchange('JSON.stringify(oldPlan.revisions[0])'));
assert.equal(exchange('JSON.stringify(reread.plans[0].revisions[1].goals)'),exchange('JSON.stringify(exchanged.goals)'));
assert.equal(exchange('JSON.stringify(reread.references)'),exchange('JSON.stringify(oldState.references)'));
console.log('PASS: archived goals, active replacement and frozen references survive full backup round trips.');

context.december = fs.readFileSync('examples/weekly-plan-2026-12-21.json','utf8');
exchange(`
  const file21 = weeklyStorage.parsePlanFile(december);
  const state21 = weeklyStorage.importPlan({},file21,null,[],file21.weekStart,uid,at);
  const rev21 = state21.plans[0].revisions[0];
  const snapshot21 = fullBackup.build({...state21,revision:1,history:[],conflicts:[]},at);
  const restored21 = fullBackup.parse(fullBackup.serialize(snapshot21));
`);
assert.equal(exchange('snapshot21.storageVersion'),9);
assert.equal(exchange('rev21.goals.length'),11);
assert.equal(exchange('rev21.plannedSessions'),2);
assert.deepEqual(JSON.parse(exchange('JSON.stringify(weeklyStorage.exportPlan(file21.weekStart,restored21.settings.plans[0].revisions[0]))')),JSON.parse(context.december));
assert.throws(()=>exchange('fullBackup.validate({...snapshot21,storageVersion:8})'),/v9/);
assert.throws(()=>exchange('weeklyStorage.parsePlanFile(JSON.stringify({...file21,goals:rev21.goals.concat(rev21.goals[5])}))'),/повторяющийся/);
assert.throws(()=>exchange('Hybrid.storageModel.validateGoal({...rev21.goals[9],intensity:{workMs:1000,restMs:0}})'));
console.log('PASS: 21 December plan imports and round-trips all 11 goals without merging.');

context.revisedDecember = fs.readFileSync('examples/weekly-plan-2026-12-21-revised.json','utf8');
exchange(`
  const revised = weeklyStorage.parsePlanFile(revisedDecember);
  const updatedDecember = weeklyStorage.importPlan(state21,revised,rev21.id,[],file21.weekStart,uid,at);
  const editions = updatedDecember.plans[0].revisions;
`);
assert.equal(exchange('editions.length'),2);
assert.equal(exchange('editions[1].goals.length'),11);
for (const [index,file] of [context.december,context.revisedDecember].entries()) {
  assert.deepEqual(JSON.parse(exchange('JSON.stringify(weeklyStorage.exportPlan(file21.weekStart,editions['+index+']))')),JSON.parse(file));
}
assert.throws(()=>exchange("weeklyStorage.previewPlan({catalog:[{id:'press',status:'hidden'}]},revised,file21.weekStart)"),/скрыто/);
console.log('PASS: revised December plan preserves the original and imports 11 goals including press.');
