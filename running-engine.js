'use strict';
(() => {
  const issued = new WeakSet();
  const empty = Object.freeze([]);
  const emptyMetrics = Object.freeze({ activeMs: 0, distanceM: 0, averageSpeedKmh: null, paceSecPerKm: null });
  const commandFields = new Map([
    ['start', []], ['pause', []], ['resume', []], ['finish', []],
    ['setSpeed', ['speedKmh']], ['gap', ['confirmedThroughMs']],
    ['correct', ['activeMs', 'distanceM']]
  ]);
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  // Keep seconds per kilometer and meters per safe-integer millisecond span
  // in the safe numeric magnitude. Neither bound limits treadmill speeds.
  const maxSpeedKmh = 3600;
  const minSpeedKmh = 3600 / Number.MAX_SAFE_INTEGER;
  const speedValid = value => Number.isFinite(value) && value >= minSpeedKmh && value <= maxSpeedKmh;

  function issue(state) {
    issued.add(state);
    return Object.freeze(state);
  }

  // Runtime only. Times are integer milliseconds from one monotonic clock.
  function create(speedKmh) {
    if (!speedValid(speedKmh)) return { state: null, error: 'INVALID_SPEED' };
    return { state: issue({
      sessionToken: Object.freeze({}), revision: 0, status: 'idle', speedKmh,
      lastNowMs: null, segmentStartMs: null, segments: empty,
      calculated: emptyMetrics, incomplete: false, corrections: null
    }), error: null };
  }

  function restore(segments, speedKmh, incomplete, status) {
    const { state, error } = create(speedKmh);
    if (error || !Array.isArray(segments) || typeof incomplete !== 'boolean' ||
        !['paused', 'finished'].includes(status)) return { state: null, error: 'INVALID_CHECKPOINT' };
    let calculated = emptyMetrics;
    const restored = [];
    for (const segment of segments) {
      if (!speedValid(segment?.speedKmh) || !integer(segment.durationMs) || !segment.durationMs ||
          !integer(calculated.activeMs + segment.durationMs)) return { state: null, error: 'INVALID_CHECKPOINT' };
      const fact = segmentAt({ segmentStartMs: calculated.activeMs, speedKmh: segment.speedKmh },
        calculated.activeMs + segment.durationMs);
      calculated = includeSegment(calculated, fact);
      if (!calculated) return { state: null, error: 'INVALID_CHECKPOINT' };
      restored.push(fact);
    }
    return { state: issue({ ...state, status, lastNowMs: calculated.activeMs,
      segments: Object.freeze(restored), calculated, incomplete }), error: null };
  }

  function readCommand(input) {
    if (input === null || typeof input !== 'object') return null;
    try {
      const type = Object.getOwnPropertyDescriptor(input, 'type')?.value;
      const extra = commandFields.get(type);
      if (!extra || Array.isArray(input)) return null;
      const names = ['type', 'sessionToken', 'expectedRevision', ...extra];
      if (Reflect.ownKeys(input).length !== names.length) return null;
      const command = {};
      for (const name of names) {
        const field = Object.getOwnPropertyDescriptor(input, name);
        if (!field || !Object.hasOwn(field, 'value')) return null;
        command[name] = field.value;
      }
      return command.type === type && integer(command.expectedRevision) ? command : null;
    } catch {
      return null;
    }
  }

  function timeError(state, nowMs) {
    if (!integer(nowMs)) return 'INVALID_TIME';
    if (state.lastNowMs !== null && nowMs < state.lastNowMs) return 'CLOCK_REGRESSION';
    return null;
  }

  function segmentAt(state, endMs) {
    const { segmentStartMs: startMs, speedKmh } = state;
    const durationMs = endMs - startMs;
    const distanceM = speedKmh * (durationMs / 3600);
    return Object.freeze({ startMs, endMs, durationMs, speedKmh, distanceM });
  }

  function includeSegment(calculated, segment) {
    if (segment.durationMs === 0) return calculated;
    // Keep full precision in the segments and totals. Round only for display.
    const activeMs = calculated.activeMs + segment.durationMs;
    const distanceM = calculated.distanceM + segment.distanceM;
    const averageSpeedKmh = distanceM / (activeMs / 3600);
    const paceSecPerKm = activeMs / distanceM;
    if (!integer(activeMs) || ![distanceM, averageSpeedKmh, paceSecPerKm].every(Number.isFinite)) return null;
    return Object.freeze({ activeMs, distanceM, averageSpeedKmh, paceSecPerKm });
  }

  // Reads are provisional while running and do not advance the clock frontier.
  function project(state, nowMs) {
    const error = issued.has(state) ? timeError(state, nowMs) : 'INVALID_STATE';
    if (error) return { view: null, error };
    const activeSegment = state.status === 'running' ? segmentAt(state, nowMs) : null;
    const calculated = activeSegment ? includeSegment(state.calculated, activeSegment) : state.calculated;
    if (!calculated) return { view: null, error: 'METRIC_OVERFLOW' };
    return { view: Object.freeze({ ...state, activeSegment, calculated }), error: null };
  }

  // One revision per effective command. The adapter applies commands serially
  // to the current state and owns any persistence concurrency checks.
  function transition(state, input, nowMs) {
    const unchanged = (error = null) => ({ state, changed: false, error });
    if (!issued.has(state)) return unchanged('INVALID_STATE');
    const command = readCommand(input);
    if (!command) return unchanged('INVALID_COMMAND');
    if (command.sessionToken !== state.sessionToken) return unchanged('STALE_SESSION');
    if (command.expectedRevision !== state.revision) return unchanged('STALE_REVISION');
    const error = timeError(state, nowMs);
    if (error) return unchanged(error);

    const { type } = command;
    const { status } = state;
    let update;
    if (type === 'correct') {
      if (status !== 'finished') return unchanged('INVALID_TRANSITION');
      const { activeMs, distanceM } = command;
      if ((activeMs !== null && !integer(activeMs)) ||
          (distanceM !== null && (!Number.isFinite(distanceM) || distanceM < 0))) return unchanged('INVALID_CORRECTION');
      if (activeMs === (state.corrections?.activeMs ?? null) && distanceM === (state.corrections?.distanceM ?? null)) return unchanged();
      update = { corrections: activeMs === null && distanceM === null ? null : Object.freeze({ activeMs, distanceM }) };
    } else if (status === 'finished') {
      return unchanged(type === 'finish' ? null : 'SESSION_FINISHED');
    } else if (type === 'start' || type === 'resume') {
      if (status === 'running') return unchanged();
      if (status !== (type === 'start' ? 'idle' : 'paused')) return unchanged('INVALID_TRANSITION');
      update = { status: 'running', segmentStartMs: nowMs };
    } else {
      if (status === 'idle') return unchanged('INVALID_TRANSITION');
      let endMs = nowMs;
      if (type === 'gap') {
        endMs = command.confirmedThroughMs;
        if (!integer(endMs) || endMs < state.lastNowMs || endMs > nowMs) return unchanged('INVALID_GAP');
      }
      if (type === 'setSpeed') {
        if (!speedValid(command.speedKmh)) return unchanged('INVALID_SPEED');
        if (status !== 'running') return unchanged('INVALID_TRANSITION');
        if (command.speedKmh === state.speedKmh) return unchanged();
        update = { speedKmh: command.speedKmh, segmentStartMs: nowMs };
      } else {
        if (status === 'paused' && type !== 'finish') return unchanged();
        update = { status: type === 'finish' ? 'finished' : 'paused', segmentStartMs: null };
        // The adapter provides the last trusted sample. An unknown tail never
        // creates load and remains visible as incomplete even after resuming.
        if (type === 'gap' && endMs < nowMs) update.incomplete = true;
      }
      if (status === 'running' && endMs > state.segmentStartMs) {
        const segment = segmentAt(state, endMs);
        const calculated = includeSegment(state.calculated, segment);
        if (!calculated) return unchanged('METRIC_OVERFLOW');
        update.segments = Object.freeze([...state.segments, segment]);
        update.calculated = calculated;
      }
    }

    if (state.revision === Number.MAX_SAFE_INTEGER) return unchanged('REVISION_OVERFLOW');
    return { state: issue({ ...state, ...update, revision: state.revision + 1, lastNowMs: nowMs }), changed: true, error: null };
  }

  globalThis.Hybrid ??= {};
  Hybrid.runningEngine = Object.freeze({ create, transition, project, restore, speedValid });
})();
