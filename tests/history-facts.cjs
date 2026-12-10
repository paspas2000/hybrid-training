'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({ window: {} });
for (const file of ['data', 'timing', 'model', 'coach', 'history-facts', 'simple-stats']) {
  vm.runInContext(fs.readFileSync(file + '.js', 'utf8'), context, { filename: file + '.js' });
  if (file === 'data') context.Hybrid = context.window.Hybrid;
}
const { model, coach, catalogGroupsForExercise, blockForExercise, personalSectionFor } = context.Hybrid;
const { groupMembers, historyBlockId, historyFacts, lastMeasuredRecord } = context.Hybrid.historyFacts;
const date = '2026-11-01';
const exercise = (id, exerciseId, records, groupId) => ({ id, exerciseId, name: exerciseId, note: '', records, groupId });
const section = (id, ...exercises) => ({ id, exercises });
const measurement = { id: 'measured', weightKg: 12, reps: 5, sets: 3 };
const pending = { id: 'planned', reps: 12, pending: true };
const empty = { id: 'empty', sets: 4 };
const noteOnly = { id: 'note', note: 'Без результата' };
const swing = exercise('swing', 'kb-rotational-swing', [measurement, pending, empty, noteOnly], 'complex');
const carry = exercise('carry', 'suitcase-carry', [{ id: 'distance', distanceM: 40, sets: 2 }], 'complex');
const custom = exercise('custom', 'custom:stability', [{ id: 'marked', marked: true }], 'complex');

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function assertFacts(workout, blocks, total, measured) {
  const facts = historyFacts(freeze(workout));
  assert.deepEqual(Array.from(facts.blocks, block => block.id), blocks);
  assert.equal(facts.total, total);
  assert.deepEqual(Array.from(facts.measured, ([id, seconds]) => [id, seconds]), measured);
}

const old = {
  schemaVersion: 2, id: 'old', date, completedAt: date + 'T12:00:00Z', note: '',
  sections: [
    section('skill'), section('strength', exercise('deadlift', 'deadlift', [measurement])),
    section('capacity', carry, swing), section('endurance')
  ],
  sectionTiming: { strength: { elapsedSec: 120 }, capacity: { elapsedSec: 180 }, endurance: { elapsedSec: 60 } }
};
const four = model.validate({ ...old, sections: old.sections.map(({ id, exercises }) =>
  section(id, ...exercises.map(entry => ({ ...entry, groupId: undefined })))) }, true);
assert.equal(four.legacyLayout, 'four');
assertFacts(four, ['lower', 'capacity', 'anaerobic', 'endurance'], 360,
  [['strength', 120], ['capacity', 180], ['endurance', 60]]);
assertFacts({ ...four, sectionTiming: { ...four.sectionTiming, lower: { elapsedSec: 30 } } },
  ['lower', 'capacity', 'anaerobic', 'endurance'], null,
  [['strength', 120], ['capacity', 180], ['endurance', 60], ['lower', 30]]);
assertFacts({ ...four, sectionTiming: { ...four.sectionTiming, anaerobic: { elapsedSec: 50 } } },
  ['lower', 'capacity', 'anaerobic', 'endurance'], null,
  [['strength', 120], ['capacity', 180], ['endurance', 60], ['anaerobic', 50]]);

const five = model.validate({
  ...four, legacyLayout: undefined, sections: [...four.sections.filter(block => !['lower', 'upper'].includes(block.id))]
}, true);
assert.equal(five.legacyLayout, 'five');
assertFacts(five, ['lower', 'capacity', 'endurance'], 360,
  [['strength', 120], ['capacity', 180], ['endurance', 60]]);
assert.equal(historyBlockId(four, 'capacity', swing), 'anaerobic');
assert.equal(historyBlockId(five, 'capacity', swing), 'capacity');
assert.equal(historyBlockId(four, 'strength', custom), null);
assert.equal(historyBlockId(four, 'strength'), null);
assert.equal(historyBlockId(five, 'unknown', swing), null);

