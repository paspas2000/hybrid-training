'use strict';

(() => {
  const { model, historyFacts, recording } = Hybrid;
  const windowDays = 21;
  const thresholdRatio = 0.8;
  const metrics = {
    successfulAttempts: 'Успешные попытки', reps: 'Повторы', sets: 'Подходы',
    volume: 'Объём, кг', distanceM: 'Дистанция, м', activeMs: 'Работа, мин', rounds: 'Круги'
  };

  function shiftDay(day, offset) {
    // ISO dates are local calendar labels. UTC arithmetic avoids DST changing the day count.
    const date = new Date(day + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  function weekStart(day = model.today()) {
    const weekday = new Date(day + 'T12:00:00Z').getUTCDay();
    return shiftDay(day, -((weekday + 6) % 7));
  }

  function amount(value) {
    if (typeof value === 'string') {
      if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) return null;
      value = Number(value.replace(',', '.'));
    }
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  function bodyweight(exercise, record) {
    return !!record.bodyweightMode || exercise.recording?.type === 'bodyweight' ||
      exercise.recording?.weight === 'added' || Hybrid.bodyweightIds.includes(exercise.exerciseId);
  }

  function referenceWeight(exercise, record) {
    const profile = exercise.recording;
    const weight = amount(record.weightKg);
    if (bodyweight(exercise, record) || weight === null) return null;
    if (record.weightBasis === 'total') return weight;
    if (profile?.weight === 'implement') return weight * profile.implements;
    if (profile && profile.weight !== 'total' || record.weightBasis) return null;
    return weight;
  }

  function measured(record) {
    return !record.pending && (record.marked === true ||
      Number(record.attempts?.successful) > 0 || Number(record.attempts?.failed) > 0 ||
      model.keys.some(key => amount(record[key]) !== null));
  }

  function* entries(workout) {
    for (const section of workout.sections) {
      for (const exercise of section.exercises) {
        const block = exerciseBlock(workout, section, exercise);
        for (const record of exercise.records) {
          if (measured(record)) yield { block, exercise, record };
        }
      }
    }
  }

  function exerciseBlock(workout, section, exercise) {
    return historyFacts.historyBlockId(workout, section.id, exercise) ??
      (section.id === 'strength' ? Hybrid.blockForExercise(exercise.exerciseId) : null);
  }

  function olympic(exercise) {
    return Hybrid.attemptExerciseIds.includes(exercise.exerciseId) ||
      Object.hasOwn(Hybrid.exerciseProfiles, exercise.exerciseId) &&
      Hybrid.exerciseProfiles[exercise.exerciseId].direction === 'olympic';
  }

  function rule(block, exercise) {
    if (block === 'skill' && olympic(exercise)) return 'attempt';
    if (block === 'lower' || block === 'upper') return 'strength';
    return null;
  }

  function outcome(exercise, record) {
    const standard = model.attemptOutcome(exercise, record);
    if (!olympic(exercise) || Hybrid.attemptExerciseIds.includes(exercise.exerciseId) ||
        standard.successful || standard.failed) return standard;
    return amount(record.reps) > 0 ? { successful: model.setCount(record), failed: 0 } : standard;
  }

  function isSuccessful(exercise, record) {
    const result = outcome(exercise, record);
    return result.successful > 0 || !olympic(exercise) && !result.failed;
  }

  function stronger(previous, candidate) {
    if (!previous || candidate.referenceWeightKg > previous.referenceWeightKg) return candidate;
    if (candidate.referenceWeightKg < previous.referenceWeightKg) return previous;
    const sourceKey = ref => JSON.stringify([ref.sourceDate, ref.sourceWorkoutId, ref.sourceRecordId]);
    return sourceKey(candidate) > sourceKey(previous) ? candidate : previous;
  }

  function freezeReferences(start, history, previous, exerciseIds) {
    const from = shiftDay(start, -windowDays);
    const candidates = new Map(), stale = new Map(), lastDay = new Map();
    const ids = new Set(exerciseIds);
    for (const workout of history) {
      for (const { block, exercise, record } of entries(workout)) {
        const { exerciseId } = exercise;
        ids.add(exerciseId);
        if (workout.date >= start) continue;
        const method = rule(block, exercise);
        const weight = referenceWeight(exercise, record);
        if (!(weight > 0) || !method || !isSuccessful(exercise, record) || method === 'strength' && !(amount(record.reps) >= 3)) continue;
        const candidate = {
          sourceDate: workout.date, sourceWorkoutId: workout.id, sourceRecordId: record.id,
          referenceWeightKg: weight, thresholdRatio, thresholdWeightKg: weight * thresholdRatio
        };
        if (workout.date >= from) {
          candidates.set(exerciseId, stronger(candidates.get(exerciseId), candidate));
        } else if (workout.date >= (lastDay.get(exerciseId)?.sourceDate ?? '')) {
          const earlier = lastDay.get(exerciseId);
          lastDay.set(exerciseId, earlier?.sourceDate === workout.date ? stronger(earlier, candidate) : candidate);
        }
      }
    }
    for (const ref of previous) {
      if (ref.weekStart >= start || ref.sourceKind === 'none') continue;
      const earlier = stale.get(ref.exerciseId);
      if (!earlier || ref.weekStart > earlier.weekStart) stale.set(ref.exerciseId, ref);
    }
    return [...ids].sort().map(exerciseId => {
      const base = { weekStart: start, exerciseId, algorithmVersion: 1, windowDays };
      const recent = candidates.get(exerciseId);
      if (recent) return { ...base, ...recent, sourceKind: 'recent' };
      const saved = stale.get(exerciseId), last = lastDay.get(exerciseId);
      // A later qualifying record can supersede an old snapshot only if it was
      // recorded in a subsequent training week. Earlier records were already eligible.
      const fallback = !saved || last?.sourceDate >= saved.weekStart ? last : saved;
      if (!fallback) return { ...base, sourceKind: 'none' };
      const { sourceDate, sourceWorkoutId, sourceRecordId, referenceWeightKg } = fallback;
      return {
        ...base, sourceKind: 'stale', sourceDate, sourceWorkoutId, sourceRecordId,
        referenceWeightKg, thresholdRatio, thresholdWeightKg: referenceWeightKg * thresholdRatio
      };
    });
  }

  function recordMetrics(exercise, record, weight) {
    const count = model.setCount(record);
    const result = outcome(exercise, record);
    const repsPerSet = amount(record.reps);
    const attempts = olympic(exercise) || result.successful > 0;
    const successfulSets = attempts ? result.successful : repsPerSet === 0 ? 0 : count;
    const reps = (repsPerSet ?? 0) * successfulSets;
    return {
      successfulAttempts: result.successful, reps, sets: successfulSets,
      volume: (weight ?? amount(record.addedWeightKg) ?? 0) * reps,
      distanceM: (amount(record.distanceM) ?? 0) * count,
      activeMs: (amount(record.durationSec) ?? 0) * 1000 * count,
      rounds: (amount(record.rounds) ?? 0) * count
    };
  }

  function timerLoads(workout) {
    const loads = [];
    for (const run of workout.intervalRuns || []) {
      const phases = new Map(run.phases.map(phase => [phase.id, phase]));
      const addPhase = (id, durationMs) => {
        const phase = phases.get(id);
        if (phase?.kind === 'work' && durationMs > 0) loads.push({
          block: 'anaerobic', exerciseId: phase.exerciseId, working: true, values: { activeMs: durationMs }
        });
      };
      for (const result of run.results) addPhase(result.phaseId, result.durationMs);
      if (workout.intervalVersion === 1) addPhase(run.phaseId, run.openElapsedMs);
    }
    for (const run of workout.runningRuns || []) {
      const segments = run.openElapsedMs
        ? [...run.segments, { speedKmh: run.speedKmh, durationMs: run.openElapsedMs }]
        : run.segments;
      const calculated = segments.reduce((total, segment) => ({
        activeMs: total.activeMs + segment.durationMs,
        distanceM: total.distanceM + segment.speedKmh * (segment.durationMs / 3600)
      }), { activeMs: 0, distanceM: 0 });
      if (calculated.activeMs > 0) loads.push({ block: 'endurance', exerciseId: 'run', working: true, values: calculated });
    }
    return loads;
  }

  function workoutLoads(workout, references) {
    const loads = timerLoads(workout);
    const groupLoads = new Map();
    for (const { block, exercise, record } of entries(workout)) {
      if (!isSuccessful(exercise, record)) continue;
      const weight = referenceWeight(exercise, record);
      const { exerciseId } = exercise;
      const ref = references.get(exerciseId);
      const threshold = ref?.thresholdWeightKg;
      const working = !rule(block, exercise) || bodyweight(exercise, record) || threshold === undefined ||
        weight !== null && (weight >= threshold || threshold - weight <= Number.EPSILON * weight);
      const values = recordMetrics(exercise, record, weight);
      const load = { block, exerciseId, values, working };
      loads.push(load);
      if (exercise.groupId) {
        const key = JSON.stringify([exercise.groupId, exerciseId]);
        if (!groupLoads.has(key)) groupLoads.set(key, []);
        groupLoads.get(key).push({ load, round: record.circuitRound });
      }
    }
    for (const group of workout.groups || []) {
      const result = group.result && measured(group.result) ? amount(group.result.rounds) ?? 0 : 0;
      const counted = (group.roundResults || []).filter(measured).length;
      const confirmed = Math.max(amount(group.rounds) ?? 0, result, counted);
      const seen = new Set();
      for (const { section, exercise } of historyFacts.groupMembers(workout, group)) {
        const { exerciseId } = exercise;
        if (seen.has(exerciseId)) continue;
        seen.add(exerciseId);
        const members = groupLoads.get(JSON.stringify([group.id, exerciseId])) ?? [];
        const block = exerciseBlock(workout, section, exercise);
        const rounds = items => new Set(items.map(item => item.round).filter(Boolean)).size;
        const explicit = items => items.reduce((sum, item) => sum + item.load.values.rounds, 0);
        const workingMembers = members.filter(item => item.load.working);
        const unrestricted = !rule(block, exercise) || bodyweight(exercise, {}) ||
          references.get(exerciseId)?.thresholdWeightKg === undefined;
        const totalExtra = Math.max(0, Math.max(confirmed, rounds(members)) - explicit(members));
        const workingExtra = Math.min(totalExtra, unrestricted ? totalExtra :
          Math.max(0, rounds(workingMembers) - explicit(workingMembers)));
        if (workingExtra) loads.push({ block, exerciseId, working: true, values: { rounds: workingExtra } });
        if (totalExtra > workingExtra) loads.push({
          block, exerciseId, working: false, values: { rounds: totalExtra - workingExtra }
        });
      }
    }
    return loads;
  }

  function progress(target, fact) {
    return { target, fact, remaining: Math.max(0, target - fact), percent: target > 0 ? fact / target * 100 : null, delta: fact - target };
  }

  const approved = plan => plan?.revisions.findLast(revision => revision.status === 'approved');

  function summarize(start, revision, history, frozen, draft) {
    const end = shiftDay(start, 7);
    const workouts = history.filter(workout => workout.date >= start && workout.date < end);
    const references = new Map(frozen.filter(ref => ref.weekStart === start).map(ref => [ref.exerciseId, ref]));
    const relevantDraft = draft?.date >= start && draft.date < end;
    const sources = relevantDraft ? [...workouts.filter(workout => workout.id !== draft.id), draft] : workouts;
    const loads = sources.flatMap(workout => workoutLoads(workout, references));
    const sessions = progress(revision.plannedSessions,
      workouts.filter(workout => !historyFacts.onlyUnconfirmedTiming(workout)).length);
    const goals = revision.goals.map(goal => {
      const items = loads.filter(load => load.exerciseId === goal.exerciseId);
      const fact = items.reduce((total, item) => total + (item.working ? item.values[goal.metric] ?? 0 : 0), 0);
      const total = items.reduce((sum, item) => sum + (item.values[goal.metric] ?? 0), 0);
      const row = progress(goal.target, fact);
      return {
        ...goal, ...row, total, reference: references.get(goal.exerciseId),
        perSession: sessions.remaining > 0 ? row.remaining / sessions.remaining : null,
        blocks: [...new Set(items.map(item => item.block).filter(Boolean))]
      };
    });
    const workingVolume = loads.reduce((sum, item) => sum + (item.working ? item.values.volume ?? 0 : 0), 0);
    return { sessions, goals, workingVolume };
  }

  Hybrid.weeklyPlan = { metrics, shiftDay, weekStart, approved, freezeReferences, summarize };
})();
