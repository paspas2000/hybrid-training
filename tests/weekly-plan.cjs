'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({ window: {} });
for (const name of ['data', 'timing', 'storage-model', 'model', 'history-facts', 'weekly-plan']) {
  vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), context, { filename: name + '.js' });
  if (name === 'data') context.Hybrid = context.window.Hybrid;
}
const { weeklyPlan, storageModel, recording } = context.Hybrid;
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
assert.equal(squat.fact, 16);
assert.equal(squat.total, 21);
assert.equal(squat.remaining, 4);
assert.equal(squat.perSession, 2);
assert.equal(squat.percent, 80);
assert.equal(squat.delta, -4);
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
assert.equal(timerGoals[1].fact, 100);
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
assert.equal(cleanResults[0].fact, 4);
assert.equal(cleanResults[0].total, 10);
assert.equal(cleanResults[1].fact, 2);
assert.equal(cleanResults[2].fact, 80500);
assert.equal(cleanResults[3].fact, 3);
const timerDraft = { ...timer,
  intervalRuns: [{ ...timer.intervalRuns[0], phases: [...timer.intervalRuns[0].phases,
    { id: 'open', kind: 'work', exerciseId: 'burpee' }], phaseId: 'open', openElapsedMs: 300 }],
  runningRuns: [{ ...timer.runningRuns[0], speedKmh: 10, openElapsedMs: 3600 }]
};
const openTimerGoals = summarize(start, timerRevision, [], frozen, timerDraft).goals;
assert.equal(openTimerGoals[0].fact, 1500);
assert.equal(openTimerGoals[1].fact, 110);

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
assert.equal(circuitResult.fact, 1);
assert.equal(circuitResult.total, 2);
console.log('Weekly planning calculations passed.');
