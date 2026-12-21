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

  function requireActiveGoal(goal, catalog) {
    if (!Hybrid.catalogExerciseIds(goal.block, catalog).includes(goal.exerciseId)) {
      throw Error('Упражнение «' + goal.exerciseId + '» отсутствует в указанном блоке актуального каталога.');
    }
    if (Hybrid.powerReps(goal.exerciseId) && goal.intensity &&
        goal.intensity.basis !== Hybrid.recording.defaults[goal.exerciseId].weight) {
      throw Error('Для подъёмов укажи общий вес, для выходов силой — дополнительный.');
    }
    if (goal.exerciseId === 'press' && goal.intensity && goal.intensity.basis !== 'total') {
      throw Error('Для армейского жима укажи общий вес штанги.');
    }
    if (goal.exerciseId === 'trap-bar-deadlift' && goal.intensity && goal.intensity.basis !== 'total') {
      throw Error('Для тяги трэп-грифа укажи общий вес вместе с грифом.');
    }
  }

  function confirm(state, start, plannedSessions, goals, history, today, uid, at) {
    const current = weekStart(today);
    if (start !== current && start !== shiftDay(current, 7)) {
      throw new Error('План можно подтвердить на текущую или следующую неделю.');
    }
    for (const goal of goals) requireActiveGoal(goal, state.catalog);
    const plans = [...(state.plans ?? [])];
    const index = plans.findIndex(plan => plan.weekStart === start);
    const previous = plans[index];
    const revision = { id: uid(), status: 'approved', plannedSessions, createdAt: at, goals };
    const plan = { id: previous?.id ?? uid(), weekStart: start, revisions: [...(previous?.revisions ?? []), revision] };
    if (previous) plans[index] = plan;
    else plans.push(plan);
    return settings({ plans, ...activate({ ...state, plans }, history, current) });
  }

  const maxPlanBytes = 256 * 1024;
  const {goalKey} = Hybrid.storageModel;
  const exchangeKeys = ['app', 'kind', 'schemaVersion', 'weekStart', 'plannedSessions', 'goals'];

  function validatePlanFile(plan) {
    const {fields, week, integer, list, validateGoal} = Hybrid.storageModel;
    fields(plan, exchangeKeys);
    if (plan.app !== 'hybrid-training' || plan.kind !== 'weekly-plan') throw Error('Выбери JSON недельного плана «Гибрид».');
    if (plan.schemaVersion !== 1) throw Error('Версия JSON недельного плана не поддерживается.');
    week(plan.weekStart);
    integer(plan.plannedSessions);
    list(plan.goals, 1000, (goal) => {
      validateGoal(goal);
      if (!goal.block) throw Error('Для каждой цели укажи блок A–F.');
      requireActiveGoal(goal);
    }, goalKey);
    return plan;
  }

  function parsePlanFile(text) {
    if (new TextEncoder().encode(text).length > maxPlanBytes) throw Error('Размер файла плана превышает 256 КБ.');
    let plan;
    try { plan = JSON.parse(text); } catch { throw Error('Не удалось прочитать JSON плана.'); }
    try { return validatePlanFile(plan); }
    catch (error) {
      throw Error(error.message.replace('Некорректные данные v3:', 'Некорректный JSON недельного плана:'));
    }
  }

  function exportPlan(start, revision) {
    return validatePlanFile({app:'hybrid-training',kind:'weekly-plan',schemaVersion:1,weekStart:start,
      plannedSessions:revision.plannedSessions,goals:revision.goals});
  }

  function exportPlans(plans, exportedAt) {
    Hybrid.storageModel.plans(plans);
    return {app:'hybrid-training',kind:'weekly-plans',schemaVersion:1,exportedAt,plans};
  }

  function removePlan(state, start, id, revisionId) {
    const plan = state.plans?.find(item => item.weekStart === start);
    if (!plan || plan.id !== id || plan.revisions.at(-1)?.id !== revisionId) {
      throw Error('План изменился. Открой актуальную неделю перед удалением.');
    }
    // Frozen references describe historical workload and can be used by other weeks.
    return settings({ plans: state.plans.filter(item => item !== plan) });
  }

  function previewPlan(state, file, today) {
    const plan = validatePlanFile(file);
    const available = new Set(Hybrid.catalogExerciseIds(null, state.catalog));
    const hidden = plan.goals.find(goal => !available.has(goal.exerciseId));
    if (hidden) throw Error('Упражнение «' + hidden.exerciseId + '» скрыто в локальном каталоге.');
    const current = weekStart(today);
    if (plan.weekStart !== current && plan.weekStart !== shiftDay(current,7)) {
      throw Error('Импорт доступен для текущей или следующей недели.');
    }
    return approved(state.plans?.find(item => item.weekStart === plan.weekStart));
  }

  function importPlan(state, file, expectedRevision, history, today, uid, at) {
    const previous = previewPlan(state,file,today);
    if ((previous?.id ?? null) !== expectedRevision) throw Error('План изменился. Открой файл для повторного предпросмотра.');
    // Goal order and JSON key order do not make an identical plan a new revision.
    const contents = goals => goals.map(goal => [goalKey(goal), goal.metric, goal.target,
      Object.entries(goal.intensity ?? {}).sort()]).sort((a,b) => a[0].localeCompare(b[0]));
    if (previous?.plannedSessions === file.plannedSessions &&
        JSON.stringify(contents(previous.goals)) === JSON.stringify(contents(file.goals))) return null;
    return confirm(state,file.weekStart,file.plannedSessions,file.goals,history,today,uid,at);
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

  Hybrid.weeklyStorage = { keys, settings, activeReferences, due, activate, confirm, recoverable,
    maxPlanBytes, parsePlanFile, exportPlan, exportPlans, previewPlan, importPlan, removePlan };
})();
