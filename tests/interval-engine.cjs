'use strict';
const assert = require('node:assert/strict');
require('../interval-engine.js');
const { create, transition, project } = Hybrid.intervalEngine;

const lift = { exerciseId: 'lift', workMs: 100, restMs: 30, rounds: 2 };
const carry = { exerciseId: 'carry', workMs: 80, restMs: 40, rounds: 1 };
const sequential = { mode: 'sequential', exercises: [lift, carry] };
const single = { mode: 'sequential', exercises: [{ ...lift, rounds: 1 }] };
const circular = { mode: 'circular', rounds: 2, exercises: [lift, carry].map(({ rounds, ...item }) => item) };
const summary = plan => plan.map(p => [p.kind, p.durationMs, p.exerciseId, p.round]);

function session(config = sequential) {
  let { state, error } = create(config);
  assert.equal(error, null);
  return {
    view(now) {
      const { view, error } = project(state, now);
      assert.equal(error, null);
      return view;
    },
    command(type, { phaseId = state.plan[state.phaseIndex]?.id,
      sessionToken = state.sessionToken, revision } = {}) {
      const phase = ['tick', 'skip'].includes(type);
      const command = { type, sessionToken, expectedRevision: revision ?? (phase ? state.phaseRevision : state.globalRevision) };
      if (phase) command.phaseId = phaseId;
      return command;
    },
    apply(command, now, { error = null, changed = true, foreground = true } = {}) {
      const result = transition(state, command, now, foreground);
      assert.equal(result.error, error);
      assert.equal(result.changed, changed);
      if (changed) {
        assert.equal(result.state.phaseRevision, state.phaseRevision + 1);
        assert.equal(result.state.globalRevision, state.globalRevision + (Object.hasOwn(command, 'phaseId') ? 0 : 1));
      } else {
        assert.equal(result.state, state);
        assert.deepEqual(result.events, []);
      }
      state = result.state;
      return result.events;
    },
    send(type, now, options = {}) {
      return this.apply(this.command(type, options), now, options);
    }
  };
}

assert.deepEqual(summary(session().view(0).plan), [
  ['prepare', 5000, undefined, undefined], ['work', 100, 'lift', 1], ['rest', 30, 'lift', 1],
  ['work', 100, 'lift', 2], ['rest', 30, 'lift', 2], ['transition', 0, 'carry', 1], ['work', 80, 'carry', 1]
]);
assert.deepEqual(summary(session(circular).view(0).plan), [
  ['prepare', 5000, undefined, undefined], ['work', 100, 'lift', 1], ['rest', 30, 'lift', 1],
  ['transition', 0, 'carry', 1], ['work', 80, 'carry', 1], ['rest', 40, 'carry', 1],
  ['transition', 0, 'lift', 2], ['work', 100, 'lift', 2], ['rest', 30, 'lift', 2],
  ['transition', 0, 'carry', 2], ['work', 80, 'carry', 2]
]);
const noRest = { mode: 'sequential', exercises: [{ ...lift, restMs: 0 }, carry] };
assert.deepEqual(session(noRest).view(0).plan.map(p => p.kind), ['prepare', 'work', 'work', 'transition', 'work']);
const singleCircle = { ...circular, exercises: circular.exercises.slice(0, 1) };
assert.deepEqual(session(singleCircle).view(0).plan.map(p => p.kind), ['prepare', 'work', 'rest', 'work']);

const atDeadline = session(circular);
const plan = atDeadline.view(0).plan;
const cues = [...atDeadline.send('start', 10)];
let now = 10;
for (const phase of plan.filter(p => p.kind !== 'transition')) {
  assert.equal(atDeadline.view(now).phase.id, phase.id);
  now += phase.durationMs;
  cues.push(...atDeadline.send('tick', now));
}
const done = atDeadline.view(now);
assert.equal(done.status, 'finished');
assert.equal(done.phase, null);
assert.deepEqual(done.facts, plan.map(p => ({ phaseId: p.id, status: 'completed', elapsedMs: p.durationMs })));
assert.deepEqual(cues, [...plan.map(p => ({ type: 'phaseStarted', phaseId: p.id, kind: p.kind })), { type: 'sessionFinished' }]);
atDeadline.send('finish', now + 1, { changed: false });
atDeadline.send('resume', now + 1, { changed: false, error: 'SESSION_FINISHED' });

