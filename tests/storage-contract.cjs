'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({ window: {}, TextEncoder });
for (const name of ['data', 'timing', 'storage-model', 'model', 'coach', 'backup', 'full-backup']) {
  vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), context);
  if (name === 'data') context.Hybrid = context.window.Hybrid;
}
vm.runInContext(`
const at = '2026-11-30T12:00:00Z';
const { model, fullBackup, backup, storageModel } = Hybrid;
const lifecycle = { sessionId: 'draft-id', state: 'running', activeBlock: 'endurance', startedAt: at, elapsedMs: 2000 };
const runningRuns = [{ id: 'run', status: 'running', segments: [{ id: 'past', speedKmh: 8, durationMs: 5000 }],
  openSegment: { id: 'current', speedKmh: 9, startedAt: at }, checkpointAt: at }];
const draft = { ...model.empty(), schemaVersion: 3, lifecycle, runningRuns };
const settings = { preferences: { collapsedHint: false }, draft,
  references: [{ weekStart: '2026-11-30', exerciseId: 'deadlift', windowDays: 21, algorithmVersion: 1, sourceKind: 'none' }] };
const snapshot = fullBackup.build({ ...settings, revision: 6, history: [], conflicts: [] }, at);
this.cases = {
 roundtrip: () => JSON.stringify(fullBackup.parse(fullBackup.serialize(snapshot))),
 reference: () => JSON.stringify(snapshot),
 archive: value => fullBackup.parse(fullBackup.serialize(fullBackup.build({
   legacySnapshot: value, revision: 6, history: [], conflicts: []
 }, at))).settings.legacySnapshot,
 legacyPlan: (fields, currentArchive) => {
   const incoming = backup.validateBackup({ app: 'hybrid-training', schemaVersion: 8, history: [], ...JSON.parse(JSON.stringify(fields)) });
   fullBackup.validateLegacyMetadata(incoming.legacySnapshot, incoming.lastBackup);
   return JSON.stringify(backup.planImport(incoming, { history: [], draft: null, legacySnapshot: currentArchive }, [], null).legacySnapshot);
 },
 legacyExport: legacySnapshot => JSON.stringify(backup.buildExport({ legacySnapshot }, at)),
 oldJSON: () => backup.validateBackup({ app: 'hybrid-training', schemaVersion: 8, history: [], draft }),
 bad: [
  () => model.validate({ ...draft, schemaVersion: 2 }),
  () => model.validate({ ...draft, schemaVersion: 4 }),
  () => model.validate({ ...draft, runningRuns: [{ ...runningRuns[0], segments: runningRuns[0].segments.concat(runningRuns[0].segments) }] }),
  () => model.validate({ ...draft, lifecycle: { ...lifecycle, activeBlock: 'anaerobic' } }),
  () => model.validate({ ...draft, runningRuns: [{ ...runningRuns[0], segments: [{ id: 'bad', speedKmh: Infinity, durationMs: 100 }] }] }),
  () => storageModel.references([{ ...settings.references[0], weekStart: '2026-12-01' }]),
  () => storageModel.references([...settings.references, ...settings.references]),
  () => fullBackup.parse(JSON.stringify({ ...snapshot, schemaVersion: 10 })),
  () => fullBackup.validate({ ...snapshot, settings: { ...settings, legacySnapshot: ['invalid'] } }),
  () => fullBackup.validate({ ...snapshot, settings: { ...settings, legacySnapshot: 99 } }),
  () => fullBackup.validate({ ...snapshot, settings: { ...settings, backup: 'not-a-date' } }),
  () => fullBackup.validateLegacyMetadata({ nested: JSON.parse('{"__proto__":{}}') }, at),

  () => fullBackup.parse(JSON.stringify({ ...snapshot, settings: { ...settings, __revision: 10 } })),
  () => fullBackup.parse(JSON.stringify({ ...snapshot, conflicts: [{ id: 'x', value: snapshot }] })),
  () => fullBackup.validate({ ...snapshot, settings: { ...settings, legacySnapshot: { nest: Array(50).fill(0).reduce(value => [value], true) } } }),
  () => fullBackup.parse(JSON.stringify(snapshot).replace('"settings":{','"settings":{"__proto__":{},'))
 ]
};
`, context);
assert.equal(context.cases.roundtrip(), context.cases.reference());
for (const archive of ['', '  {"opaque":"строка"}\r\n\t']) {
  assert.equal(context.cases.archive(archive), archive);
}
const archiveObject = { marker: 'старый архив', entries: [{ note: '' }] };
for (const value of ['архив', '', archiveObject]) {
  const localValue = JSON.parse(JSON.stringify(value));
  assert.deepEqual(JSON.parse(context.cases.legacyPlan({ legacySnapshot: value })), localValue);
  assert.deepEqual(JSON.parse(context.cases.legacyExport(value)).legacySnapshot, localValue);
}
assert.equal(JSON.parse(context.cases.legacyPlan({ legacySnapshot: archiveObject }, '')), '');
assert.equal(JSON.parse(context.cases.legacyPlan({ legacySnapshot: null })), null);
assert.equal(JSON.parse(context.cases.legacyPlan({})), null);
assert.equal(JSON.parse(context.cases.legacyPlan({ legacySnapshot: null }, '')), '');
assert.equal(context.cases.archive(null), null);
assert.throws(() => context.cases.legacyPlan({ legacySnapshot: 99 }), /Некорректный архив/);
assert.throws(context.cases.oldJSON, /версии 9/);
for (const run of context.cases.bad) assert.throws(run);
console.log('PASS: model versions, storage contract, full snapshot round-trip and malformed input rejection.');

const conflictingFull = vm.runInContext(
  "(()=>{const workout={...model.empty(),id:'old-attempt',completedAt:at};" +
  "workout.sections[0].exercises.push({id:'lift',exerciseId:'barbell-snatch',name:'Snatch',records:[" +
  "{id:'attempt',weightKg:80,reps:0,attempts:{successful:1,failed:0}}]});" +
  "const snapshot=fullBackup.build({revision:1,history:[workout],conflicts:[]},at);" +
  "return fullBackup.serialize(snapshot);})()", context);
assert.equal(JSON.parse(conflictingFull).history[0].sections[0].exercises[0].records[0].attempts.successful,1);
context.conflictingFullText=conflictingFull;
assert.throws(()=>vm.runInContext('fullBackup.parse(conflictingFullText)',context),/Противоречивый исход/);
console.log('PASS: existing conflicting attempts can be backed up without making them valid new imports.');
