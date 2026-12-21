'use strict';

(() => {
  const { model, historyFacts, recording } = Hybrid;
  const windowDays = 21;
  const thresholdRatio = 0.8;
  const metrics = {
    successfulAttempts: 'Успешные попытки', reps: 'Повторы', sets: 'Подходы',
    volume: 'Объём, кг', distanceM: 'Дистанция, м', activeMs: 'Работа, с', rounds: 'Круги'
  };

  const metricLabel = ({exerciseId, metric}) => exerciseId === 'interval-run' && metric === 'reps' ? 'Ускорения' : metric === 'successfulAttempts' && Hybrid.powerReps(exerciseId)
    ? 'Успешные повторения' : metrics[metric];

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

  function exerciseBlock(workout, section, exercise) {
    return historyFacts.historyBlockId(workout, section.id, exercise) ??
      (section.id === 'strength' ? Hybrid.blockForExercise(exercise.exerciseId) : null);
  }

  const { amount, trainingFacts } = historyFacts;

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
      for (const { block, exercise, record, weight, olympic, outcome } of trainingFacts(workout)) {
        if (!exercise) continue;
        const { exerciseId } = exercise;
        ids.add(exerciseId);
        if (workout.date >= start) continue;
        const method = block === 'skill' && olympic ? 'attempt' : ['lower', 'upper'].includes(block) ? 'strength' : null;
        if (!(weight > 0) || !method || (olympic ? !outcome.successful : outcome.failed > 0 && !outcome.successful) || method === 'strength' && !(amount(record.reps) >= 3)) continue;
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

  function qualified(fact, references) {
    const { block, exerciseId, weight, body, olympic } = fact;
    if (body || !(block === 'skill' && olympic || ['lower', 'upper'].includes(block))) return true;
    const threshold = references.get(exerciseId)?.thresholdWeightKg;
    return !Number.isFinite(threshold) || weight === null ? null : weight >= threshold;
  }

  function workoutLoads(workout, references) {
    const loads = [];
    const groupLoads = new Map();
    for (const fact of trainingFacts(workout)) {
      const { block, exerciseId, exercise, record, values } = fact;
      const working = qualified(fact, references) === true;
      const load = { ...fact, block, exerciseId, values: { ...values }, working };
      if (fact.source === 'interval' && values.calculatedActiveMs !== undefined) {
        load.values.activeMs = values.calculatedActiveMs;
      }
      loads.push(load);
      if (exercise?.groupId) {
        const key = JSON.stringify([exercise.groupId, exerciseId]);
        if (!groupLoads.has(key)) groupLoads.set(key, []);
        groupLoads.get(key).push({ load, round: record.circuitRound });
      }
    }
    for (const group of workout.groups || []) {
      const result = group.result && !group.result.pending ? amount(group.result.rounds) ?? 0 : 0;
      const counted = (group.roundResults || []).filter(record => !record.pending && (record.marked || model.keys.some(key => amount(record[key]) !== null))).length;
      const confirmed = Math.max(amount(group.rounds) ?? 0, result, counted);
      const seen = new Set();
      for (const { section, exercise } of historyFacts.groupMembers(workout, group)) {
        const { exerciseId } = exercise;
        if (seen.has(exerciseId)) continue;
        seen.add(exerciseId);
        const members = groupLoads.get(JSON.stringify([group.id, exerciseId])) ?? [];
        const block = exerciseBlock(workout, section, exercise);
        const rounds = items => new Set(items.map(item => item.round).filter(Boolean)).size;
        const explicit = items => items.reduce((sum, item) => sum + (item.load.values.rounds ?? 0), 0);
        for (const { load } of members) if (confirmed || rounds(members)) {
          if (load.values.rounds === null) delete load.values.rounds;
        }
        const totalExtra = Math.max(0, Math.max(confirmed, rounds(members)) - explicit(members));
        if (totalExtra) loads.push({ block, exerciseId, working: true, values: { rounds: totalExtra } });
      }
    }
    return loads;
  }

  function intensityBand(goal, item) {
    const target = goal.intensity;
    if (goal.block === 'anaerobic') {
      if (item.source !== 'interval' || item.phase.kind !== 'work') return 'unknown';
      if (item.phase.durationMs !== target.workMs ||
          item.scheduledRestMs !== null && item.scheduledRestMs !== target.restMs) return 'different';
      if (item.scheduledRestMs === null) return 'unknown';
      if (target.workSpeedKmh !== undefined) {
        const speeds = item.phase.speeds;
        if (!speeds) return 'unknown';
        if (speeds.workSpeedKmh !== target.workSpeedKmh || speeds.restSpeedKmh !== target.restSpeedKmh) return 'different';
      }
      return 'exact';
    }
    let actual;
    if (goal.block === 'endurance') actual = item.speed;
    else if (target.basis === 'total') actual = item.weight;
    else if (target.basis === 'implement') {
      if (item.basis?.startsWith('implement:') || item.basis === 'perImplement' || item.basis === 'perHand') actual = item.rawWeight;
      else if (item.implements === 1) actual = item.weight;
    } else if (item.bodyweightMode === 'self') actual = 0;
    else if (item.bodyweightMode === 'weighted') actual = item.rawWeight;
    const expected = target.speedKmh ?? target.weightKg;
    return !Number.isFinite(actual) ? 'unknown' : actual < expected ? 'below' : actual > expected ? 'above' : 'exact';
  }

  function execution(goal, items) {
    const matching = items.filter(item => Object.hasOwn(item.values, goal.metric));
    const known = matching.filter(item => item.values[goal.metric] != null);
    const total = known.length ? known.reduce((sum, item) => sum + item.values[goal.metric], 0) : items.length ? null : 0;
    const incomplete = matching.length > known.length || total === null;
    const row = total === null || incomplete && !goal.block
      ? { target: goal.target, fact: null, remaining: null, percent: null, delta: null, excess: null }
      : progress(goal.target, total);
    let intensityVolumes, onTarget, distribution;
    if (goal.intensity) {
      intensityVolumes = goal.block === 'anaerobic' ? { exact: 0, different: 0, unknown: 0 } : { below: 0, exact: 0, above: 0, unknown: 0 };
      for (const item of known) intensityVolumes[intensityBand(goal, item)] += item.values[goal.metric];
      onTarget = total === null ? null : progress(goal.target, intensityVolumes.exact + (intensityVolumes.above ?? 0));
      distribution = total > 0 ? Object.fromEntries(Object.entries(intensityVolumes).map(([band, value]) => [band, value / total * 100])) : null;
    }
    const attempts = goal.block === 'skill' && items.some(item => item.olympic && item.outcome?.successful + item.outcome?.failed > 0)
      ? items.reduce((sum, item) => sum + (item.olympic ? item.outcome?.failed ?? 0 : 0), 0) : null;
    const measured = goal.block === 'anaerobic' && goal.metric === 'activeMs' && known.length
      ? { measuredActiveMs: known.reduce((sum, item) => sum +
        (item.source === 'interval' ? item.result.durationMs : item.values.activeMs), 0) } : {};
    return { ...row, total, incomplete, intensityVolumes, distribution, onTarget, failedAttempts: attempts, ...measured };
  }

  function progress(target, fact) {
    return { target, fact, remaining: Math.max(0, target - fact), excess: Math.max(0, fact - target), percent: target > 0 ? fact / target * 100 : null, delta: fact - target };
  }

  const approved = plan => plan?.revisions.findLast(revision => revision.status === 'approved');
  const completionVolume = goal => goal.intensity ? goal.onTarget : goal;

  function completedGoals(goals) {
    const complete = goals.filter(goal => {
      const volume = completionVolume(goal);
      return volume?.fact != null && volume.fact >= volume.target;
    }).length;
    return progress(goals.length, complete);
  }

  function summarize(start, revision, history, frozen, draft) {
    const end = shiftDay(start, 7);
    const workouts = history.filter(workout => workout.date >= start && workout.date < end);
    const references = new Map(frozen.filter(ref => ref.weekStart === start).map(ref => [ref.exerciseId, ref]));
    const relevantDraft = draft?.date >= start && draft.date < end;
    const sources = relevantDraft ? [...workouts.filter(workout => workout.id !== draft.id), draft] : workouts;
    const loads = sources.flatMap(workout => workoutLoads(workout, references));
    const sessions = progress(revision.plannedSessions,
      workouts.filter(workout => !historyFacts.onlyUnconfirmedTiming(workout)).length);
    const groups = new Map(), assigned = new Map();
    for (const goal of revision.goals) {
      const key = JSON.stringify([goal.exerciseId, goal.block, goal.mode, goal.metric]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(goal);
      assigned.set(goal, []);
    }
    for (const group of groups.values()) {
      // Prefer a speed-specific protocol, then the highest qualifying weight.
      const priority = goal => goal.intensity?.workSpeedKmh !== undefined ? 1 :
        goal.intensity?.weightKg ?? (goal.intensity ? 0 : -1);
      group.sort((a,b) => priority(b) - priority(a));
      const first = group[0];
      for (const item of loads) {
        if (item.exerciseId !== first.exerciseId || first.block && item.block !== first.block ||
            first.mode && item.mode !== first.mode ||
            item.exerciseId === 'interval-run' && item.mode === 'sprints' && !first.mode) continue;
        const owner = group.length === 1 ? first : group.find(goal => {
          if (!goal.intensity) return true;
          if (goal.intensity.basis === 'added' && goal.intensity.weightKg === 0)
            return item.bodyweightMode === 'self' && !(item.rawWeight > 0);
          return ['exact','above'].includes(intensityBand(goal,item));
        });
        if (owner) assigned.get(owner).push(item);
      }
    }
    const goals = revision.goals.map(goal => {
      const items = assigned.get(goal);
      const row = execution(goal, items);
      return {
        ...goal, ...row, reference: references.get(goal.exerciseId),
        perSession: sessions.remaining > 0 && row.remaining !== null ? row.remaining / sessions.remaining : null,
        blocks: [...new Set(items.map(item => item.block).filter(Boolean))]
      };
    });
    const workingVolume = loads.reduce((sum, item) => sum + (item.working ? item.values.volume ?? 0 : 0), 0);
    return { sessions, goals, workingVolume };
  }

  function compare(start, plan, history, references) {
    const approvedRevisions = plan?.revisions.filter(revision => revision.status === 'approved') ?? [];
    const first = approvedRevisions[0], latest = approvedRevisions.at(-1);
    if (!first || first === latest) return null;
    return { original: summarize(start, first, history, references), current: summarize(start, latest, history, references) };
  }

  Hybrid.weeklyPlan = { compare, metrics, metricLabel, shiftDay, weekStart, approved, freezeReferences, summarize, qualified,
    completionVolume, completedGoals, windowDays, thresholdRatio };
})();