const jitter = session(single);
jitter.send('start', 0);
jitter.send('tick', 5000);
jitter.send('tick', 5050);
jitter.send('tick', 5120);
assert.deepEqual(jitter.view(5120).facts[1], { phaseId: 1, status: 'completed', elapsedMs: 100 });

const hidden = session(single);
hidden.send('start', 0);
hidden.send('tick', 5000);
hidden.send('tick', 5050);
hidden.send('tick', 5120, { foreground: false });
assert.deepEqual(hidden.view(5120).facts[1], { phaseId: 1, status: 'interrupted', elapsedMs: 50 });

const lock = session({mode:'sequential',exercises:[{...lift,workMs:10000,restMs:5000}]});
lock.send('start',0);
lock.send('tick',5000);
lock.send('tick',13500);
lock.send('tick',18000,{foreground:'background'});
assert.deepEqual(lock.view(18000).facts[1],{phaseId:1,status:'completed',elapsedMs:10000});
assert.equal(lock.view(18000).phase.kind,'rest');
assert.equal(lock.view(18000).confirmedElapsedMs,3000);
lock.send('tick',40000,{foreground:'background'});
assert.deepEqual(lock.view(40000).facts[2],{phaseId:2,status:'completed',elapsedMs:5000});
assert.equal(lock.view(40000).phase.kind,'work');
assert.equal(lock.view(40000).confirmedElapsedMs,0);

const loaded = session({ ...sequential, transitionMs: 500, exercises: [lift, { ...carry, weightKg: 16.5 }] });
const loadedPlan = loaded.view(0).plan;
assert.equal(loadedPlan.find(phase => phase.kind === 'transition').durationMs, 500);
assert.equal(loadedPlan[4].durationMs, 30);
assert.equal(loadedPlan.at(-1).restMs, 40);
assert.equal(loadedPlan.at(-1).weightKg, 16.5);

const late = session();
late.send('start', 0);
late.send('tick', 5000);
late.send('tick', 5030);
const beforeLate = late.view(9000);
assert.equal(beforeLate.due, true);
assert.equal(beforeLate.confirmedElapsedMs, 30);
assert.deepEqual(beforeLate, late.view(9000));
assert.deepEqual(late.send('tick', 9000), [{ type: 'phaseStarted', phaseId: 2, kind: 'rest' }]);
assert.deepEqual(late.view(9000).facts[1], { phaseId: 1, status: 'interrupted', elapsedMs: 30 });
assert.equal(late.view(9000).confirmedElapsedMs, 0);
assert.equal(late.view(9000).remainingMs, 30);
late.send('tick', 9000, { changed: false });
late.send('skip', 9000, { phaseId: 1, revision: beforeLate.phaseRevision, changed: false, error: 'STALE_REVISION' });
late.send('skip', 9000, { phaseId: 1, changed: false, error: 'STALE_PHASE' });
late.send('tick', 10000);
assert.deepEqual(late.view(10000).facts[2], { phaseId: 2, status: 'interrupted', elapsedMs: 0 });
assert.equal(late.view(10000).phase.id, 3);

for (const [type, status, nextCue] of [['pause', 'paused', []], ['finish', 'finished', [{ type: 'sessionFinished' }]],
  ['skip', 'running', [{ type: 'phaseStarted', phaseId: 2, kind: 'rest' }]]]) {
  for (const delay of [0, 1, 1000, 1001]) {
    const boundary = session();
    boundary.send('start', 0);
    boundary.send('tick', 5000);
    boundary.send('tick', 5040);
    assert.deepEqual(boundary.send(type, 5100 + delay), nextCue);
    const view = boundary.view(5100 + delay);
    assert.deepEqual(view.facts[1], { phaseId: 1, status: delay > 1000 ? 'interrupted' : 'completed', elapsedMs: delay > 1000 ? 40 : 100 });
    assert.equal(view.status, status);
    assert.equal(view.phaseStarted, type === 'skip');
    if (type === 'pause') {
      boundary.send('skip', 6200, { changed: false, error: 'INVALID_TRANSITION' });
      assert.deepEqual(boundary.send('resume', 6500), [{ type: 'phaseStarted', phaseId: 2, kind: 'rest' }]);
      assert.equal(boundary.view(6500).confirmedElapsedMs, 0);
    }
  }
}

