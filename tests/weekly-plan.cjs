'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({ window: {} });
for (const name of ['data', 'timing', 'storage-model', 'model', 'history-facts', 'weekly-plan']) {
  vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), context, { filename: name + '.js' });
  if (name === 'data') context.Hybrid = context.window.Hybrid;
}
const Hybrid = context.Hybrid;
const { weeklyPlan, storageModel, recording } = Hybrid;
const { weekStart, shiftDay, freezeReferences, summarize } = weeklyPlan;

assert.equal(weekStart('2027-01-03'), '2026-12-28');
assert.equal(weekStart('2027-01-04'), '2027-01-04');
assert.equal(shiftDay('2026-10-25', 1), '2026-10-26');

const start = '2026-11-23';
const row = (exerciseId, records, profile) => ({ exerciseId, records, recording: profile });
const record = (id, weightKg, reps, extra) => ({ id, weightKg, reps, ...extra });
const workout = (date, id, ...sections) => ({ date, id, sections });
const section = (id, ...exercises) => ({ id, exercises });
const old = workout('2026-11-01', 'old', section('lower',
  row('squat', [record('old-squat', 300, 3)]),
  row('deadlift', [record('old-deadlift', 150, 3)])));
const first = workout('2026-11-02', 'first', section('lower', row('squat', [record('base', 100, 3)])),
  section('skill', row('barbell-snatch', [record('success', 70, 1), record('failure', 90, 0)])));
const last = workout('2026-11-22', 'last', section('lower',
  row('squat', [record('double', 170, 2, { sets: 2 }), record('planned', 180, 5, { pending: true })]),
  row('lunge', [record('pair', 20, 3)], recording.create('weighted', {
    weight: 'implement', implements: 2, equipment: 'dumbbell'
  }))), section('capacity', row('squat', [record('capacity', 220, 4)])));
const current = workout(start, 'current', section('lower',
  row('squat', [record('low', 79.9, 5), record('equal', 80, 5, { sets: 2 })])),
  section('capacity', row('squat', [record('capacity-one', 25, 4)])),
  section('upper', row('pullup', [{ id: 'rep', reps: 6, addedWeightKg: 10, bodyweightMode: 'weighted' }])));
const history = [old, first, last, current];
const frozen = freezeReferences(start, history, [], ['press', 'pullup']);
storageModel.references(frozen);
const ref = id => frozen.find(item => item.exerciseId === id);
assert.equal(ref('squat').sourceRecordId, 'base');
assert.equal(ref('squat').thresholdWeightKg, 80);
assert.equal(ref('barbell-snatch').referenceWeightKg, 70);
assert.equal(ref('lunge').referenceWeightKg, 40);
assert.equal(ref('deadlift').sourceKind, 'stale');
assert.equal(ref('deadlift').referenceWeightKg, 150);
assert.equal(ref('press').sourceKind, 'none');
assert.equal(ref('pullup').sourceKind, 'none');

const revision = { plannedSessions: 3, goals: [
  { exerciseId: 'squat', metric: 'reps', target: 20 },
  { exerciseId: 'pullup', metric: 'reps', target: 4 }
] };
const draft = workout('2026-11-29', 'draft', section('lower',
  row('squat', [record('draft-actual', 90, 2), record('draft-planned', 90, 3, { pending: true })])));
const result = summarize(start, revision, [...history,
  workout('2026-11-30', 'next', section('lower', row('squat', [record('next', 90, 5)])))], frozen, draft);
const [squat, pullup] = result.goals;
assert.equal(result.sessions.fact, 1);
assert.equal(result.sessions.remaining, 2);
assert.equal(squat.fact, 21);
assert.equal(squat.total, 21);
assert.equal(squat.remaining, 0);
assert.equal(squat.perSession, 0);
assert.equal(squat.percent, 105);
assert.equal(squat.delta, 1);
assert.equal(pullup.fact, 6);
assert.equal(pullup.percent, 150);
assert.equal(result.workingVolume, 1140);
assert.equal(summarize(start, { plannedSessions: 0, goals: [] }, history, frozen).sessions.percent, null);

const edited = workout(start, 'current', section('lower', row('squat', [record('edited', 90, 1)])));
assert.equal(summarize(start, revision, history, frozen, edited).goals[0].fact, 1);
const newer = freezeReferences('2027-01-04', [], frozen, ['squat']);
assert.equal(newer[0].sourceKind, 'stale');
assert.equal(newer[0].referenceWeightKg, 100);

