'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { adaptHistory } = require('../tools/adapt-history.cjs');
const { source, workout, exercise, at } = require('./data-transition-fixture.cjs');

assert.throws(()=>adaptHistory(JSON.stringify({app:'hybrid-training',kind:'analytics',schemaVersion:1,history:[]})),
 /not a history migration source/);
const input = source(), text = JSON.stringify(input);
const { snapshot, report } = adaptHistory(text);
assert(snapshot);
assert.equal(snapshot.storageVersion, 5);
assert.deepEqual({ ...snapshot.settings }, {});
assert.equal(snapshot.conflicts.length, 0);
assert.equal(report.sourceWorkouts, 2);
assert.equal(report.transferredWorkouts, 2);
assert.equal(report.excludedEntryCount, 1);
assert.deepEqual(report.incompatibleExercises, ['custom:private']);
assert.ok(report.omittedSettings.includes('plans'));
assert.ok(report.fieldDiagnostics.some(item => item.reason === 'attemptOutcomeUnknown'));
assert.ok(report.fieldDiagnostics.some(item => item.field.endsWith('.distanceM')));
assert.equal(JSON.stringify(input), text);
assert.equal(JSON.stringify(adaptHistory(text).snapshot), JSON.stringify(snapshot));
const modern = snapshot.history[0];
assert.equal(modern.id, input.history[0].id);
assert.equal(modern.sections.find(section => section.id === 'lower').exercises[0].recording.equipment, 'barbell');
assert.deepEqual(JSON.parse(JSON.stringify(modern.intervalRuns)), input.history[0].intervalRuns);
assert.deepEqual(JSON.parse(JSON.stringify(modern.runningRuns)), input.history[0].runningRuns);
assert.equal(modern.sections.find(section => section.id === 'anaerobic').exercises[0].records[0].id, 'interval:burpee-v1-series-demo:1:explicit');
const carried = modern.sections.find(section => section.id === 'capacity').exercises[0].records;
assert.equal(carried[0].distanceM, 0);
assert.equal(carried[1].distanceM, undefined);
assert.equal(modern.sections.find(section => section.id === 'skill').exercises[0].records[2].attempts, undefined);

const unresolved = source();
unresolved.history[0].intervalRuns[0].phases[1].exerciseId = 'custom:interval-private';
const pruned = adaptHistory(JSON.stringify(unresolved));
assert.equal(pruned.snapshot.history[0].intervalRuns, undefined);
assert.equal(pruned.snapshot.history[0].runningRuns[0].corrections.distanceM, 250);
assert.equal(pruned.snapshot.history[0].sections.find(section => section.id === 'anaerobic').exercises[0].records.length, 0);
assert(pruned.report.excluded.some(item => item.reason === 'unresolvedIntervalLink'));
assert(pruned.report.incompatibleExercises.includes('custom:interval-private'));

const conflictingAttempt = source();
conflictingAttempt.history[0].sections[0].exercises[0].records.push({
  id:'conflicting-attempt', weightKg:80, reps:0, attempts:{successful:1,failed:0}
});
const attemptResult = adaptHistory(JSON.stringify(conflictingAttempt));
assert.equal(attemptResult.report.transferredWorkouts,2);
assert.ok(attemptResult.report.fieldDiagnostics.some(item=>item.reason==='conflictingAttemptOutcome'));
assert.ok(attemptResult.report.excluded.some(item=>item.reason==='conflictingAttemptOutcome'&&item.counts.records===1));
assert.ok(!attemptResult.snapshot.history[0].sections[0].exercises[0].records.some(record=>record.id==='conflicting-attempt'));

const malformed = source();
malformed.history.push(workout('invalid', { lower: [exercise('front-squat', [{ id: 'decimal', weightKg: false }])] }));
const malformedResult = adaptHistory(JSON.stringify(malformed));
assert.equal(malformedResult.report.excludedWorkouts, 1);
assert.match(malformedResult.report.excluded.at(-1).detail, /формат измерения/);
assert.throws(() => adaptHistory('{'), { name: 'SyntaxError' });
assert.throws(() => adaptHistory('{"__proto__":{}}'), /Недопустимый ключ/);
assert.throws(() => adaptHistory(JSON.stringify({ ...input, historyCorrections: [] })), /correction/);

const duplicated = source();
duplicated.history.push(duplicated.history[1]);
assert.equal(adaptHistory(JSON.stringify(duplicated)).report.transferredWorkouts, 2);
const conflicting = source();
conflicting.history.push({ ...conflicting.history[1], note: 'conflict' });
const rejected = adaptHistory(JSON.stringify(conflicting));
assert.equal(rejected.snapshot, null);
assert.equal(rejected.report.fatal[0].reason, 'conflictingWorkoutIds');

const legacy = { app: 'hybrid-training', schemaVersion: 1, exportedAt: at, history: [{
  id: 'old', date: at.slice(0, 10), completedAt: at, note: '',
  items: [
    { id: 'ignored', sectionId: 'strength', exerciseId: 'custom:old', name: 'custom', sets: '1', weight: '10', reps: '1' },
    { id: 'stable', sectionId: 'strength', exerciseId: 'front-squat', name: 'front-squat', sets: '2', weight: '80', reps: '5' }
  ]
}] };
const old = adaptHistory(JSON.stringify(legacy));
const oldExercise = old.snapshot.history[0].sections.find(section => section.id === 'strength').exercises[0];
assert.equal(oldExercise.id, 'stable');
assert.deepEqual(Array.from(oldExercise.records, record => record.id), ['stable:record:1','stable:record:2']);
assert.equal(old.report.retainedSourceEntryCount, 1);
assert.equal(old.report.transferredEntryCount, 2);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hybrid-transition-'));
try {
  const inputPath = path.join(temporary, 'source.json'), output = path.join(temporary, 'adapted.json');
  const log = path.join(temporary, 'report.json');
  fs.writeFileSync(inputPath, text, { flag: 'wx' });
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '../tools/adapt-history.cjs'), ...args], { encoding: 'utf8' });
  assert.equal(run(inputPath, inputPath, log).status, 1);
  const completed = run(inputPath, output, log);
  assert.equal(completed.status, 0, completed.stderr);
  assert.equal(fs.readFileSync(inputPath, 'utf8'), text);
  assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(output, 'utf8'))), JSON.stringify(snapshot));
  assert.equal(run(inputPath, output, log).status, 1);
  const rejectInput = path.join(temporary, 'conflict.json'), rejectOutput = path.join(temporary, 'rejected.json');
  fs.writeFileSync(rejectInput, JSON.stringify(conflicting), { flag: 'wx' });
  assert.equal(run(rejectInput, rejectOutput, path.join(temporary, 'rejected-report.json')).status, 2);
  assert.equal(fs.existsSync(rejectOutput), false);
} finally {
  for (const file of fs.readdirSync(temporary)) fs.rmSync(path.join(temporary, file), { force: true });
  fs.rmdirSync(temporary);
}

console.log('PASS: history-only conversion, protocol, IDs, corrections, diagnostics, zero/missing, conflicts and exclusive outputs.');
