'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadModel() {
  const context = vm.createContext({ window: {}, TextEncoder });
  for (const file of ['data', 'timing', 'running-engine', 'storage-model', 'model', 'coach', 'backup', 'full-backup']) {
    const name = file + '.js';
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context, { filename: name });
    if (file === 'data') context.Hybrid = context.window.Hybrid;
  }
  return context;
}

const rows = value => Array.isArray(value) ? value : [];
const present = value => value !== undefined && value !== null && value !== '';

function countEntries(workout) {
  if (Array.isArray(workout?.items)) return { legacyItems: workout.items.length };
  return {
    records: rows(workout?.sections).flatMap(section => rows(section?.exercises))
      .reduce((sum, exercise) => sum + rows(exercise?.records).length, 0),
    groupResults: rows(workout?.groups).reduce((sum, group) =>
      sum + Number(group?.result != null) + rows(group?.roundResults).length, 0),
    intervalResults: rows(workout?.intervalRuns).reduce((sum, run) => sum + rows(run?.results).length, 0),
    runningRuns: rows(workout?.runningRuns).length
  };
}
const total = counts => Object.values(counts).reduce((sum, value) => sum + value, 0);
function addCounts(target, counts) {
  for (const [key, count] of Object.entries(counts)) target[key] = (target[key] ?? 0) + count;
}

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
}

function validateEnvelope(source) {
  if (source?.kind === 'analytics') throw Error('An analytical export is not a history migration source.');
  if (source?.app !== 'hybrid-training' || !Number.isInteger(source.schemaVersion) ||
      source.schemaVersion < 1 || source.schemaVersion > 9 || !Array.isArray(source.history) || source.history.length > 10000) {
    throw Error('Expected a Hybrid Training history export (JSON v1–8) or full snapshot (JSON v9).');
  }
  if (source.historyCorrections !== undefined) throw Error('An isolated history correction is not a full source export.');
  if (source.schemaVersion === 9 && (source.kind !== 'full' || !source.settings || Array.isArray(source.settings) ||
      typeof source.settings !== 'object' || !Array.isArray(source.conflicts) ||
      !Number.isSafeInteger(source.sourceRevision) || source.sourceRevision < 0 ||
      ![undefined, 4, 5, 6, 7, 8].includes(source.storageVersion))) {
    throw Error('Expected a full v9 snapshot with a supported storage protocol.');
  }
}

// Match array elements by identity so canonical ordering does not look like dropped data.
function droppedFields(before, after, at, report) {
  if (!before || typeof before !== 'object' || !after || typeof after !== 'object') return;
  if (Array.isArray(before)) {
    if (!Array.isArray(after)) return;
    const keyed = new Map(after.flatMap(item => {
      const key = item?.id ?? item?.phaseId ?? item?.round;
      return key === undefined ? [] : [[key, item]];
    }));
    before.forEach((value, index) => {
      const key = value?.id ?? value?.phaseId ?? value?.round;
      const match = key === undefined ? after[index] : keyed.get(key);
      if (match !== undefined) droppedFields(value, match, at + '[' + index + ']', report);
    });
    return;
  }
  for (const [key, value] of Object.entries(before)) {
    if (Object.hasOwn(after, key)) droppedFields(value, after[key], at + '.' + key, report);
    else if (present(value)) report(at + '.' + key);
  }
}