const timer = { ...workout(start, 'timer'), intervalVersion: 1, intervalRuns: [{
  phases: [{ id: 'work', kind: 'work', exerciseId: 'burpee' }, { id: 'rest', kind: 'rest' }],
  results: [{ phaseId: 'work', durationMs: 1200 }, { phaseId: 'rest', durationMs: 4000 }]
}], runningVersion: 1, runningRuns: [{
  segments: [{ durationMs: 36000, speedKmh: 10 }], corrections: { distanceM: 0, activeMs: 0 }
}] };
const timerRevision = { plannedSessions: 1, goals: [
  { exerciseId: 'burpee', metric: 'activeMs', target: 2000 },
  { exerciseId: 'run', metric: 'distanceM', target: 200 }
] };
const timerGoals = summarize(start, timerRevision, [timer], frozen).goals;
assert.equal(timerGoals[0].fact, 1200);
assert.equal(timerGoals[1].fact, 0);
assert.equal(timerGoals[1].perSession, null);

const legacy = workout('2026-11-11', 'legacy', section('strength', row('squat', [record('legacy-squat', 115, 3)])),
  section('skill', row('clean', [record('legacy-clean', 60, 1)])),
  section('upper', row('lu-raise', [record('total', 20, 3, { weightBasis: 'total' })], recording.defaults['lu-raise'])));
const legacyRefs = freezeReferences(start, [...history, legacy], [], []);
assert.equal(legacyRefs.find(item => item.exerciseId === 'squat').referenceWeightKg, 115);
assert.equal(legacyRefs.find(item => item.exerciseId === 'clean').referenceWeightKg, 60);
assert.equal(legacyRefs.find(item => item.exerciseId === 'lu-raise').referenceWeightKg, 20);
const stale = freezeReferences('2027-01-04', [first, legacy], frozen, ['squat']);
assert.equal(stale.find(item => item.exerciseId === 'squat').sourceRecordId, 'base');
const staleWithLaterFact = freezeReferences('2027-01-04', [current, legacy], frozen, ['squat']);
assert.equal(staleWithLaterFact.find(item => item.exerciseId === 'squat').sourceRecordId, 'equal');
const laterQualified = workout('2026-11-25', 'new', section('lower', row('squat', [record('new-max', 90, 3)])));
const staleWithLaterReference = freezeReferences('2027-01-04', [laterQualified, legacy], frozen, ['squat']);
assert.equal(staleWithLaterReference.find(item => item.exerciseId === 'squat').sourceRecordId, 'new-max');
const cleanDraft = workout(start, 'clean-draft',
  section('lower', row('squat', [record('zero', 0, 6), { id: 'note', note: 'Примечание' },
    record('invalid', 80, '1,'), record('measured', 80, 4)])),
  section('endurance', row('bike', [record('bike', undefined, 0, { distanceM: 200, durationSec: '80,5' })])),
  section('capacity', { ...row('farmer', []), id: 'farmer-ex', groupId: 'group' }));
cleanDraft.groups = [{ id: 'group', rounds: 3 }];
const cleanRevision = { plannedSessions: 1, goals: [
  { exerciseId: 'squat', metric: 'reps', target: 20 },
  { exerciseId: 'squat', metric: 'sets', target: 20 },
  { exerciseId: 'bike', metric: 'activeMs', target: 100000 },
  { exerciseId: 'farmer', metric: 'rounds', target: 4 }
] };
const cleanResults = summarize(start, cleanRevision, [], frozen, cleanDraft).goals;
assert.equal(cleanResults[0].fact, null);
assert.equal(cleanResults[0].total, 10);
assert.equal(cleanResults[1].fact, 3);
assert.equal(cleanResults[2].fact, 80500);
assert.equal(cleanResults[3].fact, 3);
const timerDraft = { ...timer,
  intervalRuns: [{ ...timer.intervalRuns[0], phases: [...timer.intervalRuns[0].phases,
    { id: 'open', kind: 'work', exerciseId: 'burpee' }], phaseId: 'open', openElapsedMs: 300 }],
  runningRuns: [{ ...timer.runningRuns[0], speedKmh: 10, openElapsedMs: 3600 }]
};
const openTimerGoals = summarize(start, timerRevision, [], frozen, timerDraft).goals;
assert.equal(openTimerGoals[0].fact, 1500);
assert.equal(openTimerGoals[1].fact, 0);

const separateResult = { ...timer, sections: [section('anaerobic', row('burpee',
  [{ id: 'outside-interval', durationSec: 60 }]))] };