const gap = session();
gap.send('start', 0);
gap.send('tick', 5000);
gap.send('tick', 5010);
gap.send('gap', 9000);
gap.send('gap', 9100, { changed: false });
gap.send('pause', 9200, { changed: false });
gap.send('tick', 9300, { changed: false });
assert.equal(gap.view(9300).confirmedElapsedMs, 10);
assert.deepEqual(gap.send('resume', 9500), []);
gap.send('pause', 9520);
assert.equal(gap.view(9600).confirmedElapsedMs, 30);
assert.deepEqual(gap.send('skip', 9600), []);
assert.deepEqual(gap.view(9600).facts[1], { phaseId: 1, status: 'skipped', elapsedMs: 30 });
gap.send('finish', 9700);
assert.equal(gap.view(9700).facts.length, 2);

const stopped = session(single);
stopped.send('start', 0);
stopped.send('skip', 2000);
stopped.send('finish', 2025);
assert.deepEqual(stopped.view(2025).facts, [
  { phaseId: 0, status: 'skipped', elapsedMs: 2000 }, { phaseId: 1, status: 'interrupted', elapsedMs: 25 }
]);
const last = session(single);
last.send('start', 0);
last.send('tick', 5000);
assert.deepEqual(last.send('pause', 5100), [{ type: 'sessionFinished' }]);
assert.equal(last.view(5100).status, 'finished');

const badPlans = [null, {}, { ...single, mode: 'unknown' }, { ...single, exercises: [] },
  { ...single, exercises: Array(1) }, { ...circular, rounds: 501 }, { ...circular, rounds: 0 },
  { ...circular, exercises: [lift] }, { ...single, rounds: 1 }, { ...single, exercises: [{ ...lift, rounds: 1001 }] },
  ...[{ workMs: 0 }, { workMs: 1.5 }, { restMs: -1 }, { restMs: Infinity }, { rounds: -1 }, { exerciseId: '' }]
    .map(change => ({ ...single, exercises: [{ ...lift, ...change }] }))];
for (const config of badPlans) assert.deepEqual(create(config), { state: null, error: 'INVALID_PLAN' });
const getter = () => assert.fail('input accessor must not run');
const accessorConfig = { ...single, get exercises() { return getter(); } };
assert.equal(create(accessorConfig).error, 'INVALID_PLAN');
const max = Number.MAX_SAFE_INTEGER;
const limit = session({ ...single, exercises: [{ ...lift, rounds: 1000, workMs: max }] });
assert.equal(limit.view(0).plan.filter(p => p.kind === 'work').length, 1000);
limit.send('start', max - 5000);
limit.send('tick', max);
assert.equal(limit.view(max).remainingMs, max);
assert.equal(limit.view(max).confirmedElapsedMs, 0);

const { state: idle } = create(single);
const globalFields = { sessionToken: idle.sessionToken, expectedRevision: 0 };
assert.equal(transition(idle, { ...globalFields, type: 'finish' }, 0).error, 'INVALID_TRANSITION');
assert.equal(transition(idle, { ...globalFields, get type() { return getter(); } }, 0).error, 'INVALID_COMMAND');
assert.equal(transition(idle, { ...globalFields, type: 'pause', phaseId: 0 }, 0).error, 'INVALID_COMMAND');
assert.equal(transition(idle, { ...globalFields, type: 'tick' }, 0).error, 'INVALID_COMMAND');
assert.equal(transition(idle, { type: 'start', expectedRevision: 0 }, 0).error, 'INVALID_COMMAND');
assert.equal(transition({ ...idle }, { ...globalFields, type: 'start' }, 0).error, 'INVALID_STATE');
const negative = session();
negative.send('start', 100);
for (const t of [-1, 0.1, NaN, Infinity, max + 1]) {
  negative.send('tick', t, { changed: false, error: 'INVALID_TIME' });
  assert.equal(project(idle, t).error, 'INVALID_TIME');
}
negative.send('tick', 99, { changed: false, error: 'CLOCK_REGRESSION' });
negative.send('tick', 110);
negative.send('tick', 109, { changed: false, error: 'CLOCK_REGRESSION' });
assert.equal(negative.view(110).confirmedElapsedMs, 10);
assert.throws(() => { negative.view(110).plan[0].durationMs = 0; }, TypeError);

