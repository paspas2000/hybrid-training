'use strict';
const assert = require('node:assert/strict');
require('../timer-engine.js');
const { create, transition, project, blockIds } = Hybrid.timerEngine;
const ids = ['skill','lower','upper','capacity','anaerobic','endurance'];
assert.deepEqual(blockIds, ids);
let state;
function step(type, blockId, now, expected = 'changed', revision = state.revision) {
  const cmd = { type, expectedEngineRevision: revision };
  if (blockId !== null) cmd.blockId = blockId;
  const before = JSON.stringify(state);
  const result = transition(state, cmd, now);
  assert.equal(JSON.stringify(state), before);
  assert.equal(result.error, ['changed','noop'].includes(expected) ? null : expected);
  assert.equal(result.changed, expected === 'changed');
  if (result.changed) assert.equal(result.state.revision, state.revision + 1);
  else assert.equal(result.state, state);
  state = result.state;
}
function view(at) {
  const {view, error} = project(state, at);
  assert.equal(error, null);
  const active = ids.filter(id => view.blocks[id].status === 'running');
  assert.deepEqual(active, view.activeBlock ? [view.activeBlock] : []);
  assert.ok(ids.reduce((sum,id) => sum + view.blocks[id].elapsedMs, 0) <= view.elapsedMs);
  return view;
}
for (const [i, source] of ids.entries()) for (const target of ids.filter(id => id !== source)) {
  state = create();
  assert.equal(view(500).status, 'idle');
  step('resume',source,0,'INVALID_TRANSITION');
  step('start',source,0);
  step('start',source,0,'noop');
  step('pause',source,1,'STALE_REVISION',0);
  if (i >= 4) {
    step('start',target,10,'EXPLICIT_STOP_REQUIRED');
    step('pause',source,10);
  }
  step('start',target,10);
  assert.equal(view(15).blocks[source].elapsedMs,10);
  assert.equal(view(15).blocks[target].elapsedMs,5);
  step('finishBlock',target,15);
  step('finishBlock',target,16,'noop');
  step('resume',source,20);
  step('pause',source,25);
  step('pause',source,25,'noop');
  step('resume',target,30);
  step('finishWorkout',null,40);
  step('finishWorkout',null,41,'noop');
  step('resume',target,41,'WORKOUT_FINISHED');
  const final = view(100);
  assert.equal(final.elapsedMs,40);
  assert.equal(final.blocks[target].elapsedMs,15);
  assert.equal(final.blocks[source].elapsedMs,15);
}
state = create();
step('start','skill',1);
for (const [time,error] of [[0,'CLOCK_REGRESSION'], ...[-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1].map(n => [n,'INVALID_TIME'])]) {
  step('pause','skill',time,error);
  assert.equal(project(state,time).error,error);
}
step('pause','constructor',1,'INVALID_COMMAND');
step('unknown','skill',1,'INVALID_COMMAND');
step('finishBlock','upper',1,'INVALID_TRANSITION');
const malformed = { get type() { throw Error('unexpected getter'); } };
assert.equal(transition(state,malformed,1).error,'INVALID_COMMAND');
assert.equal(view(Number.MAX_SAFE_INTEGER).blocks.skill.elapsedMs, Number.MAX_SAFE_INTEGER-1);
step('pause','skill',Number.MAX_SAFE_INTEGER);
assert.equal(view(Number.MAX_SAFE_INTEGER).elapsedMs,Number.MAX_SAFE_INTEGER-1);
console.log('PASS: all 30 directed switches, lifecycle, clock boundaries, errors, replay and time conservation.');
