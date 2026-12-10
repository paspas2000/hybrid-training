'use strict';
(() => {
  const maxWorkPhases = 1000;
  const deadlineGraceMs = 150;
  const workDeadlineGraceMs = 1000;
  const empty = Object.freeze([]);
  const issued = new WeakSet();
  const phaseCommands = ['tick', 'skip'];
  const globalCommands = ['start', 'pause', 'resume', 'finish', 'gap'];
  const integer = value => Number.isSafeInteger(value) && value >= 0;

  function readFields(value, names) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Reflect.ownKeys(value).length !== names.length) return null;
    const data = {};
    for (const name of names) {
      const field = Object.getOwnPropertyDescriptor(value, name);
      if (!field || !Object.hasOwn(field, 'value')) return null;
      data[name] = field.value;
    }
    return data;
  }

  function ownValue(value, key) {
    return value == null ? undefined : Object.getOwnPropertyDescriptor(value, key)?.value;
  }

  function issue(state) {
    issued.add(state);
    return Object.freeze(state);
  }

  function compile(inputConfig) {
    const mode = ownValue(inputConfig, 'mode');
    if (mode !== 'sequential' && mode !== 'circular') return null;
    const circular = mode === 'circular';
    const configKeys = circular ? ['mode', 'exercises', 'rounds'] : ['mode', 'exercises'];
    if (Object.hasOwn(inputConfig, 'transitionMs')) configKeys.push('transitionMs');
    const config = readFields(inputConfig, configKeys);
    if (!config || config.mode !== mode) return null;
    const transitionMs = configKeys.includes('transitionMs') ? config.transitionMs : 0;
    if (!integer(transitionMs)) return null;
    const input = config.exercises;
    const count = Array.isArray(input) ? ownValue(input, 'length') : 0;
    if (!integer(count) || count === 0 || count > maxWorkPhases) return null;
    if (circular && (!integer(config.rounds) || config.rounds === 0
      || config.rounds > Math.floor(maxWorkPhases / count))) return null;

    const exercises = [];
    let workCount = 0;
    for (let index = 0; index < count; index++) {
      const source = ownValue(input, index);
      const keys = circular ? ['exerciseId', 'workMs', 'restMs'] : ['exerciseId', 'workMs', 'restMs', 'rounds'];
      const hasWeight = source != null && Object.hasOwn(source, 'weightKg');
      if (hasWeight) keys.push('weightKg');
      const item = readFields(source, keys);
      if (!item
        || typeof item.exerciseId !== 'string' || item.exerciseId.length > 256 || !item.exerciseId.trim()
        || !integer(item.workMs) || item.workMs === 0 || !integer(item.restMs)
        || hasWeight && (!Number.isFinite(item.weightKg) || item.weightKg < 0 || item.weightKg > 100000)) return null;
      const rounds = circular ? config.rounds : item.rounds;
      if (!integer(rounds) || rounds === 0 || rounds > maxWorkPhases - workCount) return null;
      workCount += rounds;
      exercises.push({ ...item, rounds });
    }

    const phases = [];
    const add = (kind, durationMs, target) => phases.push(Object.freeze({ id: phases.length, kind, durationMs, ...target }));
    add('prepare', 5000);
    let previous = null;
    function addWork(exerciseIndex, round) {
      const { exerciseId, workMs, restMs, weightKg } = exercises[exerciseIndex];
      const target = { exerciseId, exerciseIndex, round };
      if (previous !== null) {
        const changing = previous.exerciseIndex !== exerciseIndex;
        const previousRestMs = exercises[previous.exerciseIndex].restMs;
        if (previousRestMs > 0) add('rest', previousRestMs, previous);
        if (changing) add('transition', transitionMs, target);
      }
      add('work', workMs, { ...target, restMs, ...(weightKg === undefined ? {} : { weightKg }) });
      previous = target;
    }
    if (circular) {
      for (let round = 1; round <= config.rounds; round++) {
        for (let index = 0; index < count; index++) addWork(index, round);
      }
    } else {
      for (const [index, exercise] of exercises.entries()) {
        for (let round = 1; round <= exercise.rounds; round++) addWork(index, round);
      }
    }
    return phases.every(phase => integer(phase.durationMs)) ? Object.freeze(phases) : null;
  }

  // Only runtime state is accepted. A gap is an explicit observation that time
  // since the last accepted sample is uncertain. Each session uses one clock.
  function create(config) {
    let plan;
    try { plan = compile(config); } catch { return { state: null, error: 'INVALID_PLAN' }; }
    if (!plan) return { state: null, error: 'INVALID_PLAN' };
    return { state: issue({ plan, facts: empty, sessionToken: Object.freeze({}),
      phaseRevision: 0, globalRevision: 0, finishCommandRevision: null, status: 'idle',
      phaseIndex: 0, phaseStarted: false, elapsedMs: 0, lastNowMs: null }), error: null };
  }

  // The persistence adapter supplies a validated plan and contiguous facts.
  // Restoring never consumes time or emits events, and invalidates old commands.
  function restorePaused(plan, facts, elapsedMs, nowMs) {
    const invalid = { state: null, error: 'INVALID_CHECKPOINT' };
    if (!integer(nowMs) || !Array.isArray(plan) || !Array.isArray(facts) ||
        plan.length > maxWorkPhases * 3 || facts.length >= plan.length ||
        facts.length === 0 && elapsedMs === undefined) return invalid;
    for (const [index, phase] of plan.entries()) {
      if (phase?.id !== index || !['prepare', 'work', 'rest', 'transition'].includes(phase.kind) ||
          !integer(phase.durationMs) || phase.durationMs === 0 && phase.kind !== 'transition') return invalid;
    }
    for (const [index, fact] of facts.entries()) {
      if (fact?.phaseId !== index || !['completed', 'skipped', 'interrupted'].includes(fact.status) ||
          !integer(fact.elapsedMs) || fact.elapsedMs > plan[index].durationMs ||
          (fact.status === 'completed') !== (fact.elapsedMs === plan[index].durationMs)) return invalid;
    }
    if (elapsedMs !== undefined && (!integer(elapsedMs) || elapsedMs >= plan[facts.length].durationMs)) return invalid;
    const state = issue({
      plan: Object.freeze(plan.map(phase => Object.freeze({ ...phase }))),
      facts: Object.freeze(facts.map(fact => Object.freeze({ ...fact }))),
      sessionToken: Object.freeze({}), phaseRevision: 0, globalRevision: 0,
      finishCommandRevision: null, status: 'paused', phaseIndex: facts.length,
      phaseStarted: elapsedMs !== undefined, elapsedMs: elapsedMs ?? 0, lastNowMs: nowMs
    });
    return { state, error: null };
  }

  function timeError(state, nowMs) {
    if (!integer(nowMs)) return 'INVALID_TIME';
    if (state.lastNowMs !== null && nowMs < state.lastNowMs) return 'CLOCK_REGRESSION';
    return null;
  }

  function project(state, nowMs) {
    const error = issued.has(state) ? timeError(state, nowMs) : 'INVALID_STATE';
    if (error) return { view: null, error };
    const phase = state.plan[state.phaseIndex] ?? null;
    const remainingMs = phase ? phase.durationMs - state.elapsedMs : null;
    return { view: { plan: state.plan, facts: state.facts, status: state.status,
      sessionToken: state.sessionToken, phaseRevision: state.phaseRevision, globalRevision: state.globalRevision,
      phase, phaseStarted: state.phaseStarted, confirmedElapsedMs: state.elapsedMs, remainingMs,
      due: state.status === 'running' && nowMs - state.lastNowMs >= remainingMs }, error: null };
  }

  // The host can hold observation while a snapshot is being saved. Opening
  // that gate establishes a fresh sample without consuming time or a command.
  function reanchor(state, nowMs) {
    if (!issued.has(state) || state.status !== 'running' || timeError(state, nowMs)) return null;
    return nowMs === state.lastNowMs ? state : issue({ ...state, lastNowMs: nowMs });
  }

  function readCommand(command) {
    try {
      const type = ownValue(command, 'type');
      const phaseBound = phaseCommands.includes(type);
      if (!phaseBound && !globalCommands.includes(type)) return null;
      const names = ['type', 'sessionToken', 'expectedRevision'];
      if (phaseBound) names.push('phaseId');
      const data = readFields(command, names);
      if (!data || data.type !== type) return null;
      const { expectedRevision, sessionToken } = data;
      const phaseId = phaseBound ? data.phaseId : null;
      if (!integer(expectedRevision) || phaseBound && !integer(phaseId)) return null;
      return { type, expectedRevision, phaseId, sessionToken };
    } catch { return null; }
  }

  // Sample nowMs when applying the command. Tick and skip use the phase
  // revision; session controls use the global revision. The first effective
  // global command at a revision invalidates competing global commands.
  function transition(state, input, nowMs, observation = true) {
    const unchanged = (error = null) => ({ state, events: empty, changed: false, error });
    if (!issued.has(state)) return unchanged('INVALID_STATE');
    const command = readCommand(input);
    if (!command) return unchanged('INVALID_COMMAND');
    const { type, expectedRevision, phaseId, sessionToken } = command;
    if (sessionToken !== state.sessionToken) return unchanged('STALE_SESSION');
    const globalCommand = phaseId === null;
    const revision = globalCommand ? state.globalRevision : state.phaseRevision;
    const finishReplay = type === 'finish' && state.status === 'finished'
      && expectedRevision === state.finishCommandRevision;
    if (expectedRevision !== revision && !finishReplay) return unchanged('STALE_REVISION');
    const error = timeError(state, nowMs);
    if (error) return unchanged(error);
    if (state.status === 'finished') return unchanged(type === 'finish' ? null : 'SESSION_FINISHED');
    if (phaseId !== null && phaseId !== state.plan[state.phaseIndex].id) return unchanged('STALE_PHASE');

    if (state.status === 'idle' ? type !== 'start' : type === 'start') return unchanged('INVALID_TRANSITION');
    if (state.status === 'paused' && ['pause', 'tick', 'gap'].includes(type)
      || state.status === 'running' && type === 'resume') return unchanged();
    if (type === 'skip' && !state.phaseStarted) return unchanged('INVALID_TRANSITION');
    if (type === 'tick' && nowMs === state.lastNowMs) return unchanged();
    if (state.phaseRevision === Number.MAX_SAFE_INTEGER) return unchanged('REVISION_OVERFLOW');

    const next = { ...state, phaseRevision: state.phaseRevision + 1, lastNowMs: nowMs };
    if (globalCommand) next.globalRevision++;
    const events = [];
    const facts = [];
    const current = () => next.plan[next.phaseIndex];
    function close(status) {
      facts.push(Object.freeze({ phaseId: current().id, status, elapsedMs: next.elapsedMs }));
      next.phaseIndex++;
      next.phaseStarted = false;
      next.elapsedMs = 0;
    }
    function finish() {
      next.status = 'finished';
      next.phaseIndex = next.plan.length;
      events.push(Object.freeze({ type: 'sessionFinished' }));
    }
    function begin() {
      // A change with no extra time still emits an event.
      while (current()) {
        next.phaseStarted = true;
        events.push(Object.freeze({ type: 'phaseStarted', phaseId: current().id, kind: current().kind }));
        if (current().durationMs > 0) return;
        close('completed');
      }
      finish();
    }

    if (type === 'start' || type === 'resume') {
      next.status = 'running';
      if (!next.phaseStarted) begin();
    } else if (type === 'gap') {
      next.status = 'paused';
    } else if (type === 'tick' && observation === 'background') {
      // The first phase was running when the page became hidden. Advance
      // elapsed rest and transitions, but start the next work phase on return.
      let elapsed = nowMs - state.lastNowMs;
      while (current()) {
        const remaining = current().durationMs - next.elapsedMs;
        if (elapsed < remaining) {
          next.elapsedMs += elapsed;
          break;
        }
        elapsed -= remaining;
        next.elapsedMs += remaining;
        close('completed');
        if (current()?.kind === 'work') break;
      }
      if (!next.phaseStarted) begin();
    } else {
      let expired = false;
      if (next.status === 'running') {
        const delta = nowMs - state.lastNowMs;
        const remaining = current().durationMs - next.elapsedMs;
        // Foreground scheduling jitter can close this phase at its deadline.
        // Never carry the overshoot into the next phase.
        const grace = current().kind === 'work' ? workDeadlineGraceMs : deadlineGraceMs;
        const completed = delta >= remaining && delta - remaining <= (observation === true ? grace : 0);
        if (delta <= remaining || completed) next.elapsedMs += Math.min(delta, remaining);
        if (delta >= remaining) {
          close(completed ? 'completed' : 'interrupted');
          expired = true;
        }
      }
      if (type === 'finish') {
        if (next.phaseStarted) close('interrupted');
        next.finishCommandRevision = expectedRevision;
        finish();
      } else {
        if (type === 'skip' && !expired) close('skipped');
        if (!current()) finish();
        else if (type === 'pause') next.status = 'paused';
        else if (next.status === 'running' && !next.phaseStarted) begin();
      }
    }
    if (facts.length) next.facts = Object.freeze([...state.facts, ...facts]);
    return { state: issue(next), events: Object.freeze(events), changed: true, error: null };
  }

  globalThis.Hybrid ??= {};
  Hybrid.intervalEngine = Object.freeze({ create, restorePaused, transition, project, reanchor });
})();
