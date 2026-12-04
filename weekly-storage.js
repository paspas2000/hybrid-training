'use strict';

(() => {
  const { approved, freezeReferences, shiftDay, weekStart } = Hybrid.weeklyPlan;
  const keys = ['plans', 'references', 'preferences'];

  function settings(value) {
    const data = Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
    for (const [key, entry] of Object.entries(data)) Hybrid.storageModel[key](entry);
    return data;
  }

  // Full backups preserve older reference formats. Only understood, consistent
  // references can qualify work in the current planning algorithm.
  function activeReferences(references = []) {
    return references.flatMap(reference => {
      if (reference.algorithmVersion !== 1 || reference.windowDays !== 21) return [];
      if (reference.sourceKind === 'none') return [reference];
      const date = new Date(reference.sourceDate + 'T12:00:00Z');
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== reference.sourceDate) return [];
      const age = (Date.parse(reference.weekStart + 'T12:00:00Z') - date.getTime()) / 86400000;
      const threshold = reference.referenceWeightKg * 0.8;
      if (!(age > 0) || reference.sourceKind === 'recent' && age > 21 ||
          !(threshold > 0) || reference.thresholdRatio !== 0.8 ||
          Math.abs(reference.thresholdWeightKg - threshold) > Number.EPSILON * threshold) return [];
      return [{ ...reference, thresholdWeightKg: threshold }];
    });
  }

  function due(plans = [], references = [], current) {
    const initialized = new Set(references.map(reference => reference.weekStart));
    return plans.filter(plan => plan.weekStart <= current && approved(plan) && !initialized.has(plan.weekStart))
      .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  }

  function activate(state, history, current) {
    const plans = due(state.plans, state.references, current);
    if (!plans.length) return null;
    const references = [...(state.references ?? [])];
    for (const plan of plans) {
      // The fallback entry also marks a frozen week when there is no eligible prior load.
      const previous = activeReferences(references);
      const exerciseIds = new Set(['deadlift', ...approved(plan).goals.map(goal => goal.exerciseId)]);
      for (const reference of previous) {
        if (reference.weekStart < plan.weekStart && reference.sourceKind !== 'none') exerciseIds.add(reference.exerciseId);
      }
      const frozen = freezeReferences(plan.weekStart, history, previous, exerciseIds);
      const meaningful = frozen.filter(ref => ref.sourceKind !== 'none');
      references.push(...(meaningful.length ? meaningful : frozen.filter(ref => ref.exerciseId === 'deadlift')));
    }
    return { references };
  }

  function confirm(state, start, plannedSessions, goals, history, today, uid, at) {
    const current = weekStart(today);
    if (start !== current && start !== shiftDay(current, 7)) {
      throw new Error('План можно подтвердить на текущую или следующую неделю.');
    }
    const plans = [...(state.plans ?? [])];
    const index = plans.findIndex(plan => plan.weekStart === start);
    const previous = plans[index];
    const revision = { id: uid(), status: 'approved', plannedSessions, createdAt: at, goals };
    const plan = { id: previous?.id ?? uid(), weekStart: start, revisions: [...(previous?.revisions ?? []), revision] };
    if (previous) plans[index] = plan;
    else plans.push(plan);
    return settings({ plans, ...activate({ ...state, plans }, history, current) });
  }

  function recoverable(state, archive, current) {
    const next = shiftDay(current, 7);
    return (archive.plans ?? []).flatMap(plan => {
      if (plan.weekStart !== current && plan.weekStart !== next) return [];
      const revision = approved(plan);
      const stored = state.plans?.find(entry => entry.weekStart === plan.weekStart);
      return revision && !stored?.revisions.some(entry => entry.id === revision.id) ? [{ plan, revision }] : [];
    });
  }

  Hybrid.weeklyStorage = { keys, settings, activeReferences, due, activate, confirm, recoverable };
})();
