'use strict';
(() => {
  const engine = Hybrid.timerEngine;
  const maxClockSkewMs = 5000;
  const maxRecoveryMs = 86400000;
  const controlled = workout => workout?.lifecycle?.timerVersion === 1;
  const stamp = ms => new Date(ms).toISOString();
  const fail = message => { throw new Error(message); };

  function lifecycle(sessionId, state, elapsedMs, metadata = {}) {
    return { timerVersion: 1, sessionId, state, elapsedMs, ...metadata };
  }

  function recoveredDraft(workout, newId) {
    if (controlled(workout)) {
      if (workout.lifecycle.state !== 'running') return workout;
      const { startedAt, ...saved } = workout.lifecycle;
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

  function project(runtime, sample) {
    if (!runtime) return null;
    const { view, error } = engine.project(runtime.engineState, sample.mono);
    const monoDelta = sample.mono - runtime.reference.mono;
    const wallDelta = sample.wall - runtime.reference.wall;
    if (error || monoDelta < 0 || wallDelta < 0 || Math.abs(monoDelta - wallDelta) > maxClockSkewMs) return null;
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

  function transition(workout, runtime, type, blockId, sample, newId) {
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

  function checkpoint(workout, runtime, sample) {
    const view = project(runtime, sample);
    if (!view) return { workout: recoveredDraft(workout), runtime: null };
    return { workout: snapshot(workout, runtime, view, sample), runtime };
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
    return {
      ...workout, sectionTiming: clocks,
      lifecycle: lifecycle(saved.sessionId, 'paused', saved.elapsedMs + elapsedMs, {
        checkpointAt: stamp(sample.wall),
        ...(saved.elapsedIncomplete ? { elapsedIncomplete: true } : {})
      })
    };
  }

  function setBlock(workout, runtime, block, seconds, sample, newId) {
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
    return { workout: snapshot(next, nextRuntime, view, sample), runtime: nextRuntime };
  }

  function blockTotal(workout, runtime, view, block) {
    const clock = view?.blocks[block];
    if (clock && clock.status !== 'idle' && !runtime.clearedBlocks.has(block)) return ((runtime.offsets[block] ?? 0) + clock.elapsedMs) / 1000;
    return workout.sectionTiming?.[block]?.elapsedSec ?? null;
  }

  Hybrid.timerSession = { controlled, recoveredDraft, transition, project, checkpoint, resolve, setBlock, blockTotal };
})();
