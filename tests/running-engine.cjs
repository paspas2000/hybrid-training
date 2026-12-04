'use strict';
const assert = require('node:assert/strict');
require('../running-engine.js');
require('../timer-engine.js');
const { create, transition, project } = Hybrid.runningEngine;

function session(speedKmh = 10) {
  let { state, error } = create(speedKmh);
  assert.equal(error, null);
  return {
    get state() { return state; },
    view(nowMs) {
      const result = project(state, nowMs);
      assert.equal(result.error, null);
      return result.view;
    },
    command(type, fields) {
      return { type, sessionToken: state.sessionToken, expectedRevision: state.revision, ...fields };
    },
    apply(command, nowMs, expected = true) {
      const result = transition(state, command, nowMs);
      assert.equal(result.error, typeof expected === 'string' ? expected : null);
      assert.equal(result.changed, expected === true);
      if (result.changed) assert.equal(result.state.revision, state.revision + 1);
      else assert.equal(result.state, state);
      state = result.state;
    },
    send(type, nowMs, fields, expected) {
      this.apply(this.command(type, fields), nowMs, expected);
    }
  };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12, `${actual} != ${expected}`);
}

const run = session();
run.send('start', 1_000);
const first = run.state;
const live = run.view(361_000);
assert.deepEqual(live.calculated, { activeMs: 360_000, distanceM: 1_000, averageSpeedKmh: 10, paceSecPerKm: 360 });
assert.deepEqual(live.segments, []);
assert.equal(run.state, first);
run.send('setSpeed', 361_000, { speedKmh: 15 });
const firstSegment = run.state.segments[0];
assert.deepEqual(firstSegment, { startMs: 1_000, endMs: 361_000, durationMs: 360_000, speedKmh: 10, distanceM: 1_000 });
assert.equal(run.view(361_000).activeSegment.durationMs, 0);
run.send('pause', 601_000);
const paused = run.view(901_000);
assert.deepEqual(paused.calculated, { activeMs: 600_000, distanceM: 2_000, averageSpeedKmh: 12, paceSecPerKm: 300 });
assert.equal(paused.activeSegment, null);
run.send('resume', 901_000);
run.send('finish', 1_141_000);
const final = run.view(2_000_000);
assert.deepEqual(final.segments.map(s => [s.startMs, s.endMs, s.speedKmh]), [
  [1_000, 361_000, 10], [361_000, 601_000, 15], [901_000, 1_141_000, 15]
]);
assert.equal(final.segments[0], firstSegment);
assert.deepEqual(final.calculated, { activeMs: 840_000, distanceM: 3_000, averageSpeedKmh: 3_000 / (840_000 / 3600), paceSecPerKm: 280 });
assert.equal(final.corrections, null);
assert.throws(() => { firstSegment.speedKmh = 5; }, TypeError);
assert.throws(() => final.segments.push(firstSegment), TypeError);
run.send('correct', 2_000_000, { activeMs: null, distanceM: 2_900 });
const corrected = run.view(2_000_000);
assert.deepEqual(corrected.corrections, { activeMs: null, distanceM: 2_900 });
assert.ok(Object.isFrozen(corrected.corrections));
assert.equal(corrected.calculated, final.calculated);
assert.equal(corrected.segments, final.segments);
run.send('correct', 2_000_001, { activeMs: null, distanceM: 2_900 }, false);
run.send('correct', 2_000_001, { activeMs: 0, distanceM: null });
assert.deepEqual(run.state.corrections, { activeMs: 0, distanceM: null });
run.send('correct', 2_000_002, { activeMs: null, distanceM: null });
assert.equal(run.state.corrections, null);
run.send('correct', 2_000_003, { activeMs: -1, distanceM: Infinity }, 'INVALID_CORRECTION');

const boundary = session(8.13);
boundary.send('start', 0);
boundary.send('setSpeed', 0, { speedKmh: 9.17 });
boundary.send('setSpeed', 0, { speedKmh: 8.13 });
const segments = 600;
for (let time = 1; time <= segments; time++) {
  boundary.send('setSpeed', time, { speedKmh: time % 2 ? 9.17 : 8.13 });
}
boundary.send('finish', segments);
const fine = boundary.view(segments);
assert.equal(fine.segments.length, segments);
assert.equal(fine.calculated.activeMs, segments);
near(fine.calculated.distanceM, (8.13 + 9.17) * (segments / 2) / 3600);
near(fine.calculated.averageSpeedKmh, (8.13 + 9.17) / 2);
near(fine.calculated.paceSecPerKm, 3600 / ((8.13 + 9.17) / 2));

