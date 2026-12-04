'use strict';

const sections = ['skill', 'lower', 'upper', 'capacity', 'anaerobic', 'endurance'];
const at = '2026-12-03T10:00:00.000Z';
const phaseTarget = { exerciseId: 'burpee', exerciseIndex: 0, round: 1 };

function workout(id, entries = {}) {
  return { schemaVersion: 2, id, date: at.slice(0, 10), completedAt: at, note: id,
    sections: sections.map(block => ({ id: block, exercises: entries[block] ?? [] })) };
}

function exercise(exerciseId, records, extra = {}) {
  return { id: 'exercise-' + exerciseId, exerciseId, name: exerciseId, note: '', records, ...extra };
}

function source() {
  const historical = workout('Переход: интервалы и бег', {
    skill: [exercise('barbell-snatch', [
      { id: 'success', weightKg: 50, weightBasis: 'total', attempts: { successful: 1, failed: 0 } },
      { id: 'failure', weightKg: 55, weightBasis: 'total', attempts: { successful: 0, failed: 1 } },
      { id: 'unknown', weightKg: 60, note: '' }
    ])],
    lower: [exercise('front-squat', [
      { id: 'three-sets', weightKg: 80, weightBasis: 'total', reps: 5, sets: 3 },
      { id: 'one-set', weightKg: 80, weightBasis: 'total', reps: 4 }
    ], { variant: 'Пауза', recording: {version:1,type:'weighted',weight:'total',equipment:'barbell',
      implements:1,distanceUnit:'m',distance:false,time:false} })],
    capacity: [exercise('farmer', [
      { id: 'zero', weightKg: 32, weightBasis: 'perImplement', distanceM: 0 },
      { id: 'unknown-distance', weightKg: 32, weightBasis: 'perImplement' }
    ]), exercise('custom:private', [{ id: 'unsupported', reps: 8 }])],
    anaerobic: [exercise('burpee', [{ id: 'interval:burpee-v1-series-demo:1:explicit', reps: 12, durationSec: 30 }])]
  });
  const id = historical.id;
  Object.assign(historical, {
    schemaVersion: 3,
    sectionTiming: { anaerobic: { elapsedSec: 35 }, endurance: { elapsedSec: 36 } },
    lifecycle: { sessionId: id, state: 'finished', timerVersion: 1, elapsedMs: 71000 },
    intervalVersion: 1,
    intervalRuns: [{ id: 'burpee-v1-series-demo', status: 'finished',
      phases: [{ id: '0', kind: 'prepare', durationMs: 5000 }, { ...phaseTarget, id: '1', kind: 'work', durationMs: 30000 }],
      results: [{ phaseId: '0', status: 'completed', durationMs: 5000 }, { phaseId: '1', status: 'completed', durationMs: 30000 }] }],
    runningVersion: 1,
    runningRuns: [{ id: 'run-demo', status: 'finished', speedKmh: 10,
      segments: [{ speedKmh: 10, durationMs: 36000 }], corrections: { activeMs: 72000, distanceM: 250 } }]
  });
  return { app: 'hybrid-training', schemaVersion: 9, kind: 'full', storageVersion: 6, exportedAt: at, sourceRevision: 42,
    history: [historical, workout('Переход: силовая запись', { lower: [
      exercise('front-squat', [{ id: 'second-workout', weightKg: 80, reps: 2 }])
    ] })],
    settings: { catalog: [{ id: 'custom:private' }], templates: [], draft: { note: 'omitted' },
      plans: [{ id: 'old', weekStart: '2026-11-30', revisions: [] }], preferences: { collapsedHint: true } },
    conflicts: [] };
}

module.exports = { source, workout, exercise, at };