for (const type of ['pause', 'finish']) for (const tickFirst of [true, false]) {
  const race = session();
  race.send('start', 0);
  const tick = race.command('tick');
  const control = race.command(type);
  const cues = tickFirst ? [...race.apply(tick, 5000), ...race.apply(control, 5000)] : [
    ...race.apply(control, 5000), ...race.apply(tick, 5000, { changed: false, error: 'STALE_REVISION' })
  ];
  const view = race.view(5000);
  assert.equal(view.status, type === 'pause' ? 'paused' : 'finished');
  assert.equal(view.globalRevision, 2);
  assert.equal(view.confirmedElapsedMs, 0);
  assert.deepEqual(view.facts, [{ phaseId: 0, status: 'completed', elapsedMs: 5000 },
    ...(tickFirst && type === 'finish' ? [{ phaseId: 1, status: 'interrupted', elapsedMs: 0 }] : [])]);
  race.apply(control, 5000, { changed: false, error: type === 'pause' ? 'STALE_REVISION' : null });
  if (type === 'pause') cues.push(...race.send('resume', 6000));
  assert.deepEqual(cues.map(cue => cue.type === 'sessionFinished' ? cue.type : cue.phaseId),
    type === 'pause' ? [1] : tickFirst ? [1, 'sessionFinished'] : ['sessionFinished']);
}

for (const type of ['pause', 'finish']) {
  const queued = session();
  queued.send('start', 0);
  const control = queued.command(type);
  const oldSkip = queued.command('skip');
  queued.send('tick', 5000);
  queued.send('tick', 5100);
  queued.send('tick', 5130);
  queued.send('tick', 5150);
  assert.equal(queued.view(5150).globalRevision, control.expectedRevision);
  queued.apply(oldSkip, 5150, { changed: false, error: 'STALE_REVISION' });
  queued.apply(control, 5150);
  const view = queued.view(5150);
  assert.equal(view.status, type === 'pause' ? 'paused' : 'finished');
  assert.equal(type === 'pause' ? view.confirmedElapsedMs : view.facts.at(-1).elapsedMs, 20);
}

for (const status of ['running', 'paused']) for (const finishFirst of [true, false]) {
  const competing = session();
  competing.send('start', 0);
  if (status === 'paused') competing.send('pause', 100);
  const control = competing.command(status === 'paused' ? 'resume' : 'pause');
  const finish = competing.command('finish');
  competing.apply(finishFirst ? finish : control, 200);
  competing.apply(finishFirst ? control : finish, 200, { changed: false, error: 'STALE_REVISION' });
  assert.equal(competing.view(200).status, finishFirst ? 'finished' : status === 'running' ? 'paused' : 'running');
}

const controls = session();
controls.send('start', 0);
const firstPause = controls.command('pause');
const earlyResume = controls.command('resume');
controls.apply(earlyResume, 100, { changed: false });
controls.apply(firstPause, 100);
controls.apply(earlyResume, 200, { changed: false, error: 'STALE_REVISION' });
const resume = controls.command('resume');
const extraPause = controls.command('pause');
controls.apply(resume, 500);
controls.apply(extraPause, 500, { changed: false, error: 'STALE_REVISION' });
controls.apply(resume, 500, { changed: false, error: 'STALE_REVISION' });
assert.equal(controls.view(500).confirmedElapsedMs, 100);

const natural = session(single);
natural.send('start', 0);
const naturalFinish = natural.command('finish');
natural.send('tick', 5000);
natural.send('tick', 5100);
natural.apply(naturalFinish, 5100, { changed: false });

const previous = session();
const current = session();
previous.send('start', 0);
current.send('start', 0);
for (const type of ['pause', 'finish', 'tick', 'skip']) {
  current.apply(previous.command(type), 20, { changed: false, error: 'STALE_SESSION' });
}
current.send('finish', 20, { sessionToken: {}, changed: false, error: 'STALE_SESSION' });
assert.equal(current.view(20).confirmedElapsedMs, 0);
current.send('finish', 20);
current.apply(previous.command('finish'), 20, { changed: false, error: 'STALE_SESSION' });
assert.deepEqual(current.view(20).facts, [{ phaseId: 0, status: 'interrupted', elapsedMs: 20 }]);

console.log('PASS: interval plans, time accounting, phase/global races, session isolation, replay and cues.');