function adaptHistory(text) {
  const context = loadModel();
  const { model, fullBackup, exerciseProfiles, recording } = context.Hybrid;
  if (Buffer.byteLength(text) > fullBackup.maxBytes) throw Error('Input exceeds 50 MB.');
  context.sourceText = text;
  const source = vm.runInContext('JSON.parse(sourceText)', context);
  fullBackup.fingerprint(source); // Bound nesting, reject dangerous keys and non-finite numbers.
  validateEnvelope(source);
  const supported = new Set(Object.keys(exerciseProfiles));
  const report = {
    sourceVersion: source.schemaVersion,
    sourceWorkouts: source.history.length, transferredWorkouts: 0, excludedWorkouts: 0,
    sourceEntries: {}, excludedEntries: {}, transferredEntries: {},
    incompatibleExercises: [], excluded: [], fieldDiagnostics: [],
    omittedTopLevel: Object.keys(source).filter(key => !['app', 'schemaVersion', 'kind', 'exportedAt',
      'sourceRevision', 'storageVersion', 'history'].includes(key)),
    omittedSettings: Object.keys(source.settings ?? {}),
    omittedConflicts: rows(source.conflicts).length,
    fatal: []
  };
  const ids = new Map(), conflicts = new Set(), incompatible = new Set();
  for (const workout of source.history) {
    addCounts(report.sourceEntries, countEntries(workout));
    if (typeof workout?.id !== 'string') continue;
    if (ids.has(workout.id) && stableJson(workout) !== stableJson(ids.get(workout.id))) conflicts.add(workout.id);
    else ids.set(workout.id, workout);
  }
  if (conflicts.size) report.fatal.push({ reason: 'conflictingWorkoutIds', workoutIds: [...conflicts] });
  const retained = [], seen = new Set();

  for (const [index, raw] of source.history.entries()) {
    const location = { workoutIndex: index + 1, ...(typeof raw?.id === 'string' ? { workoutId: raw.id } : {}) };
    const omitted = [];
    const exclude = (reason, counts, detail = {}) => omitted.push({ ...location, reason, counts, ...detail });
    const diagnostic = (reason, field, detail = {}) => report.fieldDiagnostics.push({ ...location, reason, field, ...detail });
    const unknownExercise = id => {
      if (typeof id === 'string') incompatible.add(id);
      return { exerciseId: typeof id === 'string' ? id : null };
    };
    try {
      if (conflicts.has(raw?.id)) throw Error('Conflicting workouts share an ID.');
      if (seen.has(raw?.id)) throw Error('Duplicate workout already processed.');
      if (typeof raw?.id === 'string') seen.add(raw.id);
      if (source.schemaVersion === 9 && raw?.schemaVersion === 3 &&
          fullBackup.workoutProtocol(raw) > (source.storageVersion ?? 0)) throw Error('Workout requires a declared storage protocol.');
      if (source.schemaVersion < 9 && raw?.schemaVersion === 3) throw Error('Model v3 requires a v9 source snapshot.');

      let candidate;
      if (source.schemaVersion === 1) {
        if (!Array.isArray(raw?.items)) throw Error('Missing legacy items.');
        // Keep original positions for the runtime's deterministic legacy IDs,
        // even when an earlier exercise is excluded.
        const items = raw.items.map((item, position) => {
          const field = 'items[' + position + ']';
          const sets = item?.sets === '' ? 1 : Number(item?.sets);
          const invalidSets = !['number', 'string'].includes(typeof item?.sets) || !Number.isInteger(sets) || sets < 1 || sets > 500;
          let reason;
          if (!supported.has(item?.exerciseId)) reason = 'incompatibleExercise';
          else if (invalidSets) reason = 'ambiguousLegacySetCount';
          if (reason) {
            exclude(reason, { legacyItems: 1 }, { field, ...(reason === 'incompatibleExercise' ? unknownExercise(item?.exerciseId) : {}) });
            return { sectionId: 'skill', exerciseId: '__excluded__', name: '_', sets: '', weight: '', reps: '', time: '' };
          }
          for (const key of ['weight', 'reps', 'time']) {
            if (present(item[key]) && (!['number', 'string'].includes(typeof item[key]) ||
                typeof item[key] === 'string' && !item[key].trim())) throw Error('Invalid legacy measurement at ' + field + '.' + key + '.');
          }
          if (sets > 1 && present(item.time)) diagnostic('legacyAggregateTimeKeptAsNote', field + '.time');
          return { ...item, time: item.time ?? '' };
        });
        candidate = model.legacy({ ...raw, items }, true);
        candidate = { ...candidate, sections: candidate.sections.map(section => ({
          ...section, exercises: section.exercises.filter(exercise => exercise.exerciseId !== '__excluded__')
        })) };
      } else {
        if (!Array.isArray(raw?.sections) || raw.sections.some(section => !Array.isArray(section?.exercises))) {
          throw Error('Missing workout sections or exercises.');
        }
        let intervalRuns = raw.intervalRuns;
        const phaseLinks = new Map();
        if (Array.isArray(intervalRuns)) {
          intervalRuns = intervalRuns.filter((run, position) => {
            if (!Array.isArray(run?.phases)) throw Error('Missing interval phases.');
            const ids = [...new Set(run.phases.filter(phase =>
              phase?.kind === 'work' || phase?.exerciseId !== undefined).map(phase => phase?.exerciseId))];
            const unsupported = ids.filter(id => !supported.has(id));
            if (unsupported.length) {
              exclude('incompatibleIntervalProtocol', { intervalResults: rows(run.results).length },
                { field: 'intervalRuns[' + position + ']', exercises: unsupported.map(unknownExercise) });
              return false;
            }
            const measured = new Set(rows(run.results).map(result => result?.phaseId));
            for (const phase of run.phases) if (phase.kind === 'work' && measured.has(phase.id)) {
              phaseLinks.set(run.id + ':' + phase.id, phase.exerciseId);
            }
            return true;
          });
        }
        const originalGroups = new Set(), retainedGroups = new Set();
        const sections = raw.sections.map((section, sectionIndex) => ({
          ...section, exercises: section.exercises.flatMap((exercise, exerciseIndex) => {
            const field = 'sections[' + sectionIndex + '].exercises[' + exerciseIndex + ']';
            if (exercise?.groupId) originalGroups.add(exercise.groupId);
            if (!Array.isArray(exercise?.records)) throw Error('Missing exercise records at ' + field + '.');
            if (!supported.has(exercise.exerciseId)) {
              exclude('incompatibleExercise', { records: exercise.records.length }, { field, ...unknownExercise(exercise.exerciseId) });
              return [];
            }
            const records = exercise.records.filter((record, row) => {
              const address = field + '.records[' + row + ']';
              const explicit = typeof record?.id === 'string' && /^interval:([^:]+:[^:]+):/.exec(record.id);
              const conflict = record && model.hasAttemptConflict(exercise, record);
              if (conflict) diagnostic('conflictingAttemptOutcome', address + '.attempts');
              const reason = conflict ? 'conflictingAttemptOutcome' : record?.pending === true ? 'unconfirmedRecord' :
                explicit && phaseLinks.get(explicit[1]) !== exercise.exerciseId ? 'unresolvedIntervalLink' : null;
              if (reason) exclude(reason, { records: 1 }, { field: address });
              return !reason;
            });
            if (exercise.groupId) retainedGroups.add(exercise.groupId);
            return [{ ...exercise, records }];
          })
        }));
        const groups = Array.isArray(raw.groups) ? raw.groups.filter((group, position) => {
          if (!originalGroups.has(group?.id) || retainedGroups.has(group.id)) return true;
          exclude('groupWithoutCompatibleMembers', { groupResults: Number(group.result != null) + rows(group.roundResults).length },
            { field: 'groups[' + position + ']' });
          return false;
        }) : raw.groups;
        candidate = { ...raw, sections, ...(raw.groups !== undefined ? { groups } : {}),
          ...(intervalRuns !== undefined ? { intervalRuns } : {}) };
        if (raw.intervalRuns?.length && intervalRuns?.length === 0) {
          delete candidate.intervalRuns;
          delete candidate.intervalVersion;
          if (!candidate.lifecycle && candidate.runningRuns === undefined) candidate.schemaVersion = 2;
        }
      }
      const result = model.validate(candidate, true);
      // Normalization can discard placeholders and unconfirmed group rows.
      const resultCounts = countEntries(result);
      for (const [key, count] of Object.entries(countEntries(candidate))) {
        const difference = count - (resultCounts[key] ?? 0);
        if (difference > 0) exclude('emptyOrUnconfirmedEntry', { [key]: difference });
      }
      droppedFields(candidate, result, 'workout', field => diagnostic('fieldNotInCurrentModel', field));
      for (const [sectionIndex, section] of result.sections.entries()) {
        for (const [exerciseIndex, exercise] of section.exercises.entries()) {
          const profile = exercise.recording ?? recording.defaults[exercise.exerciseId];
          const fields = profile ? recording.fields(profile) : [];
          for (const [row, record] of exercise.records.entries()) {
            const address = 'result.sections[' + sectionIndex + '].exercises[' + exerciseIndex + '].records[' + row + ']';
            for (const field of fields) if (!present(record[field])) diagnostic('measurementMissing', address + '.' + field);
            if (!exercise.recording && present(record.weightKg) && !record.weightBasis) diagnostic('weightBasisUnknown', address + '.weightBasis');
            if (context.Hybrid.attemptExerciseIds.includes(exercise.exerciseId) &&
                !record.attempts && !present(record.reps)) diagnostic('attemptOutcomeUnknown', address + '.attempts');
          }
        }
      }
      retained.push(result);
      report.excluded.push(...omitted);
      for (const removed of omitted) addCounts(report.excludedEntries, removed.counts);
      addCounts(report.transferredEntries, resultCounts);
    } catch (error) {
      // A structurally invalid workout is indivisible: report all its records
      // as excluded exactly once, including any earlier catalog exclusions.
      const counts = countEntries(raw);
      report.excluded.push(...omitted.map(({ counts: ignored, ...entry }) => entry), {
        ...location, reason: 'workoutRejected', counts, detail: error.message
      });
      addCounts(report.excludedEntries, counts);
    }
  }

  report.incompatibleExercises = [...incompatible].sort();
  report.transferredWorkouts = retained.length;
  report.excludedWorkouts = report.sourceWorkouts - retained.length;
  report.sourceEntryCount = total(report.sourceEntries);
  report.excludedEntryCount = total(report.excludedEntries);
  report.retainedSourceEntryCount = report.sourceEntryCount - report.excludedEntryCount;
  report.transferredEntryCount = total(report.transferredEntries);
  if (!retained.length) report.fatal.push({ reason: 'noCompatibleWorkouts' });
  if (report.fatal.length) return { snapshot: null, report };
  context.payload = JSON.stringify({ history: retained, revision: 0, conflicts: [] });
  context.exportedAt = Number.isFinite(Date.parse(source.exportedAt))
    ? new Date(source.exportedAt).toISOString() : new Date(0).toISOString();
  if (context.exportedAt === new Date(0).toISOString() && !Number.isFinite(Date.parse(source.exportedAt))) {
    report.fieldDiagnostics.push({ reason: 'exportTimestampUnavailable', field: 'exportedAt' });
  }
  const snapshot = vm.runInContext('Hybrid.fullBackup.build(JSON.parse(payload), exportedAt)', context);
  fullBackup.parse(fullBackup.serialize(snapshot));
  return { snapshot, report };
}