const gaps = session();
gaps.send('start', 100);
gaps.view(10_000); // A projected reading is not a trusted observation.
gaps.send('gap', 10_000, { confirmedThroughMs: 99 }, 'INVALID_GAP');
gaps.send('gap', 10_000, { confirmedThroughMs: 10_001 }, 'INVALID_GAP');
gaps.send('gap', 10_000, { confirmedThroughMs: 1_000 });
assert.equal(gaps.state.incomplete, true);
assert.equal(gaps.state.calculated.activeMs, 900);
assert.equal(gaps.state.segments[0].endMs, 1_000);
gaps.send('gap', 11_000, { confirmedThroughMs: 10_000 }, false);
gaps.send('resume', 12_000);
gaps.send('gap', 15_000, { confirmedThroughMs: 12_000 });
gaps.send('finish', 50_000);
assert.equal(gaps.state.incomplete, true);
assert.equal(gaps.state.calculated.activeMs, 900);
assert.equal(gaps.state.segments.length, 1);

const commands = session();
const second = session();
commands.apply(second.command('start'), 0, 'STALE_SESSION');
commands.send('pause', 0, undefined, 'INVALID_TRANSITION');
commands.send('start', 10);
commands.send('start', 15, undefined, false);
commands.send('resume', 16, undefined, false);
commands.send('setSpeed', 18, { speedKmh: 10 }, false);
commands.send('setSpeed', 18, { speedKmh: 0 }, 'INVALID_SPEED');
commands.send('correct', 18, { activeMs: 1, distanceM: 2 }, 'INVALID_TRANSITION');
assert.equal(commands.state.lastNowMs, 10);
const competingPause = commands.command('pause');
commands.send('setSpeed', 11, { speedKmh: 20 });
commands.apply(competingPause, 12, 'STALE_REVISION');
commands.send('pause', 10, undefined, 'CLOCK_REGRESSION');
assert.equal(project(commands.state, 10).error, 'CLOCK_REGRESSION');
for (const invalid of [-1, 0.1, NaN, Infinity, '11', Number.MAX_SAFE_INTEGER + 1]) {
  commands.send('pause', invalid, undefined, 'INVALID_TIME');
}
const malformed = commands.command('setSpeed', { speedKmh: 2 });
let getterCalls = 0;
Object.defineProperty(malformed, 'speedKmh', { get() { getterCalls++; return 2; } });
commands.apply(malformed, 12, 'INVALID_COMMAND');
assert.equal(getterCalls, 0);
commands.send('pause', 12, { extra: true }, 'INVALID_COMMAND');
commands.send('pause', 12);
commands.send('pause', 13, undefined, false);
commands.send('setSpeed', 13, { speedKmh: 15 }, 'INVALID_TRANSITION');
const finish = commands.command('finish');
commands.apply(finish, 13);
commands.apply(finish, 14, 'STALE_REVISION');
commands.send('finish', 14, undefined, false);
commands.send('resume', 14, undefined, 'SESSION_FINISHED');
assert.equal(project({ ...commands.state }, 14).error, 'INVALID_STATE');

for (const speed of [0, -1, NaN, Infinity, '10', null, 2.002566472656482e-305, Number.MAX_VALUE]) {
  assert.deepEqual(create(speed), { state: null, error: 'INVALID_SPEED' });
}
const zero = session();
zero.send('start', 0);
zero.send('finish', 0);
assert.deepEqual(zero.state.calculated, { activeMs: 0, distanceM: 0, averageSpeedKmh: null, paceSecPerKm: null });
assert.deepEqual(zero.state.segments, []);
const slow = session(3600 / Number.MAX_SAFE_INTEGER);
slow.send('start', 0);
slow.send('finish', 1);
near(slow.state.calculated.paceSecPerKm, Number.MAX_SAFE_INTEGER);
const fast = session(3600);
fast.send('start', 0);
fast.send('finish', Number.MAX_SAFE_INTEGER);
near(fast.state.calculated.distanceM, Number.MAX_SAFE_INTEGER);

// F uses the same samples as W2 and its speed changes do not touch W2 clocks.
const w2 = Hybrid.timerEngine;
let timer = w2.create();
const combined = session();
function lifecycle(type, time) {
  const command = type === 'finish' ? { type: 'finishBlock', blockId: 'endurance' } : { type, blockId: 'endurance' };
  const result = w2.transition(timer, { ...command, expectedEngineRevision: timer.revision }, time);
  assert.equal(result.error, null);
  timer = result.state;
  combined.send(type, time);
}
lifecycle('start', 0);
combined.send('setSpeed', 500, { speedKmh: 12 });
lifecycle('pause', 1000);
lifecycle('resume', 2000);
lifecycle('finish', 3000);
const timed = w2.project(timer, 3000).view;
assert.equal(combined.state.calculated.activeMs, timed.blocks.endurance.elapsedMs);
assert.equal(timed.elapsedMs, 3000);
combined.send('correct', 4000, { activeMs: 9_000, distanceM: null });
assert.equal(combined.state.calculated.activeMs, 2000);
assert.equal(w2.project(timer, 4000).view.blocks.endurance.elapsedMs, 2000);

console.log('Running engine OK');
