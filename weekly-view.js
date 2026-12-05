'use strict';

(() => {
  const { approved, metrics, shiftDay, summarize, weekStart } = Hybrid.weeklyPlan;
  const { activeReferences, maxPlanBytes, parsePlanFile, exportPlan, previewPlan } = Hybrid.weeklyStorage;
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

  function create(root, hint, { read, exercises, confirm, importPlan, downloadPlan, setCollapsed, el, btn }) {
    const $ = selector => root.querySelector(selector);
    const currentBtn = $('#weekly-current'), nextBtn = $('#weekly-next');
    const historySelect = $('#weekly-history'), revisionsSelect = $('#weekly-revisions');
    const form = $('#weekly-form'), sessions = $('#weekly-sessions'), goalList = $('#weekly-goals-input');
    const add = $('#weekly-add'), copy = $('#weekly-copy'), confirmBtn = $('#weekly-confirm');
    const message = $('#weekly-message'), report = $('#weekly-report');
    const importInput = $('#weekly-import'), exportButton = $('#weekly-export');
    const exchangeMessage = $('#weekly-exchange-message'), preview = $('#weekly-import-preview');
    let fileRead = 0;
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

    const { goalMetrics, validateGoal } = Hybrid.storageModel;
    const bands = { below: 'Ниже цели', exact: 'На уровне цели', above: 'Выше цели',
      unknown: 'Интенсивность неизвестна', different: 'Другой протокол' };
    const modeNames = { treadmill: 'Беговая дорожка', 'journal:': 'Ручная запись без варианта' };
    const modeName = mode => modeNames[mode] ?? mode.slice('journal:'.length);
    const blockName = block => Hybrid.sections.find(section => section.id === block)?.title ?? block;
    const eligible = entry => Object.hasOwn(goalMetrics, entry.sectionId) && (entry.sectionId !== 'skill' ||
      entry.id === Hybrid.muscleUpId || Hybrid.attemptExerciseIds.includes(entry.id) ||
      Hybrid.exerciseProfiles[entry.id]?.direction === 'olympic');

    function labelled(label, input) {
      const field = el('label', label);
      field.append(input);
      return field;
    }

    function numeric(key, value, min = 0, step = 'any') {
      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = step === '1' ? 'numeric' : 'decimal';
      input.dataset.goalField = key;
      input.min = String(min);
      input.step = step;
      input.value = value ?? '';
      return input;
    }

    function addGoal(original = {}) {
      const row = el('div', '', 'weekly-goal-input');
      const exercise = document.createElement('select');
      exercise.required = true;
      exercise.add(new Option('Выбери упражнение', ''));
      for (const [id, entry] of lookup) if (eligible(entry)) exercise.add(new Option(blockName(entry.sectionId) + ' · ' + entry.name, id));
      if (original.exerciseId && ![...exercise.options].some(option => option.value === original.exerciseId)) {
        exercise.add(new Option(lookup.get(original.exerciseId)?.name ?? original.exerciseId, original.exerciseId));
      }
      exercise.value = original.exerciseId ?? '';
      const fields = el('div', '', 'weekly-goal-fields');
      const remove = btn('×', () => {
        const neighbor = row.previousElementSibling?.querySelector('select') || add;
        row.remove();
        for (const node of goalList.querySelectorAll('select[required]')) node.setCustomValidity('');
        neighbor.focus();
      }, 'icon-button', 'Удалить цель');

      function configure(saved = {}) {
        fields.replaceChildren();
        const entry = lookup.get(exercise.value);
        const block = saved.block ?? (!saved.metric && eligible(entry ?? {}) ? entry.sectionId : null);
        const metric = block ? goalMetrics[block] : saved.metric;
        row.goal = { exercise, block, metric, original: saved };
        if (!metric) return;
        const whole = ['reps', 'successfulAttempts'].includes(metric);
        const target = numeric('target', metric === 'activeMs' && saved.target !== undefined ? saved.target / 60000 : saved.target,
          whole ? 1 : Number.EPSILON, whole ? '1' : 'any');
        target.required = true;
        row.goal.target = target;
        fields.append(labelled(metrics[metric], target));
        if (!block) fields.append(el('p', 'Цель прежнего формата. Для нового формата добавь цель заново.', 'weekly-detail'));
        const intensity = saved.intensity ?? {};
        if (block === 'endurance') {
          const speed = numeric('speed', intensity.speedKmh, Number.EPSILON);
          const mode = document.createElement('select');
          mode.dataset.goalField = 'mode';
          const id = exercise.value;
          const modes = new Set(id === 'run' ? ['treadmill', 'journal:'] : ['journal:']);
          for (const variant of Hybrid.defaultVariants[id] ?? []) modes.add('journal:' + variant);
          for (const workout of read().history) for (const fact of Hybrid.historyFacts.trainingFacts(workout)) {
            if (fact.exerciseId === id && fact.block === block && fact.mode) modes.add(fact.mode);
          }
          if (saved.mode) modes.add(saved.mode);
          for (const item of modes) mode.add(new Option(modeName(item), item));
          mode.value = saved.mode ?? mode.options[0].value;
          Object.assign(row.goal, { speed, mode });
          fields.append(labelled('Режим', mode), labelled('Скорость, км/ч', speed));
        } else if (block === 'anaerobic') {
          const work = numeric('work', intensity.workMs == null ? '' : intensity.workMs / 1000, 0.001);
          const rest = numeric('rest', intensity.restMs == null ? '' : intensity.restMs / 1000);
          const weight = numeric('weight', intensity.weightKg);
          Object.assign(row.goal, { work, rest, weight });
          fields.append(labelled('Работа, с', work), labelled('Отдых, с', rest), labelled('Нагрузка, кг', weight));
        } else if (block) {
          const profile = Hybrid.recording.resolve({ ...entry, id: exercise.value });
          if (block !== 'capacity' && !['added', 'implement', 'total'].includes(profile.weight) && !intensity.basis) return;
          const basis = intensity.basis ?? (block === 'capacity' ? 'implement' :
            Hybrid.bodyweightIds.includes(exercise.value) || profile.weight === 'added' ? 'added' :
              profile.weight === 'implement' ? 'implement' : 'total');
          const weight = numeric('weight', intensity.weightKg);
          Object.assign(row.goal, { basis, weight });
          fields.append(labelled(basis === 'implement' ? 'Вес одного снаряда, кг' :
            basis === 'added' ? 'Доп. вес, кг (0 — свой вес)' : 'Вес, кг', weight));
        }
      }

      exercise.onchange = () => {
        for (const node of goalList.querySelectorAll('select[required]')) node.setCustomValidity('');
        configure();
      };
      row.append(labelled('Упражнение', exercise), remove, fields);
      goalList.append(row);
      configure(original);
      return exercise;
    }

    function fillEditor(revision) {
      sessions.value = revision?.plannedSessions ?? '';
      goalList.replaceChildren();
      for (const goal of revision?.goals ?? []) addGoal(goal);
    }

    function values(row) {
      const { exercise, block, metric, target, original, weight, basis, speed, mode, work, rest } = row.goal;
      const goal = { exerciseId: exercise.value, metric,
        target: metric === 'activeMs' ? Math.round(target.valueAsNumber * 60000) : target.valueAsNumber };
      if (!block) return { ...original, ...goal };
      goal.block = block;
      if (mode) goal.mode = mode.value;
      if (speed?.value) goal.intensity = { speedKmh: speed.valueAsNumber };
      if (work && (work.value || rest.value || weight.value)) {
        if (!work.value || !rest.value) throw Error('Для интервального протокола укажи работу и отдых.');
        goal.intensity = { workMs: Math.round(work.valueAsNumber * 1000), restMs: Math.round(rest.valueAsNumber * 1000) };
        if (weight.value) goal.intensity.weightKg = weight.valueAsNumber;
      } else if (basis && weight.value) goal.intensity = { weightKg: weight.valueAsNumber, basis };
      validateGoal(goal);
      return goal;
    }

    function tiles(row, metric, volume = false) {
      const box = el('dl', '', 'weekly-metrics');
      const delta = row.delta > 0 ? '+' + number(row.delta, metric) : number(row.delta, metric);
      const values = [['План', number(row.target, metric)], ['Факт', number(row.fact, metric)],
        [volume && row.excess > 0 ? 'Сверх цели' : 'Остаток', number(volume && row.excess > 0 ? row.excess : row.remaining, metric)], [volume ? 'Общий объём' : 'Выполнение', row.percent === null ? '—' : number(row.percent) + '%'],
        ['Отклонение', delta]];
      for (const [label, value] of values) {
        const tile = el('div');
        tile.append(el('dt', label), el('dd', value));
        box.append(tile);
      }
      return box;
    }

    function intensityText(goal) {
      const value = goal.intensity;
      if (!value) return '';
      if (goal.block === 'anaerobic') return 'Работа ' + number(value.workMs / 1000) +
        ' с · отдых ' + number(value.restMs / 1000) + ' с' + (value.weightKg === undefined ? '' : ' · ' + number(value.weightKg) + ' кг');
      if (goal.block === 'endurance') return number(value.speedKmh) + ' км/ч';
      return number(value.weightKg) + ' кг' + (value.basis === 'implement' ? ' на снаряд' :
        value.basis === 'added' ? value.weightKg === 0 ? ' · свой вес' : ' дополнительно' : '');
    }

    function renderGoals(result, title, className = '') {
      const goals = el('section', '', 'weekly-goals ' + className);
      goals.append(el('h2', title));
      if (!result.goals.length) goals.append(el('p', 'В этой редакции нет целей.', 'muted'));
      for (const goal of result.goals) {
        const line = el('article', '', 'weekly-goal');
        const intensity = intensityText(goal);
        line.append(el('h3', lookup.get(goal.exerciseId)?.name ?? goal.exerciseId),
          el('p', [metrics[goal.metric], goal.mode && modeName(goal.mode), intensity].filter(Boolean).join(' · '), 'weekly-detail'),
          tiles(goal, goal.metric, true));
        if (goal.incomplete) line.append(el('p', goal.total === null ? 'Измерений объёма нет.' :
          'Показан известный подытог. Часть измерений отсутствует.', 'weekly-detail'));
        if (goal.failedAttempts !== null) line.append(el('p', 'Неудачные попытки · ' + goal.failedAttempts, 'weekly-detail'));
        if (goal.onTarget) {
          const label = goal.block === 'anaerobic' ? 'Объём по целевому протоколу' : 'Объём на цели и выше';
          line.append(el('p', label + ' · ' + number(goal.onTarget.fact, goal.metric) + ' / ' +
            number(goal.target, goal.metric) + ' · ' + number(goal.onTarget.percent) + '%', 'weekly-detail'));
          const list = el('ul', '', 'weekly-bands');
          for (const [band, value] of Object.entries(goal.intensityVolumes)) {
            list.append(el('li', bands[band] + ' · ' + number(value, goal.metric) + (goal.distribution ? ' (' + number(goal.distribution[band]) + '%)' : '')));
          }
          if (list.childElementCount) line.append(list);
        }
        goals.append(line);
      }
      return goals;
    }

    function renderReport(state, plan, revision) {
      report.replaceChildren();
      if (!revision) {
        report.append(el('p', state.available ? 'План на эту неделю ещё не подтверждён.' :
          'План доступен после обновления хранилища во вкладке «Данные».', 'muted'));
        return;
      }
      const references = activeReferences(state.references);
      const result = summarize(selected, revision, state.history, references);
      const summary = el('article', '', 'workout-surface weekly-summary');
      summary.append(el('h2', 'Тренировки'), tiles(result.sessions));
      report.append(summary, renderGoals(result, 'Цели по упражнениям'));
      const comparison = Hybrid.weeklyPlan.compare(selected, plan, state.history, references);
      if (comparison) {
        const panel = el('details', '', 'weekly-comparison');
        panel.append(el('summary', 'Сравнить первоначальный и актуальный планы'));
        const columns = el('div', '', 'weekly-editions');
        columns.append(renderGoals(comparison.original, 'Первоначальный план'),
          renderGoals(comparison.current, 'Актуальный план'));
        panel.append(columns);
        report.append(panel);
      }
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
      importInput.disabled = saving || !state.available;
      exportButton.disabled = !revision || saving;
      exportButton.onclick = () => {
        exchangeMessage.textContent = '';
        try { downloadPlan(exportPlan(selected,revision)); } catch(error) { exchangeMessage.textContent=error.message; }
      };
      renderReport(state, plan, revision);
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
      hintBody.replaceChildren(el('p', 'Предварительно, с черновиком'), el('p', 'Тренировки · ' + counts(result.sessions)));
      for (const goal of result.goals) {
        const def = lookup.get(goal.exerciseId);
        if (goal.block ? goal.block !== block : !goal.blocks.includes(block) && def?.sectionId !== block) continue;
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
    importInput.onchange = async () => {
      const ticket = ++fileRead, file = importInput.files[0];
      importInput.value = '';
      preview.hidden = true;
      preview.replaceChildren();
      exchangeMessage.textContent = '';
      if (!file || saving || !read().available) return;
      try {
        if (file.size > maxPlanBytes) throw Error('Размер файла плана превышает 256 КБ.');
        const content = await file.text();
        if (ticket !== fileRead) return;
        const plan = parsePlanFile(content);
        const previous = previewPlan(read(), plan, Hybrid.model.today());
        preview.append(el('h3',title(plan.weekStart)),el('p','Тренировок: '+plan.plannedSessions),
          el('p',previous?'Будет добавлена редакция, если цели отличаются.':'Будет создан план на эту неделю.'));
        const goals=el('ul');
        for (const goal of plan.goals) {
          const name=Hybrid.exerciseProfiles[goal.exerciseId]?.name ?? goal.exerciseId;
          goals.append(el('li',[blockName(goal.block),name,metrics[goal.metric]+' '+number(goal.target,goal.metric),
            goal.mode && modeName(goal.mode),intensityText(goal)].filter(Boolean).join(' · ')));
        }
        preview.append(goals);
        const apply = btn('Импортировать план', async () => {
          if (saving || ticket !== fileRead || !read().available) return;
          saving = apply.disabled = importInput.disabled = true;
          try {
            const result = await importPlan(plan, previous?.id ?? null);
            if (result.error) { exchangeMessage.textContent=result.error; return; }
            if (result.saved || result.unchanged) {
              preview.hidden = true;
              preview.replaceChildren();
              weekNavigation(plan.weekStart);
              exchangeMessage.textContent=result.unchanged?'Такой план уже утверждён.':'План импортирован.';
            } else {
              exchangeMessage.textContent='Не удалось сохранить план. Открой приложение заново и повтори импорт.';
            }
          } catch(error) { exchangeMessage.textContent=error.message; }
          finally { saving = apply.disabled = false; render(); }
        }, 'primary');
        apply.id = 'weekly-import-confirm';
        preview.append(apply, btn('Отмена', () => { preview.hidden=true; preview.replaceChildren(); }, 'secondary'));
        preview.hidden = false;
      } catch(error) { if (ticket === fileRead) exchangeMessage.textContent=error.message; }
    };
    add.onclick = () => addGoal().focus();
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !read().available || form.hidden) return;
      const rows = [...goalList.children];
      let goals;
      try { goals = rows.map(values); } catch (error) { message.textContent = error.message; return; }
      const seen = new Set();
      for (const [index, goal] of goals.entries()) {
        const key = JSON.stringify([goal.exerciseId, goal.block, goal.mode]);
        if (seen.has(key)) {
          const field = rows[index].goal.exercise;
          field.setCustomValidity('Для упражнения уже есть цель.');
          field.reportValidity();
          return;
        }
        seen.add(key);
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
