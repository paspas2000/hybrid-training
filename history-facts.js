'use strict';

(() => {
  const { sections, model } = Hybrid;

  function groupMembers(workout, group) {
    const members = workout.sections.flatMap((section, index) =>
      section.exercises.map((exercise, position) => ({ exercise, section, index, position }))
    ).filter(item => item.exercise.groupId === group.id);
    const order = group.order || [];
    return members.sort((a, b) => {
      const ai = order.indexOf(a.exercise.id), bi = order.indexOf(b.exercise.id);
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    });
  }

  function hasMeasurement(record) {
    return model.keys.some(key =>
      record[key] != null && record[key] !== '' && Number.isFinite(Number(record[key]))
    );
  }

  function hasResult(record) {
    return model.isActual(record) && (
      record.marked || record.attempts?.successful > 0 || record.attempts?.failed > 0 || hasMeasurement(record)
    );
  }

  function lastMeasuredRecord(exercise) {
    return exercise.records.findLast(record => model.isActual(record) && hasMeasurement(record));
  }

  function historyBlockId(workout, id, exercise) {
    if (id === 'strength' || id === 'capacity' && (workout.legacyLayout === 'four' || workout.legacyBlockLayout)) {
      const mapped = Hybrid.journalBlock(exercise?.exerciseId);
      return (id === 'strength' ? ['lower', 'upper'] : ['capacity', 'anaerobic']).includes(mapped) ? mapped : null;
    }
    return sections.some(section => section.id === id) ? id : null;
  }

  function historyFacts(workout) {
    const ids = new Set(), measured = new Map(), performed = new Set(), intervals = new Map();
    const noteBlock = (id, exercise) => {
      if (id) performed.add(id);
      const mapped = historyBlockId(workout, id, exercise);
      if (mapped) ids.add(mapped);
    };
    for (const section of workout.sections) {
      for (const exercise of section.exercises) {
        if (exercise.records.some(hasResult)) noteBlock(section.id, exercise);
      }
    }
    for (const group of workout.groups || []) {
      if (group.rounds || group.result && hasResult(group.result) || (group.roundResults || []).some(hasResult)) {
        const members = groupMembers(workout, group);
        noteBlock(group.sectionId || members[0]?.section.id);
      }
    }
    for (const [id, timing] of Object.entries(workout.sectionTiming || {})) {
      if (timing.startedAt || !Number.isFinite(timing.elapsedSec)) continue;
      measured.set(id, timing.elapsedSec);
      if (timing.elapsedSec > 0 && Hybrid.timing.countsAsPerformed(workout, id)) noteBlock(id);
    }
    if (workout.intervalRuns?.length || workout.runningRuns?.length) for (const fact of trainingFacts(workout)) {
      if (fact.source === 'interval' && fact.phase.kind === 'work' && fact.result.status !== 'open' && fact.values.activeMs > 0) {
        noteBlock(fact.block);
        if (fact.exerciseId === 'interval-run') {
          const work = fact.phase.durationMs, rest = fact.scheduledRestMs;
          const speeds = fact.phase.speeds;
          const key = JSON.stringify([work, rest, speeds?.workSpeedKmh, speeds?.restSpeedKmh]);
          const item = intervals.get(key) ?? {work, rest, activeMs:0, rounds:0};
          item.activeMs += fact.values.calculatedActiveMs;
          item.rounds += fact.values.rounds;
          if (speeds) {
            item.speeds = speeds;
            item.estimate = intervalEstimate(item.activeMs, (item.estimate?.restMs ?? 0) + fact.estimate.restMs, speeds);
          }
          intervals.set(key, item);
        }
      } else if (fact.source === 'running' && (fact.values.activeMs !== null || fact.values.distanceM !== null)) {
        noteBlock(fact.block);
      }
    }
    const overlapping = measured.has('strength') && (measured.has('lower') || measured.has('upper')) ||
      (workout.legacyLayout === 'four' || workout.legacyBlockLayout) && measured.has('capacity') && measured.has('anaerobic');
    const lifecycle = workout.schemaVersion === 3 ? workout.lifecycle : undefined;
    const totalIncomplete = lifecycle?.elapsedIncomplete === true;
    const total = lifecycle ? (totalIncomplete && lifecycle.elapsedMs === 0 ? null : lifecycle.elapsedMs / 1000)
      : !overlapping && measured.size && [...performed].every(id => measured.has(id))
      ? [...measured.values()].reduce((sum, time) => sum + time, 0) : null;
    return { blocks: sections.filter(section => ids.has(section.id)), total, totalIncomplete, measured, intervals:[...intervals.values()] };
  }

  function onlyUnconfirmedTiming(workout) {
    return workout.lifecycle?.timerVersion === 1 &&
      ['anaerobic', 'endurance'].some(id => workout.sectionTiming?.[id]?.elapsedSec !== undefined) &&
      !historyFacts(workout).blocks.length;
  }

  function amount(value) {
    if (typeof value === 'string' && /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) {
      value = Number(value.replace(',', '.'));
    }
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  function recordFacts(exercise, record) {
    const id = exercise.exerciseId;
    const sets = model.setCount(record);
    const reps = amount(record.reps);
    const distance = amount(record.distanceM);
    const profile = exercise.recording;
    const body = Boolean(record.bodyweightMode || profile?.type === 'bodyweight' ||
      profile?.weight === 'added' || Hybrid.bodyweightIds.includes(id));
    const basis = record.weightBasis === 'total' || record.weightBasis === 'perHand'
      ? record.weightBasis : Hybrid.recording.key(exercise, record);
    const rawWeight = amount(body ? record.addedWeightKg : record.weightKg);
    const bodyweightMode = body ? record.bodyweightMode || (rawWeight > 0 ? 'weighted' : 'unknown') : null;
    const weight = body || rawWeight === null ? null : basis === 'total' || !basis && !profile
      ? rawWeight : basis.startsWith('implement:') ? rawWeight * profile.implements : null;
    const olympic = model.olympicExercise(exercise);
    const outcome = model.attemptOutcome(exercise, record);
    const observed = outcome.successful + outcome.failed > 0;
    const count = !olympic && !observed ? (reps === 0 ? 0 : sets) : outcome.successful;
    const duration = amount(record.durationSec);
    const rounds = amount(record.rounds);
    const volumeReps = reps === null ? null : reps * count;
    const volumeWeight = body && record.bodyweightMode !== 'assisted' ? rawWeight : weight;
    return {
      basis, body, bodyweightMode, rawWeight, weight, olympic, outcome, count, distance, reps, sets,
      implements: profile?.implements ?? null,
      values: {
        successfulAttempts: Hybrid.powerReps(id) ? volumeReps : observed ? outcome.successful : null,
        reps: volumeReps, sets: olympic && !observed ? null : count,
        volume: volumeWeight === null || volumeReps === null ? null : volumeWeight * volumeReps,
        distanceM: distance === null ? null : distance * sets,
        activeMs: duration === null ? null : duration * 1000 * sets,
        rounds: rounds === null ? null : rounds * sets
      }
    };
  }

  // The journal already persists stable record IDs through validation and backup.
  // New timer sessions carry the technique instructed by this app version.
  const burpeeStandardPrefix = 'burpee-v1-';
  const intervalRunId = id => burpeeStandardPrefix + id;

  function intervalMeasurementId(runId, phaseId, id) {
    return ['interval', runId, phaseId, id].join(':');
  }

  const intervalLink = record => record.id?.match(/^interval:[^:]+:[^:]+:/)?.[0];
  const intervalKey = (link, exerciseId) => JSON.stringify([link, exerciseId]);

  function intervalMeasurements(workout) {
    const measurements = new Map();
    for (const section of workout.sections || []) {
      for (const exercise of section.exercises) for (const record of exercise.records) {
        const link = intervalLink(record);
        if (!link || record.pending || historyBlockId(workout, section.id, exercise) !== 'anaerobic') continue;
        const key = intervalKey(link, exercise.exerciseId);
        if (!measurements.has(key)) measurements.set(key, []);
        measurements.get(key).push({ exercise, record });
      }
    }
    return measurements;
  }

  function intervalProtocol(run, joined) {
    const works = new Map(), rests = new Map(), baseByRow = new Map();
    for (const [index, phase] of run.phases.entries()) {
      if (phase.kind !== 'work') continue;
      const next = run.phases[index + 1], rest = next?.kind === 'rest' ? next : null;
      const change = run.phases[index + (rest ? 2 : 1)];
      const merged = Boolean(joined && phase.restMs === undefined && rest && change?.kind === 'transition' &&
        change.durationMs === 0);
      // Old joined plans folded the change into rest. Only the same setup row can establish its base.
      const row = phase.exerciseIndex ?? phase.exerciseId;
      const observedBase = phase.restMs ?? (next && !merged ? rest?.durationMs ?? 0 : null);
      const info = { row, rest, merged, base: observedBase };
      works.set(phase.id, info);
      if (rest) rests.set(rest.id, phase.id);
      if (observedBase !== null) {
        if (!baseByRow.has(row)) baseByRow.set(row, new Set());
        baseByRow.get(row).add(observedBase);
      }
    }
    const parts = [];
    let ambiguous = false;
    for (const phase of run.phases) {
      if (phase.kind === 'prepare') parts.push(['prepare', phase.durationMs]);
      if (phase.kind !== 'work') continue;
      const info = works.get(phase.id), candidates = baseByRow.get(info.row);
      if (info.base === null && candidates?.size === 1) {
        const [candidate] = candidates;
        if (!info.merged || candidate <= info.rest.durationMs) info.base = candidate;
      }
      ambiguous ||= info.merged && info.base === null;
      parts.push(['work', phase.exerciseId, phase.durationMs,
        info.merged && info.base === null ? ['merged', info.rest.durationMs] : info.base,
        phase.exerciseIndex ?? null, phase.round ?? null, phase.circle ?? null]);
    }
    return { works, rests, parts, ambiguous };
  }

  const intervalToleranceMs = 1000;
  const nearDeadline = (phase, result) => result?.durationMs > 0 &&
    result.durationMs <= phase.durationMs && phase.durationMs - result.durationMs <= intervalToleranceMs;

  function intervalVolume(run, joined, phase, result, index, results) {
    if (!nearDeadline(phase, result)) return result.durationMs;
    if (result.status === 'completed') return phase.durationMs;
    if (!joined || phase.restMs !== undefined || result.status !== 'interrupted') return result.durationMs;

    // The old engine advanced on a late tick and saved the preceding sample as interrupted.
    const next = run.phases[index + 1];
    if (next && (results.get(next.id)?.durationMs > 0 ||
        next.kind === 'transition' && next.durationMs === 0 && results.get(next.id)?.status === 'completed')) {
      return phase.durationMs;
    }
    if (!next && run.status === 'finished' && run.phases.every(item => results.has(item.id))) {
      const rest = run.phases[index - 1], previous = run.phases[index - 2];
      // Final phases have no successor. Require the same old timer signature in the preceding round.
      if (rest?.kind === 'rest' && previous?.kind === 'work' && previous.exerciseId === phase.exerciseId &&
          previous.exerciseIndex === phase.exerciseIndex &&
          previous.restMs === undefined && previous.durationMs === phase.durationMs &&
          [rest, previous].every(item => {
            const evidence = results.get(item.id);
            return evidence.status === 'interrupted' && nearDeadline(item, evidence);
          })) return phase.durationMs;
    }
    return result.durationMs;
  }

  function unanimous(values, fallback = null) {
    const known = new Set(values.filter(value => value !== null));
    return known.size === 1 ? known.values().next().value : known.size ? null : fallback;
  }

  function intervalEstimate(activeMs, restMs, speeds) {
    const totalMs = activeMs + restMs;
    const workDistanceM = speeds ? speeds.workSpeedKmh * activeMs / 3600 : null;
    const restDistanceM = speeds ? speeds.restSpeedKmh * restMs / 3600 : null;
    const distanceM = speeds ? workDistanceM + restDistanceM : null;
    return {activeMs, restMs, totalMs, workDistanceM, restDistanceM, distanceM,
      speed: speeds && totalMs ? distanceM * 3600 / totalMs : null};
  }

  function intervalText(estimate, fmt) {
    const {restMs,totalMs,workDistanceM,restDistanceM,distanceM,speed} = estimate;
    return 'Восстановление ' + fmt(restMs/1000) + ' с · всего ' + fmt(totalMs/1000) + ' с' +
      (distanceM === null ? '' : ' · Оценка без разгона и торможения · работа ' + fmt(workDistanceM) +
        ' м · отдых ' + fmt(restDistanceM) + ' м · всего ' + fmt(distanceM) + ' м' +
        (speed === null ? '' : ' · средняя ' + fmt(speed) + ' км/ч'));
  }

  function* trainingFacts(workout) {
    const base = { workoutId: workout.id, date: workout.date };
    const phases = new Map();
    const measurements = workout.intervalRuns?.length ? intervalMeasurements(workout) : new Map();
    for (const [runIndex, run] of (workout.intervalRuns || []).entries()) {
      const joined = workout.intervalVersion === 1;
      const { works, rests, parts, ambiguous } = intervalProtocol(run, joined);
      const protocol = JSON.stringify(joined ? ['interval', parts] : ['interval-legacy',
        run.phases.filter(phase => phase.kind !== 'transition').map(phase =>
          [phase.kind, phase.exerciseId ?? null, phase.durationMs, phase.round ?? null, phase.circle ?? null])]);
      const byId = new Map(run.phases.map(phase => [phase.id, phase]));
      const phaseIndexes = new Map(run.phases.map((phase, index) => [phase.id, index]));
      const byResult = new Map(run.results.map(result => [result.phaseId, result]));
      let owner;
      const owners = new Map(run.phases.map(phase => {
        if (phase.kind === 'work') owner = phase.exerciseId;
        return [phase.id, phase.exerciseId || (phase.kind === 'rest' ? owner : null)];
      }));
      const results = [...run.results];
      if (workout.intervalVersion === 1 && run.openElapsedMs > 0) {
        const open = { phaseId: run.phaseId, durationMs: run.openElapsedMs, status: 'open' };
        results.push(open);
        byResult.set(open.phaseId, open);
      }
      for (const result of results) {
        const phase = byId.get(result.phaseId);
        if (!phase || !owners.get(phase.id)) continue;
        const work = phase.kind === 'work' ? phase : byId.get(rests.get(phase.id));
        const info = works.get(work?.id);
        const scheduledRestMs = info?.base ?? null;
        const mergedRest = Boolean(phase.kind === 'rest' && info?.merged && scheduledRestMs !== phase.durationMs);
        const link = run.id && work ? intervalMeasurementId(run.id, work.id, '') : null;
        const linkedRecords = (link && measurements.get(intervalKey(link, work.exerciseId))) || [];
        const loadKg = unanimous(linkedRecords.map(({record}) => amount(record.addedWeightKg) ?? amount(record.weightKg)), amount(work?.weightKg));
        const reps = amount(result.reps) ?? unanimous(linkedRecords.map(({record}) => amount(record.reps)));
        const standard = owners.get(phase.id) === 'burpee'
          ? run.id?.startsWith(burpeeStandardPrefix) ? 'burpee-v1' : null : 'interval';
        const status = result.correction?.status ?? result.status;
        const automaticActiveMs = phase.kind === 'work'
          ? intervalVolume(run, joined, phase, result, phaseIndexes.get(phase.id), byResult) : null;
        const calculation = result.correction ? 'manual' :
          automaticActiveMs !== null && automaticActiveMs !== result.durationMs ? 'normalized' : 'measured';
        const fact = { ...base, source: 'interval', sourceId: JSON.stringify([run.id ?? runIndex, phase.id]),
          block: 'anaerobic', exerciseId: owners.get(phase.id), protocol, protocolParts: parts, ambiguous, mergedRest, run, phase, result, scheduledRestMs, loadKg, standard, linkedRecords,
          status, automaticActiveMs, calculation,
          variant: null, profile: null, units: { activeMs: 'ms', weight: 'kg', reps: 'count' },
          values: phase.kind === 'work' ? { activeMs: result.durationMs, rounds: Number(status === 'completed'),
            calculatedActiveMs: result.correction ? result.correction.durationMs ?? result.durationMs : automaticActiveMs,
            ...(reps !== null ? { reps } : {}) } : {} };
        if (fact.exerciseId === 'interval-run' && phase.kind === 'work') {
          fact.mode = 'timer';
          fact.restResult = info.rest && byResult.get(info.rest.id);
          const restMs = fact.restResult?.correction?.durationMs ?? fact.restResult?.durationMs ?? 0;
          fact.estimate = intervalEstimate(fact.values.calculatedActiveMs, restMs, phase.speeds);
        }
        if (link && phase.kind === 'work') phases.set(link, fact);
        yield fact;
      }
    }
    for (const [index, run] of (workout.runningRuns || []).entries()) {
      const segments = [...(run.segments || [])];
      if (run.openElapsedMs > 0 && Number.isFinite(run.speedKmh)) {
        segments.push({ speedKmh: run.speedKmh, durationMs: run.openElapsedMs });
      }
      const active = segments.reduce((sum, segment) => sum + segment.durationMs, 0);
      const distance = segments.reduce((sum, segment) => sum + segment.speedKmh * segment.durationMs / 3600, 0);
      const activeMs = run.corrections?.activeMs ?? (active > 0 ? active : null);
      const distanceM = run.corrections?.distanceM ?? run.correctedDistanceM ?? (active > 0 ? distance : null);
      yield { ...base, source: 'running', sourceId: run.id ?? index, block: 'endurance', exerciseId: 'run',
        mode: 'treadmill', variant: null, profile: null, units: { activeMs: 'ms', distanceM: 'm', speed: 'km/h' }, corrections: run.corrections, incomplete: run.incomplete === true,
        speed: activeMs > 0 && distanceM !== null ? distanceM / activeMs * 3600 : null,
        values: { activeMs, distanceM } };
    }
    for (const section of workout.sections || []) for (const [exerciseIndex, exercise] of section.exercises.entries()) {
      const block = historyBlockId(workout, section.id, exercise) ??
        (section.id === 'strength' ? Hybrid.blockForExercise(exercise.exerciseId) : null);
      for (const [index, record] of exercise.records.entries()) {
        if (!hasResult(record) && !(model.isActual(record) && model.keys.some(key => amount(record[key]) !== null))) continue;
        const prefix = intervalLink(record);
        const interval = prefix && phases.get(prefix);
        const linked = interval?.exerciseId === exercise.exerciseId && interval.block === block ? interval : null;
        const measured = recordFacts(exercise, record);
        const values = { ...measured.values };
        if (linked) {
          delete values.activeMs;
          delete values.rounds;
          delete values.reps;
        }
        const activeMs = values.activeMs, distanceM = values.distanceM;
        yield { ...base, source: 'journal', sourceId: record.id ?? JSON.stringify([section.id, exerciseIndex, index]),
          block, exerciseId: exercise.exerciseId, exerciseEntryId: exercise.id ?? exerciseIndex, exercise, record, linked, ...measured, values,
          missingFields: exercise.recording ? Hybrid.recording.fields(exercise.recording).filter(key => amount(record[key]) === null) : [],
          mode: exercise.exerciseId === 'interval-run' && exercise.recording?.type === 'repetitions' && !linked
            ? 'sprints' : block === 'endurance' ? 'journal:' + (exercise.variant || '') : exercise.variant || null, variant: exercise.variant ?? null, profile: exercise.recording ?? null,
          units: { weight: 'kg', distanceM: 'm', activeMs: 'ms', reps: 'count', speed: 'km/h' },
          speed: activeMs > 0 && distanceM !== null ? distanceM / activeMs * 3600 : null };
      }
    }
  }

  Hybrid.historyFacts = { intervalEstimate, intervalText, onlyUnconfirmedTiming, groupMembers, historyBlockId, historyFacts, lastMeasuredRecord, amount, recordFacts, trainingFacts, intervalMeasurementId, intervalRunId, intervalToleranceMs };
})();
