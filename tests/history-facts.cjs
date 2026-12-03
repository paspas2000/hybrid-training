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
