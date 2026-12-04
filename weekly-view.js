'use strict';

(() => {
  const { approved, metrics, shiftDay, summarize, weekStart } = Hybrid.weeklyPlan;
  const { activeReferences } = Hybrid.weeklyStorage;
  const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const calendar = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const editionDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  const number = (value, metric) => value === null ? '—' : decimal.format(metric === 'activeMs' ? value / 60000 : value);
  const title = start => {
    const end = shiftDay(start, 6);
    const date = value => calendar.format(new Date(value + 'T12:00:00Z'));
    const firstYear = start.slice(0, 4), lastYear = end.slice(0, 4);
    return date(start) + (firstYear !== lastYear ? ' ' + firstYear : '') + ' — ' + date(end) + ' ' + lastYear;
  };

  function create(root, hint, { read, exercises, confirm, setCollapsed, el, btn }) {
    const $ = selector => root.querySelector(selector);
    const currentBtn = $('#weekly-current'), nextBtn = $('#weekly-next');
    const historySelect = $('#weekly-history'), revisionsSelect = $('#weekly-revisions');
    const form = $('#weekly-form'), sessions = $('#weekly-sessions'), goalList = $('#weekly-goals-input');
    const add = $('#weekly-add'), copy = $('#weekly-copy'), confirmBtn = $('#weekly-confirm');
    const message = $('#weekly-message'), report = $('#weekly-report');
    const hintButton = hint.querySelector('button'), hintBody = hint.querySelector('#weekly-hint-body');
    let selected, currentWeek, revisionId, editorWeek, saving = false, hintSaving = false, lastBlock;
    let lookup = new Map(), editorRevision, loadExercises;

    function weekNavigation(start) {
      selected = start;
      revisionId = null;
      editorWeek = null;
      message.textContent = '';
      render();
    }

    function addGoal(goal = {}) {
      const row = el('div', '', 'weekly-goal-input');
      const exercise = document.createElement('select');
      exercise.required = true;
      exercise.add(new Option('Выбери упражнение', ''));
      for (const [id, entry] of lookup) exercise.add(new Option(entry.name, id));
      if (goal.exerciseId && !lookup.has(goal.exerciseId)) exercise.add(new Option(goal.exerciseId, goal.exerciseId));
      exercise.value = goal.exerciseId ?? '';
      const metric = document.createElement('select');
      for (const [id, label] of Object.entries(metrics)) metric.add(new Option(label, id));
      metric.value = goal.metric ?? 'reps';
      exercise.onchange = () => {
        const profile = lookup.get(exercise.value);
        metric.value = Hybrid.attemptExerciseIds.includes(exercise.value) ? 'successfulAttempts' :
          profile?.sectionId === 'endurance' ? 'distanceM' : 'reps';
        for (const node of goalList.querySelectorAll('select[required]')) node.setCustomValidity('');
      };
      const target = document.createElement('input');
      target.type = 'number';
      target.step = 'any';
      target.min = '0.000001';
      target.required = true;
      target.inputMode = 'decimal';
      target.value = goal.target === undefined ? '' : String(goal.metric === 'activeMs' ? goal.target / 60000 : goal.target);
      const labelled = (label, input) => {
        const field = el('label', label);
        field.append(input);
        return field;
      };
      const remove = btn('×', () => {
        const neighbor = row.previousElementSibling?.querySelector('select') || add;
        row.remove();
        for (const node of goalList.querySelectorAll('select[required]')) node.setCustomValidity('');
        neighbor.focus();
      }, 'icon-button', 'Удалить цель');
      row.append(labelled('Упражнение', exercise), labelled('Показатель', metric), labelled('Цель', target), remove);
      row.goal = { exercise, metric, target, original: goal };
      goalList.append(row);
      return exercise;
    }

    function fillEditor(revision) {
      sessions.value = revision?.plannedSessions ?? '';
      goalList.replaceChildren();
      for (const goal of revision?.goals ?? []) addGoal(goal);
    }

    function values(row) {
      const { exercise, metric, target, original } = row.goal;
      const goal = {
        exerciseId: exercise.value, metric: metric.value,
        target: metric.value === 'activeMs' ? target.valueAsNumber * 60000 : target.valueAsNumber
      };
      if (original.exerciseId === goal.exerciseId && original.metric === goal.metric && original.guidance) {
        goal.guidance = original.guidance;
      }
      return goal;
    }

    function tiles(row, metric) {
      const box = el('dl', '', 'weekly-metrics');
      const delta = row.delta > 0 ? '+' + number(row.delta, metric) : number(row.delta, metric);
      const values = [['План', number(row.target, metric)], ['Факт', number(row.fact, metric)],
        ['Остаток', number(row.remaining, metric)], ['Выполнение', row.percent === null ? '—' : number(row.percent) + '%'],
        ['Отклонение', delta]];
      for (const [label, value] of values) {
        const tile = el('div');
        tile.append(el('dt', label), el('dd', value));
        box.append(tile);
      }
      return box;
    }

    function referenceText(reference) {
      if (!reference?.thresholdWeightKg) return '';
      return 'Порог 21/80 · ' + number(reference.thresholdWeightKg) + ' кг суммарно' +
        (reference.sourceKind === 'stale' ? ' · устаревшая опора' : '');
    }

    function renderReport(state, revision) {
      report.replaceChildren();
      if (!revision) {
        report.append(el('p', state.available ? 'План на эту неделю ещё не подтверждён.' :
          'План доступен после обновления хранилища во вкладке «Данные».', 'muted'));
        return;
      }
      const result = summarize(selected, revision, state.history, activeReferences(state.references), state.draft);
      const summary = el('article', '', 'workout-surface weekly-summary');
      summary.append(el('h2', 'Тренировки'), tiles(result.sessions),
        el('p', 'Рабочий объём · ' + number(result.workingVolume) + ' кг', 'weekly-detail'));
      report.append(summary);
      if (!result.goals.length) return;
      const goals = el('section', '', 'weekly-goals');
      goals.append(el('h2', 'Цели по упражнениям'));
      for (const goal of result.goals) {
        const line = el('article', '', 'weekly-goal');
        line.append(el('h3', lookup.get(goal.exerciseId)?.name ?? goal.exerciseId),
          el('p', metrics[goal.metric], 'weekly-detail'), tiles(goal, goal.metric));
        const notes = [];
        if (goal.total !== goal.fact) notes.push('Полный факт · ' + number(goal.total, goal.metric));
        if (goal.perSession > 0) notes.push('На оставшуюся тренировку · ' + number(goal.perSession, goal.metric));
        const threshold = referenceText(goal.reference);
        if (threshold) notes.push(threshold);
        if (notes.length) line.append(el('p', notes.join('  /  '), 'weekly-detail'));
        goals.append(line);
      }
      report.append(goals);
    }

    function render() {
      const state = read();
      const current = weekStart();
      if (!selected || selected === currentWeek && current !== currentWeek) {
        selected = current;
        revisionId = null;
        editorWeek = null;
      }
      currentWeek = current;
      const next = shiftDay(current, 7);
      const plans = state.plans ?? [];
      const plan = plans.find(item => item.weekStart === selected);
      const revisions = (plan?.revisions ?? []).filter(item => item.status === 'approved');
      const latest = approved(plan);
      const revision = revisions.find(item => item.id === revisionId) ?? latest;
      const canEdit = state.available && (selected === current || selected === next) && revision === latest;
      if (loadExercises !== state.catalog) {
        lookup = new Map(exercises().map(exercise => [exercise.id, exercise]));
        loadExercises = state.catalog;
      }
      $('#weekly-period').textContent = title(selected);
      currentBtn.setAttribute('aria-pressed', String(selected === current));
      nextBtn.setAttribute('aria-pressed', String(selected === next));
      historySelect.replaceChildren(new Option('Выбери неделю', ''));
      for (const item of [...plans].sort((a, b) => b.weekStart.localeCompare(a.weekStart))) {
        if (approved(item)) historySelect.add(new Option(title(item.weekStart), item.weekStart));
      }
      historySelect.value = plan ? selected : '';
      historySelect.disabled = historySelect.options.length === 1;
      revisionsSelect.parentElement.hidden = revisions.length < 2;
      if (revisions.length > 1) {
        revisionsSelect.replaceChildren(...revisions.map((item, index) =>
          new Option('Редакция ' + (index + 1) + ' · ' + editionDate.format(new Date(item.createdAt)), item.id)).reverse());
        revisionsSelect.value = revision.id;
      }
      renderReport(state, revision);
      form.hidden = !canEdit;
      if (!canEdit) return;
      if (editorWeek !== selected || editorRevision !== latest?.id) {
        editorWeek = selected;
        editorRevision = latest?.id;
        fillEditor(latest);
      }
      const previous = [...plans].filter(item => item.weekStart < selected && approved(item))
        .sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
      copy.hidden = !previous;
      copy.onclick = () => {
        fillEditor(approved(previous));
        message.textContent = 'Цели перенесены в форму. Проверь их перед подтверждением.';
        sessions.focus();
      };
    }

    function renderHint(block) {
      lastBlock = block;
      const state = read(), start = state.draft?.date && weekStart(state.draft.date);
      const revision = start && approved(state.plans?.find(item => item.weekStart === start));
      hint.hidden = !block || !revision;
      if (hint.hidden) return;
      if (loadExercises !== state.catalog) {
        lookup = new Map(exercises().map(exercise => [exercise.id, exercise]));
        loadExercises = state.catalog;
      }
      const result = summarize(start, revision, state.history, activeReferences(state.references), state.draft);
      const collapsed = state.preferences?.collapsedHint === true;
      hintButton.setAttribute('aria-expanded', String(!collapsed));
      hintBody.hidden = collapsed;
      hintBody.replaceChildren(el('p', 'Тренировки · ' + counts(result.sessions)));
      for (const goal of result.goals) {
        const def = lookup.get(goal.exerciseId);
        if (!goal.blocks.includes(block) && def?.sectionId !== block) continue;
        const text = (def?.name ?? goal.exerciseId) + ' · ' + metrics[goal.metric].toLocaleLowerCase('ru') +
          ' · ' + counts(goal, goal.metric);
        hintBody.append(el('p', text));
      }
    }

    function counts(row, metric) {
      return [row.target, row.fact, row.remaining].map(value => number(value, metric)).join(' / ') + ' (план / факт / остаток)';
    }

    currentBtn.onclick = () => weekNavigation(weekStart());
    nextBtn.onclick = () => weekNavigation(shiftDay(weekStart(), 7));
    historySelect.onchange = () => { if (historySelect.value) weekNavigation(historySelect.value); };
    revisionsSelect.onchange = () => {
      revisionId = revisionsSelect.value;
      render();
      revisionsSelect.focus();
    };
    add.onclick = () => addGoal().focus();
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !read().available || form.hidden) return;
      const rows = [...goalList.children], goals = rows.map(values);
      const seen = new Set();
      for (const [index, goal] of goals.entries()) {
        if (seen.has(goal.exerciseId)) {
          const field = rows[index].goal.exercise;
          field.setCustomValidity('Для упражнения уже есть цель.');
          field.reportValidity();
          return;
        }
        seen.add(goal.exerciseId);
      }
      saving = confirmBtn.disabled = true;
      message.textContent = '';
      try {
        const result = await confirm(selected, sessions.valueAsNumber, goals);
        if (result.saved) render();
        message.textContent = result.error ?? (result.saved ? 'План подтверждён.' : '');
      } catch (error) {
        message.textContent = error.message;
      } finally {
        saving = confirmBtn.disabled = false;
      }
    };
    hintButton.onclick = async () => {
      if (hintSaving || !read().available) return;
      hintSaving = true;
      try {
        await setCollapsed(hintButton.getAttribute('aria-expanded') === 'true');
        renderHint(lastBlock);
      } catch {
        // Storage errors use the existing recovery panel.
      } finally { hintSaving = false; }
    };

    function restore(plan, revision) {
      weekNavigation(plan.weekStart);
      fillEditor(revision);
      message.textContent = 'Редакция из конфликтной копии. Проверь её и подтверди план.';
      sessions.focus();
    }

    return { render, renderHint, restore };
  }

  Hybrid.weeklyView = { create, title };
})();