const current = freeze({
  date, sections: [
    section('skill', exercise('attempt', 'barbell-snatch', [{ id: 'failed', attempts: { failed: 1 } }])),
    section('lower', exercise('unrecorded', 'deadlift', [pending, empty, noteOnly])),
    section('upper', custom), section('capacity', carry), section('anaerobic', swing), section('endurance')
  ],
  groups: [
    { id: 'complex', order: ['swing', 'custom'], rounds: 2, result: { id: 'rounds', rounds: 2 } },
    { id: 'planned-complex', sectionId: 'lower', plannedRounds: 3, roundResults: [pending, noteOnly] },
    { id: 'endurance-complex', sectionId: 'endurance', roundResults: [{ id: 'zero', durationSec: 0 }] }
  ],
  sectionTiming: {
    skill: { elapsedSec: 0 }, upper: { elapsedSec: 10 }, capacity: { elapsedSec: 20 },
    anaerobic: { elapsedSec: 30 }, endurance: { elapsedSec: 40 }, lower: { elapsedSec: 50, startedAt: date }
  }
});
assertFacts(current, ['skill', 'upper', 'capacity', 'anaerobic', 'endurance'], 100,
  [['skill', 0], ['upper', 10], ['capacity', 20], ['anaerobic', 30], ['endurance', 40]]);
assertFacts({ ...current, sectionTiming: { ...current.sectionTiming, endurance: { elapsedSec: 40, startedAt: date } } },
  ['skill', 'upper', 'capacity', 'anaerobic', 'endurance'], null,
  [['skill', 0], ['upper', 10], ['capacity', 20], ['anaerobic', 30]]);
assertFacts({ sections: [section('lower', exercise('empty', 'deadlift', [noteOnly, empty, pending]))] }, [], null, []);
assert.equal(model.filled(noteOnly), true);
assert.equal(lastMeasuredRecord(swing), measurement);
assert.equal(lastMeasuredRecord(custom), undefined);
assert.deepEqual(Array.from(groupMembers(current, current.groups[0]),
  ({ exercise, section, index, position }) => [exercise.id, section.id, index, position]),
[['swing', 'anaerobic', 4, 0], ['custom', 'upper', 2, 0], ['carry', 'capacity', 3, 0]]);
assert.equal(historyBlockId(current, 'upper', custom), 'upper');
assert.equal(blockForExercise(custom.exerciseId), 'upper');
assert.equal(personalSectionFor(custom.exerciseId, 'endurance'), 'endurance');
assert.equal(personalSectionFor(custom.exerciseId), 'strength');
assert.equal(catalogGroupsForExercise(custom.exerciseId).length, 0);
const [swingGroup] = catalogGroupsForExercise(swing.exerciseId);
assert.equal(swingGroup.sectionId, 'anaerobic');
assert.equal(swingGroup.additional, true);
assert.equal(swingGroup.id, 'repeated-extra');
assert.equal(blockForExercise(swing.exerciseId), 'anaerobic');

const profiles = coach.profiles([{
  id: custom.exerciseId, name: custom.name, sectionId: 'upper', status: 'additional',
  profile: { patterns: ['antiRotation'] }
}]);
assert.deepEqual(Array.from(profiles.find(profile => profile.id === custom.exerciseId).patterns), ['antiRotation']);
const analysis = coach.analyze([current], profiles, { start: date, end: date });
assert.equal(analysis.patternDetails.get('rotation').sets, 3);
assert.equal(analysis.patternDetails.get('antiLateralFlexion').sets, 2);
console.log('PASS: history facts preserve legacy and current blocks, timer totals, recorded results, group order and catalog fallbacks.');

const unconfirmed = {
  ...model.empty(), date, schemaVersion: 3,
  lifecycle: { timerVersion: 1, state: 'finished', sessionId: 'timed', elapsedMs: 125500 },
  sectionTiming: { anaerobic: { elapsedSec: 30 }, endurance: { elapsedSec: 60 } }
};
assertFacts(unconfirmed, [], 125.5, [['anaerobic', 30], ['endurance', 60]]);
assert.equal(context.Hybrid.simpleStats.activity([unconfirmed], date).recent, 0);
const confirmed = { ...unconfirmed, sections: unconfirmed.sections.map(block =>
  block.id === 'endurance' ? section(block.id, exercise('run', 'treadmill', [measurement])) : block
) };
assertFacts(confirmed, ['endurance'], 125.5, [['anaerobic', 30], ['endurance', 60]]);
assert.equal(context.Hybrid.simpleStats.activity([confirmed], date).recent, 1);
const incomplete = { ...unconfirmed, lifecycle: { ...unconfirmed.lifecycle, elapsedIncomplete: true } };
assertFacts(incomplete, [], 125.5, [['anaerobic', 30], ['endurance', 60]]);
assert.equal(historyFacts(incomplete).totalIncomplete, true);
assertFacts({ ...incomplete, lifecycle: { ...incomplete.lifecycle, elapsedMs: 0 } }, [], null,
  [['anaerobic', 30], ['endurance', 60]]);

