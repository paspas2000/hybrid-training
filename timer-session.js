'use strict';
(() => {
  const engine = Hybrid.timerEngine;
  const intervals = Hybrid.intervalEngine;
  const intervalBlock = 'anaerobic';
  const runningBlock = 'endurance';
  const maxClockSkewMs = 5000;
  const maxRecoveryMs = 86400000;
  const controlled = workout => workout?.lifecycle?.timerVersion === 1;
  const stamp = ms => new Date(ms).toISOString();
  const fail = message => { throw new Error(message); };
  const unfinishedRun = workout => {
    const last = workout?.intervalVersion === 1 ? workout.intervalRuns.at(-1) : undefined;
    return last?.status !== 'finished' ? last : undefined;
  };
  const saveRun = (workout, run) => {
    const runs = workout.intervalVersion === 1 ? workout.intervalRuns : [];
    return { ...workout, intervalVersion: 1,
      intervalRuns: [...(runs.at(-1)?.id === run.id ? runs.slice(0, -1) : runs), run] };
  };
  const lastRunning = workout => workout?.runningVersion === 1 ? workout.runningRuns.at(-1) : undefined;
  const unfinishedRunning = workout => {
    const run = lastRunning(workout);
    return run?.status !== 'finished' ? run : undefined;
  };
  const saveRunning = (workout, run) => {
    const runs = workout.runningVersion === 1 ? workout.runningRuns : [];
    return { ...workout, runningVersion: 1,
      runningRuns: [...(runs.at(-1)?.id === run.id ? runs.slice(0, -1) : runs), run] };
  };

  function lifecycle(sessionId, state, elapsedMs, metadata = {}) {
    return { timerVersion: 1, sessionId, state, elapsedMs, ...metadata };
  }

  function recoveredDraft(workout, newId) {
    if (controlled(workout)) {
      if (workout.lifecycle.state !== 'running') return workout;
      const { startedAt, ...saved } = workout.lifecycle;
      const run = unfinishedRun(workout);
      if (run?.status === 'running') workout = saveRun(workout, { ...run, status: 'recoveryRequired' });
      const running = unfinishedRunning(workout);
      if (running?.status === 'running') {
        const { openElapsedMs, ...confirmed } = running;
        const segments = openElapsedMs
          ? [...running.segments, { speedKmh: running.speedKmh, durationMs: openElapsedMs }]
          : running.segments;
        workout = saveRunning(workout, { ...confirmed, segments, status: 'recoveryRequired', incomplete: true });
      }
      return { ...workout, lifecycle: { ...saved, state: 'recoveryRequired' } };
    }
    const block = Hybrid.timing.active(workout);
    if (!block) return workout;
    const clocks = { ...workout.sectionTiming };
    const { startedAt, ...saved } = clocks[block];
    clocks[block] = saved;
    return {
      ...workout, schemaVersion: 3, sectionTiming: clocks,
      lifecycle: lifecycle(newId(), 'recoveryRequired', 0, {
        activeBlock: block, checkpointAt: startedAt, elapsedIncomplete: true
      })
    };
  }

  // Safari can stop its monotonic clock while a live page is suspended.
  function suspensionGap(from, to) {
    const wall = to.wall - from.wall, mono = to.mono - from.mono;
    if (wall < 0 || mono < 0 || wall > maxRecoveryMs) return 0;
    return Math.max(0, wall - mono);
  }

  function project(runtime, sample) {
    if (!runtime) return null;
    const { view, error } = engine.project(runtime.engineState, sample.mono);
    const monoDelta = sample.mono - runtime.reference.mono;
    const wallDelta = sample.wall - runtime.reference.wall;
    const intervalSample = runtime.interval?.sample;
    const runningSample = runtime.running?.sample;
    if (error || monoDelta < 0 || wallDelta < 0 || Math.abs(monoDelta - wallDelta) > maxClockSkewMs ||
        intervalSample && (sample.mono < intervalSample.mono || sample.wall < intervalSample.wall) ||
        runningSample && (sample.mono < runningSample.mono || sample.wall < runningSample.wall)) return null;
    return view;
  }

  function snapshot(workout, runtime, view, sample, previousBlock = null) {
    const clocks = { ...workout.sectionTiming };
    const at = stamp(sample.wall);
    for (const id of engine.blockIds) {
      const elapsedMs = view.blocks[id].elapsedMs;
      if (view.blocks[id].status === 'idle' || runtime.clearedBlocks.has(id)) continue;
      clocks[id] = { ...clocks[id], elapsedSec: ((runtime.offsets[id] ?? 0) + elapsedMs) / 1000 };
      if (id === view.activeBlock) {
        clocks[id].firstStartedAt ??= at;
      } else if (id === previousBlock) {
        clocks[id].stoppedAt = at;
      }
    }
    const running = view.status === 'running';
    return {
      ...workout, schemaVersion: 3, sectionTiming: clocks,
      lifecycle: lifecycle(runtime.id, running ? 'running' : 'finished', runtime.elapsedMs + view.elapsedMs, {
        ...(runtime.elapsedIncomplete ? { elapsedIncomplete: true } : {}),
        ...(view.activeBlock ? { activeBlock: view.activeBlock } : {}),
        ...(running ? { startedAt: runtime.startedAt, checkpointAt: at } : {})
      })
    };
  }

  function transitionClock(workout, runtime, type, blockId, sample, newId) {
    const saved = workout.lifecycle;
    if (saved?.state === 'recoveryRequired') fail('Сначала подтверди время прерванной тренировки.');
    const current = runtime || {
      id: saved?.sessionId ?? newId(), engineState: engine.create(), elapsedMs: saved?.elapsedMs ?? 0,
      offsets: Object.fromEntries(
        Object.entries(workout.sectionTiming || {}).map(([id, clock]) => [id, Math.round(clock.elapsedSec * 1000)])),
      elapsedIncomplete: saved?.elapsedIncomplete ?? Boolean(Object.keys(workout.sectionTiming || {}).length && !saved),
      reference: sample, startedAt: stamp(sample.wall), clearedBlocks: new Set()
    };
    const old = project(current, sample);
    if (!old) fail('Время таймера требует подтверждения.');
    if (type === 'toggle') {
      type = old.activeBlock === blockId ? 'pause' : old.blocks[blockId].status === 'idle' ? 'start' : 'resume';
    }
    if (type === 'finishWorkout' && !runtime) {
      return { workout: controlled(workout) ? {
        ...workout, lifecycle: lifecycle(saved.sessionId, 'finished', saved.elapsedMs,
          saved.elapsedIncomplete ? { elapsedIncomplete: true } : {})
      } : workout, runtime: null };
    }
    const command = { type, expectedEngineRevision: old.revision };
    if (type !== 'finishWorkout') command.blockId = blockId;
    const result = engine.transition(current.engineState, command, sample.mono);
    if (result.error === 'EXPLICIT_STOP_REQUIRED') fail('Сначала поставь текущий блок на паузу.');
    if (result.error) fail('Не удалось изменить состояние таймера: ' + result.error);
    const clearedBlocks = new Set(current.clearedBlocks);
    if (type === 'start' || type === 'resume') clearedBlocks.delete(blockId);
    const next = { ...current, engineState: result.state, clearedBlocks };
    const view = engine.project(next.engineState, sample.mono).view;
    return {
      workout: snapshot(workout, next, view, sample, old.activeBlock),
      runtime: type === 'finishWorkout' ? null : next
    };
  }

  function checkpointClock(workout, runtime, sample) {
    const view = project(runtime, sample);
    if (!view) return { workout: recoveredDraft(workout), runtime: null };
    return { workout: snapshot(workout, runtime, view, sample), runtime };
  }

  function intervalView(runtime, sample) {
    return runtime?.interval && project(runtime, sample)
      ? intervals.project(runtime.interval.state, sample.mono).view : null;
  }

  function releaseInterval(workout, runtime, sample) {
    if (!runtime?.interval || unfinishedRun(workout)?.status !== 'running') return { workout, runtime };
    const state = project(runtime, sample) && intervals.reanchor(runtime.interval.state, sample.mono);
    if (!state) return { workout: recoveredDraft(workout), runtime: null };
    return { workout, runtime: { ...runtime, interval: { ...runtime.interval, state, sample } } };
  }

  function carryIntervalEvents(change, intervalEvents) {
    if (intervalEvents) change.intervalEvents = intervalEvents;
    return change;
  }

  // Only the journal needs treadmill settings. The clock accepts its original schema.
  function intervalPlan(config) {
    if (!Array.isArray(config?.exercises)) return config;
    return {...config, exercises:config.exercises.map(item => {
      if (item?.exerciseId !== 'interval-run' || !Object.hasOwn(item,'speeds')) return item;
      const {speeds, ...timing} = item;
      if (!(speeds?.workSpeedKmh > 0) || !Number.isFinite(speeds.workSpeedKmh) ||
          !(speeds.restSpeedKmh >= 0) || !Number.isFinite(speeds.restSpeedKmh)) fail('Проверь скорости бега.');
      return timing;
    })};
  }

  function intervalCommand(workout, runtime, type, sample, newId, config, save = true, observation = true) {
    const run = unfinishedRun(workout);
    if (unfinishedRunning(workout)?.status === 'running') fail('Сначала поставь бег на паузу.');
    if (workout.lifecycle?.state === 'recoveryRequired' || runtime && !project(runtime, sample)) {
      fail('Сначала подтверди время прерванной тренировки.');
    }
    if (type === 'start' ? run : !run) fail('Команда не соответствует состоянию интервальной серии.');
    let active = runtime?.interval;
    if (type === 'start') {
      const { state, error } = intervals.create(intervalPlan(config));
      if (error) fail('Некорректный план интервалов.');
      if (workout.intervalVersion === 1 && workout.intervalRuns.length >= 1000) fail('Достигнут предел числа серий.');
      const id = newId();
      if (workout.intervalRuns?.some(item => item.id === id)) fail('Повторяющийся ID серии.');
      active = { id, state };
    } else if (!active && run.status === 'paused') {
      const plan = run.phases.map(({speeds, ...phase}) => ({ ...phase, id: Number(phase.id) }));
      const facts = run.results.map(result => ({
        phaseId: Number(result.phaseId), status: result.status, elapsedMs: result.durationMs
      }));
      const { state, error } = intervals.restorePaused(plan, facts, run.openElapsedMs, sample.mono);
      if (error) fail('Некорректная контрольная точка интервалов.');
      active = { id: run.id, state };
    }
    if (!active || run && active.id !== run.id) fail('Интервальная серия требует восстановления.');
    const { view } = intervals.project(active.state, sample.mono);
    if (!view) fail('Время таймера требует подтверждения.');
    const phaseCommand = type === 'tick' || type === 'skip';
    const result = intervals.transition(active.state, {
      type, sessionToken: view.sessionToken, expectedRevision: phaseCommand ? view.phaseRevision : view.globalRevision,
      ...(phaseCommand ? { phaseId: view.phase.id } : {})
    }, sample.mono, observation);
    if (result.error) fail('Не удалось изменить состояние интервалов: ' + result.error);
    if (!result.changed && (type !== 'tick' || !save)) return { workout, runtime };

    const next = intervals.project(result.state, sample.mono).view;
    const nextInterval = { id: active.id, state: result.state, sample };
    if (type === 'tick' && !save && !result.events.length && next.facts === view.facts) {
      return { workout, runtime: { ...runtime, interval: nextInterval } };
    }
    const clock = project(runtime, sample);
    let change = { workout, runtime };
    if ((type === 'start' || type === 'resume') && next.status === 'running' && clock?.activeBlock !== intervalBlock) {
      change = transitionClock(workout, runtime, 'toggle', intervalBlock, sample, newId);
    } else if (view.status === 'running' && next.status !== 'running') {
      change = transitionClock(workout, runtime, next.status === 'finished' ? 'finishBlock' : 'pause', intervalBlock, sample, newId);
    } else if (runtime) {
      change = checkpointClock(workout, runtime, sample);
    }
    if (change.runtime) change.runtime = { ...change.runtime, interval: next.status === 'finished' ? null : nextInterval };
    const phases = run?.phases ?? next.plan.map(phase => {
      const speeds = phase.kind === 'work' && config.exercises[phase.exerciseIndex].speeds;
      return { ...phase, id:String(phase.id), ...(speeds ? {speeds:{...speeds}} : {}) };
    });
    const results = next.facts.map(fact => ({
      phaseId: String(fact.phaseId), status: fact.status, durationMs: fact.elapsedMs
    }));
    change.workout = saveRun(change.workout, {
      id: active.id, status: next.status, phases, results,
      ...(next.phase ? {
        phaseId: String(next.phase.id), checkpointAt: stamp(sample.wall),
        ...(next.phaseStarted ? { openElapsedMs: next.confirmedElapsedMs } : {})
      } : {})
    });
    if (result.events.length) change.intervalEvents = { runId: active.id, events: result.events };
    return change;
  }

  const runningNow = (active, sample) => active.anchorMs + (sample.mono - active.anchorMono);

  function runningView(workout, runtime, sample) {
    const run = lastRunning(workout);
    if (!run) return null;
    const running = Hybrid.runningEngine;
    const active = runtime?.running;
    const savedSegments = run.openElapsedMs
      ? [...run.segments, { speedKmh: run.speedKmh, durationMs: run.openElapsedMs }]
      : run.segments;
    const state = active?.state ?? running.restore(savedSegments, run.speedKmh, !!run.incomplete,
      run.status === 'finished' ? 'finished' : 'paused').state;
    const view = active
      ? project(runtime, sample) && running.project(state, runningNow(active, sample)).view
      : running.project(state, state?.lastNowMs).view;
    return view ? { status: run.status, speedKmh: view.speedKmh, calculated: view.calculated,
      incomplete: view.incomplete, corrections: run.corrections ?? null } : null;
  }

  function releaseRunning(workout, runtime, from, sample) {
    const active = runtime?.running;
    if (!active) return { workout, runtime };
    if (!project(runtime, from) || !project(runtime, sample) || sample.mono < from.mono || sample.wall < from.wall) {
      return { workout: recoveredDraft(workout), runtime: null };
    }
    return { workout, runtime: { ...runtime, running: { ...active, sample,
      anchorMs: runningNow(active, from), anchorMono: sample.mono } } };
  }

  function runningCommand(workout, runtime, type, sample, newId, config) {
    if (workout.lifecycle?.state === 'recoveryRequired' || runtime && !project(runtime, sample)) {
      fail('Сначала подтверди время прерванной тренировки.');
    }
    if (unfinishedRun(workout)?.status === 'running') fail('Сначала поставь интервалы на паузу.');
    const engine = Hybrid.runningEngine;
    const run = unfinishedRunning(workout);
    if (type === 'correct') {
      const target = config?.runId === undefined ? lastRunning(workout) :
        workout.runningVersion === 1 && workout.runningRuns.find(item => item.id === config.runId);
      if (target?.status !== 'finished') fail('Коррекция доступна после завершения пробежки.');
      const state = engine.restore(target.segments, target.speedKmh, !!target.incomplete, 'finished').state;
      const { activeMs, distanceM } = config ?? {};
      const result = engine.transition(state, { type, sessionToken: state.sessionToken,
        expectedRevision: state.revision, activeMs, distanceM }, state.lastNowMs);
      if (result.error) fail('Некорректная коррекция бега.');
      const corrections = result.state.corrections;
      if ((target.corrections?.activeMs ?? null) === activeMs &&
          (target.corrections?.distanceM ?? null) === distanceM) return { workout, runtime };
      const { corrections: previous, ...saved } = target;
      const updated = { ...saved, ...(corrections ? { corrections } : {}) };
      const change = runtime?.running ? checkpointRunning(workout, runtime, sample) : { workout, runtime };
      return { ...change, workout: { ...change.workout,
        runningRuns: change.workout.runningRuns.map(item => item.id === target.id ? updated : item) } };
    }
    if (type === 'start' ? run || workout.runningRuns && workout.runningVersion !== 1 : !run) {
      fail('Команда не соответствует состоянию пробежки.');
    }
    let active = runtime?.running;
    if (type === 'start') {
      if (workout.runningRuns?.length >= 1000) fail('Достигнут предел числа пробежек.');
      const id = newId();
      if (workout.runningRuns?.some(item => item.id === id)) fail('Повторяющийся ID пробежки.');
      const { state, error } = engine.create(config?.speedKmh);
      if (error) fail('Некорректная скорость бега.');
      active = { id, state, sample, anchorMs: 0, anchorMono: sample.mono };
    } else if (!active && run.status === 'paused') {
      const { state, error } = engine.restore(run.segments, run.speedKmh, !!run.incomplete, 'paused');
      if (error) fail('Некорректная контрольная точка бега.');
      active = { id: run.id, state, sample, anchorMs: state.lastNowMs, anchorMono: sample.mono };
    }
    if (!active || run && active.id !== run.id) fail('Пробежка требует восстановления.');
    const { state } = active;
    const result = engine.transition(state, { type, sessionToken: state.sessionToken,
      expectedRevision: state.revision, ...(type === 'setSpeed' ? { speedKmh: config?.speedKmh } : {}) },
    runningNow(active, sample));
    if (result.error) fail('Не удалось изменить состояние бега: ' + result.error);
    if (!result.changed) return { workout, runtime };
    const next = result.state;
    if (next.status === 'running' && next.segments.length >= 10000) fail('Заверши пробежку: достигнут предел сегментов.');
    const start = next.status === 'running' && state.status !== 'running';
    const stop = state.status === 'running' && next.status !== 'running';
    let change = { workout, runtime };
    if (start || stop) {
      const clock = project(runtime, sample);
      const command = start ? clock?.blocks[runningBlock].status && clock.blocks[runningBlock].status !== 'idle'
        ? 'resume' : 'start' : next.status === 'finished' ? 'finishBlock' : 'pause';
      change = start && clock?.activeBlock === runningBlock ? checkpointClock(workout, runtime, sample)
        : transitionClock(workout, runtime, command, runningBlock, sample, newId);
    } else if (runtime) change = checkpointClock(workout, runtime, sample);
    if (change.runtime) change.runtime = { ...change.runtime,
      running: next.status === 'running' ? { ...active, state: next, sample } : null };
    change.workout = saveRunning(change.workout, {
      id: active.id, status: next.status, speedKmh: next.speedKmh,
      segments: [
        ...(run?.segments ?? []),
        ...next.segments.slice(run?.segments.length ?? 0).map(({ speedKmh, durationMs }) => ({ speedKmh, durationMs }))
      ],
      ...(next.status === 'running' ? { openElapsedMs: 0, checkpointAt: stamp(sample.wall) } : {}),
      ...(next.incomplete ? { incomplete: true } : {})
    });
    return change;
  }

  function checkpointRunning(workout, runtime, sample) {
    const run = unfinishedRunning(workout);
    const active = runtime.running;
    const view = Hybrid.runningEngine.project(active.state, runningNow(active, sample)).view;
    if (!view) fail('Некорректное время бега.');
    const change = checkpointClock(workout, runtime, sample);
    change.runtime = { ...runtime, running: { ...active, sample } };
    change.workout = saveRunning(change.workout, { ...run, openElapsedMs: view.activeSegment.durationMs, checkpointAt: stamp(sample.wall) });
    return change;
  }

  function transition(workout, runtime, type, blockId, sample, newId) {
    const running = unfinishedRunning(workout);
    const intervals = unfinishedRun(workout);
    if (type === 'finishWorkout' && running) {
      let intervalEvents;
      if (intervals?.status === 'running') {
        ({ workout, runtime, intervalEvents } = intervalCommand(workout, runtime, 'finish', sample, newId));
      }
      const change = runningCommand(workout, runtime, 'finish', sample, newId);
      const completed = transitionWithIntervals(change.workout, change.runtime, type, blockId, sample, newId);
      return carryIntervalEvents(completed, intervalEvents);
    }
    if (running && blockId === runningBlock) {
      const command = type === 'finishBlock' ? 'finish' : type === 'pause' ||
        type === 'toggle' && running.status === 'running' ? 'pause' : 'resume';
      return runningCommand(workout, runtime, command, sample, newId);
    }
    if (running?.status === 'running') {
      if (['toggle', 'start', 'resume'].includes(type)) fail('Сначала поставь бег на паузу.');
      ({ workout, runtime } = checkpointRunning(workout, runtime, sample));
      return transitionClock(workout, runtime, type, blockId, sample, newId);
    }
    return transitionWithIntervals(workout, runtime, type, blockId, sample, newId);
  }

  function transitionWithIntervals(workout, runtime, type, blockId, sample, newId) {
    const run = unfinishedRun(workout);
    if (!run) return transitionClock(workout, runtime, type, blockId, sample, newId);
    if (type === 'finishWorkout') {
      const change = intervalCommand(workout, runtime, 'finish', sample, newId);
      return carryIntervalEvents(transitionClock(change.workout, change.runtime, type, blockId, sample, newId),
        change.intervalEvents);
    }
    if (blockId === intervalBlock) {
      const command = type === 'finishBlock' ? 'finish' : type === 'pause' ||
        type === 'toggle' && run.status === 'running' ? 'pause' : 'resume';
      return intervalCommand(workout, runtime, command, sample, newId);
    }
    if (run.status === 'running' && ['toggle', 'start', 'resume'].includes(type)) {
      fail('Сначала поставь интервалы на паузу.');
    }
    const change = run.status === 'running' ? checkpoint(workout, runtime, sample) : { workout, runtime };
    return carryIntervalEvents(transitionClock(change.workout, change.runtime, type, blockId, sample, newId),
      change.intervalEvents);
  }

  function checkpoint(workout, runtime, sample, save = true, observation = true) {
    const run = unfinishedRun(workout);
    if (!project(runtime, sample)) {
      const prior = runtime?.interval?.sample;
      if (run?.status === 'running' && prior && project(runtime, prior)) {
        workout = intervalCommand(workout, runtime, 'tick', prior).workout;
      }
      return { workout: recoveredDraft(workout), runtime: null };
    }
    if (run?.status === 'running') return intervalCommand(workout, runtime, 'tick', sample, undefined, undefined, save, observation);
    if (runtime.running) return save ? checkpointRunning(workout, runtime, sample) :
      { workout, runtime: { ...runtime, running: { ...runtime.running, sample } } };
    return save ? checkpointClock(workout, runtime, sample) : { workout, runtime };
  }

  function resolve(workout, elapsedMs, sample) {
    const saved = workout.lifecycle;
    if (saved?.state !== 'recoveryRequired' || !Number.isSafeInteger(elapsedMs) ||
        elapsedMs < 0 || elapsedMs > maxRecoveryMs) fail('Некорректная длительность прерывания.');
    const clocks = { ...workout.sectionTiming };
    if (saved.activeBlock && elapsedMs) {
      const block = saved.activeBlock;
      clocks[block] = { ...clocks[block], elapsedSec: (Math.round((clocks[block]?.elapsedSec ?? 0) * 1000) + elapsedMs) / 1000 };
    }
    const run = unfinishedRun(workout);
    if (run?.status === 'recoveryRequired') {
      workout = saveRun(workout, { ...run, status: 'paused', checkpointAt: stamp(sample.wall) });
    }
    const running = unfinishedRunning(workout);
    if (running?.status === 'recoveryRequired') {
      const { checkpointAt, ...savedRun } = running;
      workout = saveRunning(workout, { ...savedRun, status: 'paused' });
    }
    return {
      ...workout, sectionTiming: clocks,
      lifecycle: lifecycle(saved.sessionId, 'paused', saved.elapsedMs + elapsedMs, {
        checkpointAt: stamp(sample.wall),
        ...(saved.elapsedIncomplete ? { elapsedIncomplete: true } : {})
      })
    };
  }

  function setBlock(workout, runtime, block, seconds, sample, newId) {
    const run = unfinishedRun(workout);
    if (run && block === intervalBlock) fail('Заверши интервальную серию перед изменением времени блока.');
    if (workout.runningVersion === 1 && block === runningBlock) fail('Откорректируй время в результатах пробежки.');
    let intervalEvents;
    if (run?.status === 'running') ({ workout, runtime, intervalEvents } = checkpoint(workout, runtime, sample));
    if (runtime?.running) ({ workout, runtime } = checkpoint(workout, runtime, sample));
    let view = runtime && project(runtime, sample);
    if (runtime && !view) fail('Время таймера требует подтверждения.');
    if (seconds === null && view?.activeBlock === block) {
      ({ workout, runtime } = transition(workout, runtime, 'pause', block, sample));
      view = project(runtime, sample);
    }
    const sectionTiming = { ...workout.sectionTiming };
    if (seconds === null) delete sectionTiming[block];
    else sectionTiming[block] = { ...sectionTiming[block], elapsedSec: seconds };
    const next = { ...workout, sectionTiming };
    if (!runtime) {
      if (!controlled(workout) && seconds !== null && ['anaerobic', 'endurance'].includes(block)) {
        next.schemaVersion = 3;
        next.lifecycle = lifecycle(newId(), 'paused', 0, { checkpointAt: stamp(sample.wall), elapsedIncomplete: true });
      }
      return { workout: next, runtime };
    }
    const clearedBlocks = new Set(runtime.clearedBlocks);
    if (seconds === null) clearedBlocks.add(block);
    else clearedBlocks.delete(block);
    const elapsed = view.blocks[block]?.elapsedMs ?? 0;
    const nextRuntime = {
      ...runtime, clearedBlocks,
      offsets: { ...runtime.offsets, [block]: Math.round((seconds ?? 0) * 1000) - elapsed }
    };
    return carryIntervalEvents({ workout: snapshot(next, nextRuntime, view, sample), runtime: nextRuntime },
      intervalEvents);
  }

  function blockTotal(workout, runtime, view, block) {
    const clock = view?.blocks[block];
    if (clock && clock.status !== 'idle' && !runtime.clearedBlocks.has(block)) return ((runtime.offsets[block] ?? 0) + clock.elapsedMs) / 1000;
    return workout.sectionTiming?.[block]?.elapsedSec ?? null;
  }

  Hybrid.timerSession = { controlled, recoveredDraft, transition, project, checkpoint, resolve, setBlock, blockTotal,
    intervalCommand, intervalView, releaseInterval, suspensionGap, runningCommand, runningView, releaseRunning };
})();