function main([input, output, reportPath]) {
  if (!input || !output || !reportPath) throw Error('Usage: node tools/adapt-history.cjs <input.json> <history.json> <report.json>');
  const targets = [output, reportPath].map(file => path.resolve(file));
  const distinct = process.platform === 'win32' ? targets.map(file => file.toLowerCase()) : targets;
  if (distinct[0] === distinct[1]) throw Error('History and report must be different files.');
  for (const target of targets) if (fs.existsSync(target)) throw Error('An output path already exists. Choose new file names.');
  if (fs.statSync(input).size > 50 * 1024 * 1024) throw Error('Input exceeds 50 MB.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(input));
  const { snapshot, report } = adaptHistory(text);
  // Write the report before the importable artifact. Exclusive creation also
  // protects the source through existing hard links and symbolic links.
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  if (snapshot) fs.writeFileSync(output, JSON.stringify(snapshot) + '\n', { flag: 'wx' });
  console.log('Workouts accepted: ' + report.transferredWorkouts + '/' + report.sourceWorkouts +
    '; input entries excluded: ' + report.excludedEntryCount + '; output entries: ' + report.transferredEntryCount + '.');
  if (!snapshot) process.exitCode = 2;
}

if (require.main === module) {
  try {
    if (process.argv.length !== 5) throw Error('Usage: node tools/adapt-history.cjs <input.json> <history.json> <report.json>');
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.name === 'SyntaxError' ? 'Malformed JSON input.' : error.message);
    process.exitCode = 1;
  }
}

module.exports = { adaptHistory };
