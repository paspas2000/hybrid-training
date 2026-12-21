'use strict';
(() => {
  const fail = field => { throw new Error('Некорректные данные v3: ' + field + '.'); };
  function fields(value, required, optional = []) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail('состав полей');
  }
  const id = value => { if (typeof value !== 'string' || !value.trim() || value.length > 150) fail('ID'); };
  const time = value => { if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('время'); };
  const number = (value, min = 0) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > Number.MAX_SAFE_INTEGER) fail('число');
  };
  const integer = (value, min = 0) => { number(value, min); if (!Number.isSafeInteger(value)) fail('целое число'); };
  const duration = value => integer(value);
  function member(value, choices) { if (!choices.includes(value)) fail('состояние'); }
  function list(value, limit, validate, key) {
    if (!Array.isArray(value) || value.length > limit) fail('список');
    const seen = new Set();
    for (const entry of value) {
      validate(entry);
      if (key) {
        const identity = key(entry);
        if (seen.has(identity)) fail('повторяющийся ID');
        seen.add(identity);
      }
    }
  }
  function week(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('дата недели');
    const date = new Date(value + 'T12:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== value) fail('понедельник недели');
  }
  function workout(source, out, completed) {
    const { lifecycle, intervalRuns, runningRuns, intervalVersion, runningVersion } = source;
    const joined = intervalVersion === 1;
    const joinedRunning = runningVersion === 1;
    if (intervalVersion !== undefined && !joined ||
        joined && (lifecycle?.timerVersion !== 1 || lifecycle.state === 'idle' ||
          !intervalRuns?.length || !joinedRunning && runningRuns !== undefined)) fail('версия интервалов');
    if (runningVersion !== undefined && (!joinedRunning || lifecycle?.timerVersion !== 1 ||
        lifecycle.state === 'idle' || !runningRuns?.length)) fail('версия бега');
    if (lifecycle === undefined && intervalRuns === undefined && runningRuns === undefined) fail('отсутствуют новые данные');
    if (Object.values(out.sectionTiming || {}).some(clock => clock.startedAt)) fail('активная метка старого таймера');
    out.schemaVersion = 3;
    if (lifecycle !== undefined) {
      fields(lifecycle, ['sessionId', 'state', 'elapsedMs'], ['activeBlock', 'startedAt', 'checkpointAt', 'timerVersion', 'elapsedIncomplete']);
      id(lifecycle.sessionId);
      member(lifecycle.state, completed ? ['finished'] : ['idle', 'running', 'paused', 'recoveryRequired']);
      duration(lifecycle.elapsedMs);
      if (lifecycle.activeBlock !== undefined) {
        const sections = lifecycle.timerVersion === 1 && lifecycle.state === 'recoveryRequired'
          ? [...Hybrid.sections, ...Hybrid.legacySections] : Hybrid.sections;
        member(lifecycle.activeBlock, sections.map(section => section.id));
      }
      for (const key of ['startedAt', 'checkpointAt']) if (lifecycle[key] !== undefined) time(lifecycle[key]);
      if ((lifecycle.state === 'running') !== (lifecycle.startedAt !== undefined) ||
        completed && lifecycle.activeBlock !== undefined) fail('активная тренировка');
      if (lifecycle.elapsedIncomplete !== undefined &&
          (lifecycle.timerVersion !== 1 || lifecycle.elapsedIncomplete !== true)) fail('время тренировки');
      if (lifecycle.timerVersion !== undefined) {
        if (lifecycle.timerVersion !== 1 || !joined && intervalRuns !== undefined ||
            !joinedRunning && runningRuns !== undefined ||
            completed && source.id !== lifecycle.sessionId ||
            ['running', 'paused', 'recoveryRequired'].includes(lifecycle.state) && lifecycle.checkpointAt === undefined ||
            lifecycle.activeBlock !== undefined && (!['running', 'recoveryRequired'].includes(lifecycle.state) ||
              !Object.hasOwn(out.sectionTiming ?? {}, lifecycle.activeBlock))) fail('снимок таймера');
      }
      out.lifecycle = lifecycle;
    }
    const active = [];
    let confirmedMs = 0;
    function runState(run, block) {
      member(run.status, completed ? ['finished'] : ['running', 'paused', 'finished', 'recoveryRequired']);
      if (run.status === 'running') active.push(block);
      if (run.checkpointAt !== undefined) time(run.checkpointAt);
      if (run.status === 'finished' && run.checkpointAt !== undefined) fail('checkpoint завершённой серии');
    }
    if (intervalRuns !== undefined) {
      let openRun;
      list(intervalRuns, 1000, run => {
        fields(run, ['id', 'status', 'phases', 'results'],
          ['phaseId', 'checkpointAt', ...(joined ? ['openElapsedMs'] : [])]);
        id(run.id);
        runState(run, 'anaerobic');
        list(run.phases, 10000, phase => {
          fields(phase, ['id', 'kind', 'durationMs'],
            joined ? ['exerciseId', 'exerciseIndex', 'round', 'restMs', 'weightKg', 'speeds'] : ['exerciseId', 'weightKg', 'round', 'circle', 'speeds']);
          id(phase.id);
          member(phase.kind, ['prepare', 'work', 'rest', 'transition']);
          integer(phase.durationMs, joined && phase.kind === 'transition' ? 0 : 1);
          if (phase.kind === 'work') id(phase.exerciseId);
          else if (phase.exerciseId !== undefined) id(phase.exerciseId);
          if (phase.speeds !== undefined) {
            if (phase.kind !== 'work' || phase.exerciseId !== 'interval-run') fail('скорость интервального бега');
            fields(phase.speeds, ['workSpeedKmh', 'restSpeedKmh']);
            validateSpeeds(phase.speeds);
          }
          if (phase.weightKg !== undefined) number(phase.weightKg);
          if (phase.restMs !== undefined) integer(phase.restMs);
          if (joined && phase.kind !== 'work' && (phase.restMs !== undefined || phase.weightKg !== undefined)) fail('параметры работы');
          for (const key of ['round', 'circle']) if (phase[key] !== undefined) integer(phase[key], 1);
        }, phase => phase.id);
        const phases = new Map(run.phases.map(phase => [phase.id, phase]));
        if (!phases.size || run.phaseId !== undefined && !phases.has(run.phaseId)) fail('фаза серии');
        if (run.status === 'running' && (run.phaseId === undefined || run.checkpointAt === undefined) ||
          run.status === 'finished' && run.phaseId !== undefined) fail('checkpoint фазы');
        list(run.results, 10000, result => {
          fields(result, ['phaseId', 'status', 'durationMs'], joined ? ['correction'] : ['reps', 'correction']);
          member(result.status, joined ? ['completed', 'skipped', 'interrupted'] : ['completed', 'skipped', 'partial', 'interrupted']);
          duration(result.durationMs);
          if (!phases.has(result.phaseId) || result.durationMs > phases.get(result.phaseId).durationMs) fail('результат фазы');
          if (result.reps !== undefined) integer(result.reps);
          if (result.correction !== undefined) {
            const correction = result.correction;
            const phase = phases.get(result.phaseId);
            const rest = phase.kind === 'rest' && phase.exerciseId === 'interval-run';
            fields(correction, [], rest ? ['durationMs'] : ['durationMs', 'status']);
            if (run.status !== 'finished' || !rest && phase.kind !== 'work' ||
                correction.durationMs === undefined && correction.status === undefined) fail('поправка интервала');
            if (correction.durationMs !== undefined) {
              duration(correction.durationMs);
              if (correction.durationMs > 86400000) fail('длительность поправки интервала');
            }
            if (correction.status !== undefined) member(correction.status, ['completed', 'skipped', 'interrupted']);
          }
        }, result => result.phaseId);
        if (joined) {
          confirmedMs += validateJoinedRun(run);
          if (run.status !== 'finished') {
            if (openRun) fail('единственная незавершённая серия');
            openRun = run;
          } else if (openRun) fail('порядок серий');
        }
      }, run => run.id);
      out.intervalRuns = intervalRuns;
      if (joined) {
        if (!Number.isSafeInteger(confirmedMs) || confirmedMs > lifecycle.elapsedMs) fail('сумма времени фаз');
        if (openRun?.status === 'recoveryRequired' && (lifecycle.state !== 'recoveryRequired' || lifecycle.activeBlock !== 'anaerobic') ||
            openRun?.status === 'paused' && lifecycle.activeBlock === 'anaerobic' ||
            openRun?.status === 'running' && openRun.checkpointAt !== lifecycle.checkpointAt ||
            openRun?.status === 'recoveryRequired' && openRun.checkpointAt !== lifecycle.checkpointAt) fail('согласованность таймеров');
        out.intervalVersion = intervalVersion;
      }
    }
    if (joinedRunning) {
      confirmedMs += validateRunningRuns(runningRuns, lifecycle, out.sectionTiming?.endurance, runState);
      if (!Number.isSafeInteger(confirmedMs) || confirmedMs > lifecycle.elapsedMs ||
          ['running', 'recoveryRequired'].includes(lifecycle.state) && lifecycle.activeBlock === 'endurance' &&
          runningRuns.at(-1).status === 'paused') fail('согласованность времени бега');
      out.runningVersion = runningVersion;
      out.runningRuns = runningRuns;
    } else if (runningRuns !== undefined) {
      list(runningRuns, 1000, run => {
        fields(run, ['id', 'status', 'segments'], ['openSegment', 'checkpointAt', 'correctedDistanceM']);
        id(run.id);
        runState(run, 'endurance');
        list(run.segments, 10000, segment => {
          fields(segment, ['id', 'speedKmh', 'durationMs']);
          id(segment.id); number(segment.speedKmh, Number.EPSILON); duration(segment.durationMs);
        }, segment => segment.id);
        if (run.openSegment !== undefined) {
          fields(run.openSegment, ['id', 'speedKmh', 'startedAt']);
          id(run.openSegment.id); number(run.openSegment.speedKmh, Number.EPSILON); time(run.openSegment.startedAt);
          if (run.segments.some(segment => segment.id === run.openSegment.id)) fail('повторный сегмент');
        }
        if ((run.status === 'running') !== (run.openSegment !== undefined) ||
          run.status === 'running' && run.checkpointAt === undefined) fail('checkpoint бега');
        if (run.correctedDistanceM !== undefined) number(run.correctedDistanceM);
      }, run => run.id);
      out.runningRuns = runningRuns;
    }
    if (active.length > 1 || active.some(block => lifecycle?.state !== 'running' || lifecycle.activeBlock !== block)) fail('единственный активный блок');
  }

  function validateRunningRuns(runs, lifecycle, clock, runState) {
    const speed = value => { if (!Hybrid.runningEngine.speedValid(value)) fail('скорость бега'); };
    let total = 0;
    list(runs, 1000, run => {
      fields(run, ['id', 'status', 'segments', 'speedKmh'], ['checkpointAt', 'openElapsedMs', 'incomplete', 'corrections']);
      id(run.id);
      runState(run, 'endurance');
      speed(run.speedKmh);
      if (run.incomplete !== undefined && run.incomplete !== true) fail('неполный бег');
      list(run.segments, 10000, segment => {
        fields(segment, ['speedKmh', 'durationMs']);
        speed(segment.speedKmh);
        integer(segment.durationMs, 1);
        total += segment.durationMs;
      });
      if (run.status !== 'finished' && run !== runs.at(-1)) fail('порядок пробежек');
      if (run.status === 'running') {
        duration(run.openElapsedMs);
        if (run.checkpointAt !== lifecycle.checkpointAt || run.segments.length >= 10000) fail('контрольная точка бега');
        total += run.openElapsedMs;
      } else if (run.openElapsedMs !== undefined) fail('открытый сегмент бега');
      if (run.status === 'recoveryRequired' && (lifecycle.state !== 'recoveryRequired' ||
          lifecycle.activeBlock !== 'endurance' || run.checkpointAt !== lifecycle.checkpointAt || !run.incomplete)) {
        fail('восстановление бега');
      }
      if (run.status === 'paused' && run.checkpointAt !== undefined) fail('контрольная точка паузы');
      if (run.corrections !== undefined) {
        fields(run.corrections, ['activeMs', 'distanceM']);
        if (run.status !== 'finished' || run.corrections.activeMs === null && run.corrections.distanceM === null) fail('коррекция бега');
        if (run.corrections.activeMs !== null) duration(run.corrections.activeMs);
        if (run.corrections.distanceM !== null &&
            (!Number.isFinite(run.corrections.distanceM) || run.corrections.distanceM < 0)) fail('коррекция дистанции');
      }
    }, run => run.id);
    if (!Number.isSafeInteger(total) || !clock || total > Math.round(clock.elapsedSec * 1000)) fail('сумма времени бега');
    return total;
  }

  function validateJoinedRun(run) {
    let workCount = 0;
    const sameTarget = (a, b) => a?.exerciseId === b.exerciseId && a.exerciseIndex === b.exerciseIndex && a.round === b.round;
    for (const [index, phase] of run.phases.entries()) {
      if (phase.id !== String(index)) fail('порядок фаз');
      if (index === 0) {
        if (phase.kind !== 'prepare' || phase.durationMs !== 5000 ||
            phase.exerciseId !== undefined || phase.exerciseIndex !== undefined || phase.round !== undefined) fail('подготовка');
        continue;
      }
      if (phase.kind === 'prepare') fail('подготовка');
      id(phase.exerciseId);
      integer(phase.exerciseIndex);
      integer(phase.round, 1);
      if (phase.exerciseIndex >= 1000 || phase.round > 1000) fail('план интервалов');
      const previous = run.phases[index - 1], following = run.phases[index + 1];
      if (phase.kind === 'transition' && (!['work', 'rest'].includes(previous.kind) ||
          previous.exerciseIndex === phase.exerciseIndex || following?.kind !== 'work' || !sameTarget(following, phase))) {
        fail('смена упражнения');
      }
      if (phase.kind === 'rest' && (previous.kind !== 'work' || !sameTarget(previous, phase) ||
          !['work', 'transition'].includes(following?.kind))) fail('отдых');
      if (phase.kind === 'work' && ['work', 'rest'].includes(previous.kind) &&
          previous.exerciseIndex !== phase.exerciseIndex) fail('смена упражнения');
      if (phase.kind === 'work') {
        if (phase.restMs !== undefined && following && phase.restMs !== (following.kind === 'rest' ? following.durationMs : 0)) {
          fail('плановый отдых');
        }
        workCount++;
      }
    }
    if (workCount === 0 || workCount > 1000 || run.phases.length > 3000 ||
        run.phases.at(-1)?.kind !== 'work') fail('план интервалов');
    let elapsed = 0;
    for (const [index, result] of run.results.entries()) {
      const phase = run.phases[index];
      if (result.phaseId !== phase?.id ||
          (result.status === 'completed') !== (result.durationMs === phase.durationMs) ||
          phase.durationMs === 0 && result.status !== 'completed') fail('подтверждение фазы');
      elapsed += result.durationMs;
    }
    const next = run.phases[run.results.length];
    if (run.status === 'finished') {
      if (run.openElapsedMs !== undefined || !run.results.length) fail('завершённая серия');
    } else {
      if (!next || run.phaseId !== next.id || run.checkpointAt === undefined ||
          next.durationMs === 0 && run.openElapsedMs !== undefined ||
          (run.status === 'running' || run.status === 'recoveryRequired' || run.results.length === 0) &&
          run.openElapsedMs === undefined) fail('открытая фаза');
      if (run.openElapsedMs !== undefined) {
        duration(run.openElapsedMs);
        if (run.openElapsedMs >= next.durationMs) fail('время открытой фазы');
      }
    }
    return elapsed + (run.openElapsedMs ?? 0);
  }

  const goalMetrics = Object.freeze({ skill: 'successfulAttempts', lower: 'reps', upper: 'reps',
    capacity: 'distanceM', anaerobic: 'activeMs', endurance: 'distanceM' });

  function validateSpeeds(value) {
    if (value.workSpeedKmh === undefined && value.restSpeedKmh === undefined) return;
    number(value.workSpeedKmh, Number.EPSILON);
    number(value.restSpeedKmh);
  }

  function goalKey({exerciseId, block, mode, intensity}) {
    const load = intensity && block !== 'endurance' ? Object.entries(intensity).sort() : null;
    return JSON.stringify([exerciseId, block, mode, load]);
  }

  function validateGoal(goal) {
    fields(goal, ['exerciseId', 'metric', 'target'], ['guidance', 'block', 'intensity', 'mode']);
    id(goal.exerciseId);
    number(goal.target, Number.EPSILON);
    if (goal.block === undefined) {
      fields(goal, ['exerciseId', 'metric', 'target'], ['guidance']);
      member(goal.metric, ['successfulAttempts', 'reps', 'sets', 'volume', 'distanceM', 'activeMs', 'rounds']);
      if (goal.guidance !== undefined) {
        fields(goal.guidance, [], ['weightKgMin', 'weightKgMax', 'repsMin', 'repsMax', 'speedKmh', 'implements']);
        for (const [key, val] of Object.entries(goal.guidance)) {
          if (key.startsWith('reps') || key === 'implements') integer(val, 1);
          else number(val);
        }
      }
      return;
    }
    fields(goal, ['exerciseId', 'block', 'metric', 'target'], ['intensity', 'mode']);
    member(goal.block, Object.keys(goalMetrics));
    if (goal.exerciseId === 'interval-run' && goal.block === 'anaerobic' && goal.mode === 'sprints') {
      member(goal.metric, ['reps']);
      integer(goal.target, 1);
      if (goal.intensity !== undefined) fail('ускорения без нагрузки');
      return;
    }
    member(goal.metric, [goalMetrics[goal.block]]);
    if (['reps', 'successfulAttempts', 'activeMs'].includes(goal.metric)) integer(goal.target, 1);
    if (goal.block === 'endurance') {
      id(goal.mode);
      if (goal.mode === 'treadmill' ? goal.exerciseId !== 'run' : !goal.mode.startsWith('journal:')) fail('режим цели');
    } else if (goal.mode !== undefined) fail('режим цели');
    const target = goal.intensity;
    if (goal.exerciseId === 'interval-run' && !target) fail('укажи протокол работы и отдыха');
    if (target === undefined) return;
    if (goal.block === 'anaerobic') {
      fields(target, ['workMs', 'restMs'], goal.exerciseId === 'interval-run' ? ['workSpeedKmh','restSpeedKmh'] : ['weightKg']);
      validateSpeeds(target);
      integer(target.workMs, 1);
      duration(target.restMs);
      if (target.weightKg !== undefined) number(target.weightKg);
    } else if (goal.block === 'endurance') {
      fields(target, ['speedKmh']);
      number(target.speedKmh, Number.EPSILON);
    } else {
      fields(target, ['weightKg', 'basis']);
      member(target.basis, goal.exerciseId === 'trap-bar-farmer-carry' ? ['total'] :
        goal.block === 'capacity' ? ['implement'] : ['total', 'implement', 'added']);
      number(target.weightKg);
    }
  }

  function plans(value) {
    list(value, 10000, plan => {
      fields(plan, ['id', 'weekStart', 'revisions']);
      id(plan.id); week(plan.weekStart);
      list(plan.revisions, 1000, revision => {
        fields(revision, ['id', 'status', 'plannedSessions', 'createdAt', 'goals']);
        id(revision.id); member(revision.status, ['draft', 'approved']);
        integer(revision.plannedSessions); time(revision.createdAt);
        list(revision.goals, 1000, validateGoal, goalKey);
      }, revision => revision.id);
      if (!plan.revisions.length) fail('редакции плана');
    }, plan => plan.weekStart);
    if (new Set(value.map(plan => plan.id)).size !== value.length) fail('повторяющийся ID плана');
  }

  function references(value) {
    list(value, 10000, ref => {
      fields(ref, ['weekStart', 'exerciseId', 'algorithmVersion', 'sourceKind', 'windowDays'],
        ['sourceDate', 'sourceWorkoutId', 'sourceRecordId', 'referenceWeightKg', 'thresholdRatio', 'thresholdWeightKg']);
      week(ref.weekStart); id(ref.exerciseId); integer(ref.algorithmVersion, 1);
      member(ref.sourceKind, ['recent', 'stale', 'none']);
      integer(ref.windowDays, 1);
      const sourceKeys = ['sourceDate', 'sourceWorkoutId', 'sourceRecordId', 'referenceWeightKg', 'thresholdRatio', 'thresholdWeightKg'];
      if (ref.sourceKind === 'none') {
        if (sourceKeys.some(key => Object.hasOwn(ref, key))) fail('опора без источника');
      } else {
        for (const key of ['sourceWorkoutId', 'sourceRecordId']) id(ref[key]);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ref.sourceDate) || ref.sourceDate >= ref.weekStart) fail('источник опоры');
        time(ref.sourceDate);
        for (const key of ['referenceWeightKg', 'thresholdRatio', 'thresholdWeightKg']) number(ref[key]);
        if (ref.thresholdRatio > 1) fail('порог опоры');
      }
    }, ref => JSON.stringify([ref.weekStart, ref.exerciseId]));
  }

  function preferences(value) {
    fields(value, [], ['collapsedHint']);
    if (value.collapsedHint !== undefined && typeof value.collapsedHint !== 'boolean') fail('настройка подсказки');
  }

  Hybrid.storageModel = { goalMetrics, goalKey, validateGoal, fields, id, time, week, integer, list, workout, plans, references, preferences };
})();