const { trainingFacts, intervalMeasurementId } = context.Hybrid.historyFacts;
const carryProfile = context.Hybrid.recording.defaults.farmer;
const sample = { id: 'w1', date, sections: [
  section('lower', exercise('s', 'squat', [
    { id: 's1', weightKg: 80, reps: 5, sets: 3 }, { id: 's2', weightKg: 80, reps: 4 }
  ])),
  section('capacity', { ...exercise('d', 'farmer', [
    { id: 'd1', weightKg: 24, distanceM: 20, sets: 3 }, { id: 'd2', weightKg: 24 },
    { id: 'd3', weightKg: 24, distanceM: 0 }
  ]), recording: carryProfile }),
  section('skill', exercise('a', 'barbell-snatch', [
    { id: 'a1', weightKg: 80, attempts: { successful: 1, failed: 1 } },
    { id: 'a2', weightKg: 90 }
  ]), exercise('m', context.Hybrid.muscleUpId, [
    { id: 'm1', reps: 3, sets: 2, bodyweightMode: 'self' },
    { id: 'm2', reps: 1, bodyweightMode: 'weighted', addedWeightKg: 10 }
  ])),
  section('anaerobic', exercise('e', 'burpee', [
    { id: intervalMeasurementId('e1', '0', 'record'), durationSec: 8, rounds: 1, reps: 4 },
    { id: 'manual', durationSec: 8 }
  ]))
], intervalRuns: [
  { id: 'e1', phases: [{ id: '0', kind: 'work', exerciseId: 'burpee', durationMs: 10000 }],
    results: [{ phaseId: '0', status: 'interrupted', durationMs: 8000 }] },
  { id: 'e2', phases: [{ id: '0', kind: 'work', exerciseId: 'burpee', durationMs: 10000, weightKg: 12 }],
    results: [{ phaseId: '0', status: 'completed', durationMs: 10000 }] }
], runningRuns: [
  { id: 'f1', segments: [{ durationMs: 36000, speedKmh: 10 }], corrections: { distanceM: 250 }},
  { id: 'f2', segments: [{ durationMs: 36000, speedKmh: 10 }], corrections: { distanceM: 0, activeMs: 18000 }}
] };
const original = JSON.stringify(sample);
const facts = [...trainingFacts(sample)];
const fact = id => facts.find(value => value.sourceId === id);
assert.equal(fact('s1').values.reps + fact('s2').values.reps, 19);
assert.equal(Math.max(fact('s1').reps, fact('s2').reps), 5);
assert.equal(fact('d1').distance, 20);
assert.equal(fact('d1').values.distanceM, 60);
assert.equal(fact('d2').values.distanceM, null);
assert.equal(fact('d3').values.distanceM, 0);
assert.deepEqual({ ...fact('a1').outcome }, { successful: 1, failed: 1 });
assert.equal(fact('a2').values.successfulAttempts, null);
assert.equal(fact('m1').values.successfulAttempts, 6);
assert.equal(fact('m2').rawWeight, 10);
const intervalFacts = facts.filter(value => value.source === 'interval');
assert.equal(intervalFacts[0].values.activeMs, 8000);
assert.equal(intervalFacts[0].values.rounds, 0);
assert.equal(intervalFacts[0].protocol, intervalFacts[1].protocol);
assert.equal(intervalFacts[0].loadKg, null);
assert.equal(intervalFacts[1].loadKg, 12);
const linked = fact(intervalMeasurementId('e1', '0', 'record'));
assert.equal(linked.linked, intervalFacts[0]);
assert.equal(linked.values.activeMs, undefined);
assert.equal(linked.values.rounds, undefined);
assert.equal(linked.values.reps, undefined);
assert.equal(intervalFacts[0].values.reps, 4);
assert.equal(fact('manual').values.activeMs, 8000);
assert.equal(fact('f1').values.distanceM, 250);
assert.equal(fact('f1').speed, 25);
assert.equal(fact('f2').values.distanceM, 0);
assert.equal(fact('f2').values.activeMs, 18000);
assert.equal(fact('f2').speed, 0);
assert.equal([...trainingFacts({ ...sample, id: 'w2' })][0].workoutId, 'w2');
assert.equal(JSON.stringify([...trainingFacts(sample)]), JSON.stringify(facts));
assert.equal(JSON.stringify(sample), original);
console.log('PASS: canonical A–F facts, source identity, corrected measurements, explicit links, missing data and immutability.');