assert.equal(summarize(start, timerRevision, [separateResult], frozen).goals[0].fact, 61200);
const circuit = { ...workout(start, 'circuit', section('lower', {
  ...row('squat', [record('qualifying', 80, 3, { circuitRound: 1 }), record('light', 70, 3, { circuitRound: 2 })]),
  id: 'group-squat', groupId: 'strength-group'
})), groups: [{ id: 'strength-group', entryMode: 'rounds', rounds: 2 }] };
const circuitResult = summarize(start, { plannedSessions: 1, goals: [
  { exerciseId: 'squat', metric: 'rounds', target: 3 }
] }, [circuit], frozen).goals[0];
assert.equal(circuitResult.fact, 2);
assert.equal(circuitResult.total, 2);
console.log('Weekly planning calculations passed.');

const typed = (block, exerciseId, target, intensity, mode) => ({
  block, exerciseId, target, metric: Hybrid.storageModel.goalMetrics[block],
  ...(intensity ? { intensity } : {}), ...(mode ? { mode } : {})
});
const bench = typed('upper','bench',30,{weightKg:80,basis:'total'});
const benchWorkout = (id, sets, date = start) => workout(date,id,section('upper',row('bench',sets)));
const resultFor = (goal, facts) => summarize(start,{plannedSessions:0,goals:[goal]},facts,frozen).goals[0];
function close(actual, expected) { assert(Math.abs(actual-expected)<1e-10, actual+' != '+expected); }
for (const [weight,reps,volume,onTarget] of [[40,30,100,0],[75,30,100,0],[80,30,100,100],[90,15,50,50],[80,40,400/3,400/3]]) {
  const actual = resultFor(bench,[benchWorkout('lift',[record('r',weight,reps)])]);
  close(actual.percent,volume);
  close(actual.onTarget.percent,onTarget);
}
const mixed = resultFor(bench,[benchWorkout('one',[record('a',75,5),record('b',80,15)]),
  benchWorkout('two',[record('c',82.5,10)])]);
assert.equal(mixed.fact,30);
assert.equal(mixed.onTarget.fact,25);
close(mixed.onTarget.percent,250/3);
assert.deepEqual({...mixed.intensityVolumes},{below:5,exact:15,above:10,unknown:0});
close(mixed.distribution.exact,50);
assert.equal(resultFor(typed('upper','bench',30),[]).onTarget,undefined);
assert.equal(resultFor(bench,[]).distribution,null);
const incomplete = resultFor(bench,[benchWorkout('mixed',[record('known',80,15),record('unknown',undefined,5),record('missing',80,undefined)])]);
assert.equal(incomplete.fact,20);
assert.equal(incomplete.incomplete,true);
assert.equal(incomplete.intensityVolumes.unknown,5);
assert.equal(incomplete.onTarget.fact,15);
assert.equal(resultFor(bench,[benchWorkout('empty',[record('missing',80,undefined)])]).fact,null);
assert.equal(resultFor(bench,[benchWorkout('zero',[record('zero',80,0)])]).fact,0);
assert.equal(resultFor(bench,[benchWorkout('precision',[record('near',79.99999999999999,15)])]).intensityVolumes.below,15);
const lift = typed('skill','barbell-snatch',2,{weightKg:80,basis:'total'});
const muscle = typed('skill',Hybrid.muscleUpId,2,{weightKg:0,basis:'added'});
const power = workout(start,'power',section('skill',row('barbell-snatch',[record('lift',90,1),record('miss',90,0)]),
  row(Hybrid.muscleUpId,[{id:'muscle',bodyweightMode:'self',reps:3}])));
assert.equal(resultFor(lift,[power]).failedAttempts,1);
assert.equal(resultFor(lift,[power]).fact,1);
assert.equal(resultFor(muscle,[power]).onTarget.fact,3);
const explosive = typed('skill',Hybrid.explosiveLiftId,6,{weightKg:50,basis:'total'});
const groupedPower = workout(start,'grouped',section('skill',
  row(Hybrid.explosiveLiftId,[{weightKg:50,weightBasis:'total',reps:3,sets:2}]),
  row(Hybrid.muscleUpId,[{bodyweightMode:'weighted',addedWeightKg:5,reps:2,sets:3}])));
assert.equal(resultFor(explosive,[groupedPower]).onTarget.fact,6);
assert.equal(resultFor(explosive,[groupedPower]).failedAttempts,null);
assert.equal(resultFor(muscle,[groupedPower]).intensityVolumes.above,6);
const carry = typed('capacity','farmer',100,{weightKg:24,basis:'implement'});
assert.equal(resultFor(carry,[workout(start,'carry',section('capacity',
  row('farmer',[{id:'carry',weightKg:24,distanceM:20,sets:3}],recording.defaults.farmer)))]).onTarget.fact,60);
