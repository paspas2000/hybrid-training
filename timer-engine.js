'use strict';
(() => {
  // Runtime only: no DOM, scheduling, persistence or recovery across app launches.
  // The caller supplies nonnegative integer milliseconds from one monotonic clock
  // domain (round at the clock boundary). Wall-clock dates are adapter metadata.
  // Engine revisions govern this state only; they do not replace IndexedDB OCC.
  const blockIds = Object.freeze(['skill', 'lower', 'upper', 'capacity', 'anaerobic', 'endurance']);
  // Only immutable states issued by this engine instance are accepted.
  const issued = new WeakSet();
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const fields = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === names.length
    && names.every(name => Object.hasOwn(value, name)
      && Object.hasOwn(Object.getOwnPropertyDescriptor(value, name), 'value'));
  const freeze = state => {
    for (const id of blockIds) Object.freeze(state.blocks[id]);
    Object.freeze(state.blocks);
    issued.add(state);
    return Object.freeze(state);
  };

  function create() {
    return freeze({ revision: 0, status: 'idle', elapsedMs: 0, anchorMs: null,
      lastNowMs: null, activeBlock: null,
      blocks: Object.fromEntries(blockIds.map(id => [id, { status: 'idle', elapsedMs: 0, anchorMs: null }])) });
  }

  function elapsed(clock, nowMs) {
    const value = clock.elapsedMs + (clock.anchorMs === null ? 0 : nowMs - clock.anchorMs);
    return integer(value) ? value : null;
  }

  function timeError(state, nowMs) {
    if (!integer(nowMs)) return 'INVALID_TIME';
    // Pure reads/no-ops do not advance a hidden clock frontier. The adapter must
    // supply monotonic samples; regression against the last transition is rejected.
    if (state.lastNowMs !== null && nowMs < state.lastNowMs) return 'CLOCK_REGRESSION';
    if (elapsed(state, nowMs) === null || blockIds.some(id => elapsed(state.blocks[id], nowMs) === null)) return 'TIME_OVERFLOW';
    return null;
  }

  // Result: { view, error }. Reading never starts a clock or changes state.
  function project(state, nowMs) {
    const error = !issued.has(state) ? 'INVALID_STATE' : timeError(state, nowMs);
    if (error) return { view: null, error };
    const blocks = Object.fromEntries(blockIds.map(id => [id,
      Object.freeze({ status: state.blocks[id].status, elapsedMs: elapsed(state.blocks[id], nowMs) })]));
    return { view: Object.freeze({ revision: state.revision, status: state.status,
      elapsedMs: elapsed(state, nowMs), activeBlock: state.activeBlock, blocks: Object.freeze(blocks) }), error: null };
  }

  // Commands: { type, blockId, expectedEngineRevision }, or finishWorkout without
  // blockId. start: idle; resume: paused/finished. Both are no-ops when already
  // running. pause: running/paused; finishBlock: running/paused/finished.
  // An active A-D may yield to any target; E/F must first be paused/finished.
  // finishWorkout seals all started blocks, including paused ones, permanently.
  // Errors and no-ops return the exact input state and never increase revision.
  function transition(state, command, nowMs) {
    const result = (error = null) => ({ state, changed: false, error });
    if (!issued.has(state)) return result('INVALID_STATE');
    if (!fields(command, command && Object.getOwnPropertyDescriptor(command, 'type')?.value === 'finishWorkout'
      ? ['type', 'expectedEngineRevision'] : ['type', 'blockId', 'expectedEngineRevision'])
      || !['start', 'resume', 'pause', 'finishBlock', 'finishWorkout'].includes(command.type)
      || !integer(command.expectedEngineRevision)
      || command.type !== 'finishWorkout' && !blockIds.includes(command.blockId)) return result('INVALID_COMMAND');
    if (command.expectedEngineRevision !== state.revision) return result('STALE_REVISION');
    const error = timeError(state, nowMs);
    if (error) return result(error);
    if (state.status === 'finished') return result(command.type === 'finishWorkout' ? null : 'WORKOUT_FINISHED');
    const { type, blockId } = command;
    const block = state.blocks[blockId];
    if (type === 'finishWorkout') {
      if (state.status === 'idle') return result('INVALID_TRANSITION');
    } else if (type === 'start' || type === 'resume') {
      if (block.status === 'running') return result();
      if (type === 'start' ? block.status !== 'idle' : !['paused', 'finished'].includes(block.status)) return result('INVALID_TRANSITION');
      if (['anaerobic', 'endurance'].includes(state.activeBlock)) return result('EXPLICIT_STOP_REQUIRED');
    } else {
      if (block.status === 'idle' || type === 'pause' && block.status === 'finished') return result('INVALID_TRANSITION');
      if (type === 'pause' && block.status === 'paused' || type === 'finishBlock' && block.status === 'finished') return result();
    }
    if (state.revision === Number.MAX_SAFE_INTEGER) return result('REVISION_OVERFLOW');
    const next = { ...state, revision: state.revision + 1, lastNowMs: nowMs,
      blocks: Object.fromEntries(blockIds.map(id => [id, { ...state.blocks[id] }])) };
    const close = (id, status) => {
      const target = next.blocks[id];
      target.elapsedMs = elapsed(target, nowMs);
      target.anchorMs = null;
      target.status = status;
      if (next.activeBlock === id) next.activeBlock = null;
    };
    if (type === 'start' || type === 'resume') {
      if (next.activeBlock !== null) close(next.activeBlock, 'paused');
      if (next.status === 'idle') { next.status = 'running'; next.anchorMs = nowMs; }
      next.blocks[blockId].status = 'running';
      next.blocks[blockId].anchorMs = nowMs;
      next.activeBlock = blockId;
    } else if (type === 'finishWorkout') {
      for (const id of blockIds) if (next.blocks[id].status !== 'idle') close(id, 'finished');
      next.elapsedMs = elapsed(next, nowMs);
      next.anchorMs = null;
      next.status = 'finished';
    } else close(blockId, type === 'pause' ? 'paused' : 'finished');
    return { state: freeze(next), changed: true, error: null };
  }

  globalThis.Hybrid ??= {};
  Hybrid.timerEngine = Object.freeze({ create, transition, project, blockIds });
})();