const intervalGoal = typed('anaerobic','burpee',30000,{workMs:10000,restMs:5000});
const intervalSession = {...workout(start,'interval'),intervalRuns:[{
  id:'run',phases:[{id:'0',kind:'work',exerciseId:'burpee',durationMs:10000},{id:'1',kind:'rest',durationMs:5000},
    {id:'2',kind:'work',exerciseId:'burpee',durationMs:12000}],
  results:[{phaseId:'0',durationMs:7000,status:'interrupted'},{phaseId:'2',durationMs:12000,status:'completed'}]
}]};
const intervalResult = resultFor(intervalGoal,[intervalSession]);
assert.equal(intervalResult.fact,19000);
assert.equal(intervalResult.onTarget.fact,7000);
assert.equal(intervalResult.intensityVolumes.different,12000);
const linkedSession = {...intervalSession,sections:[section('anaerobic',row('burpee',[{
  id:Hybrid.historyFacts.intervalMeasurementId('run','0','linked'),durationSec:7,reps:5,weightKg:12
}]))]};
assert.equal(resultFor(intervalGoal,[linkedSession]).fact,19000);
assert.equal(resultFor(typed('anaerobic','burpee',30000,{workMs:10000,restMs:5000,weightKg:12}),[linkedSession]).onTarget.fact,7000);
const changeFixture = {...intervalSession, intervalVersion: 1, intervalRuns: [{
  id:'legacy-combined', phases:[
    {id:'0',kind:'work',exerciseId:'burpee',exerciseIndex:0,durationMs:10000},
    {id:'1',kind:'rest',exerciseId:'burpee',exerciseIndex:0,durationMs:5000},
    {id:'2',kind:'work',exerciseId:'burpee',exerciseIndex:0,durationMs:10000},
    {id:'3',kind:'rest',exerciseId:'burpee',exerciseIndex:0,durationMs:9000},
    {id:'4',kind:'transition',exerciseId:'kb-rotational-swing',exerciseIndex:1,durationMs:0},
    {id:'5',kind:'work',exerciseId:'kb-rotational-swing',exerciseIndex:1,durationMs:10000}
  ],
  results:['0','2','5'].map(phaseId=>({phaseId,durationMs:10000,status:'completed'}))
}]};
assert.equal(resultFor(intervalGoal,[changeFixture]).onTarget.fact,20000);
const missingRest = structuredClone(changeFixture);
missingRest.intervalRuns[0].phases.splice(0,2);
assert.equal(resultFor(intervalGoal,[missingRest]).intensityVolumes.unknown,10000);

const treadmill = typed('endurance','run',500,{speedKmh:12.5},'treadmill');
const runningWeek = {...workout(start,'run',section('endurance',row('run',[{id:'manual',durationSec:120,distanceM:500}]))),
  runningRuns:[{segments:[{durationMs:36000,speedKmh:10}],corrections:{activeMs:72000,distanceM:250}}]};
assert.equal(resultFor(treadmill,[runningWeek]).onTarget.fact,250);
assert.equal(resultFor(typed('endurance','run',500,undefined,'journal:'),[runningWeek]).fact,500);
for (const goal of [lift, muscle, typed('lower','squat',12), bench, carry, intervalGoal, treadmill]) {
  Hybrid.storageModel.validateGoal(goal);
}
for (const invalid of [{...bench,target:0},{...bench,metric:'sets'},{...bench,intensity:{speedKmh:80}},
  {...carry,intensity:{weightKg:24,basis:'total'}},{...treadmill,mode:undefined},{...intervalGoal,intensity:{workMs:10}}]) {
  assert.throws(()=>Hybrid.storageModel.validateGoal(invalid));
}
const approved = goals => ({status:'approved',plannedSessions:0,goals});
const revisions = {revisions:[approved([bench,carry]),approved([{...bench,target:40},lift])]};
const before = JSON.stringify(revisions);
const corrected = benchWorkout('one',[record('corrected',80,12)]);
const compared = Hybrid.weeklyPlan.compare(start,revisions,[corrected],frozen);
assert.equal(compared.original.goals[0].fact,12);
assert.equal(compared.current.goals[0].fact,12);
assert.equal(compared.original.goals[1].exerciseId,'farmer');
assert.equal(compared.current.goals[1].exerciseId,'barbell-snatch');
assert.equal(JSON.stringify(revisions),before);
const year = summarize('2026-12-28',approved([bench]),[
  benchWorkout('inside',[record('inside',80,5)],'2027-01-03'),
  benchWorkout('outside',[record('outside',80,5)],'2027-01-04')
],[]).goals[0];
assert.equal(year.fact,5);
console.log('PASS: typed A–F goals, execution and intensity percentages, protocol and mode, revisions, and year boundary.');
