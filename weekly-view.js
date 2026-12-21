'use strict';

(() => {
  const { approved, metricLabel, shiftDay, summarize, weekStart, completionVolume, completedGoals } = Hybrid.weeklyPlan;
  const { activeReferences, maxPlanBytes, parsePlanFile, exportPlan, exportPlans, previewPlan } = Hybrid.weeklyStorage;
  const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const calendar = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const editionDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  const number = (value, metric) => value === null ? '—' :
    metric === 'activeMs' ? Math.round(value / 1000) + ' с' : decimal.format(value);
  const title = start => {
    const end = shiftDay(start, 6);
    const date = value => calendar.format(new Date(value + 'T12:00:00Z'));
    const firstYear = start.slice(0, 4), lastYear = end.slice(0, 4);
    return date(start) + (firstYear !== lastYear ? ' ' + firstYear : '') + ' — ' + date(end) + ' ' + lastYear;
  };

  function create(root, hint, exchange, { read, exercises, confirm, importPlan, deletePlan, download,
    openData, openPlan, setCollapsed, el, btn, feedback }) {
    const $ = selector => root.querySelector(selector);
    const currentBtn = $('#weekly-current'), nextBtn = $('#weekly-next');
    const historySelect = $('#weekly-history'), revisionsSelect = $('#weekly-revisions');
    const form = $('#weekly-form'), sessions = $('#weekly-sessions'), goalList = $('#weekly-goals-input');
    const add = $('#weekly-add'), copy = $('#weekly-copy'), confirmBtn = $('#weekly-confirm');
    const message = $('#weekly-message'), report = $('#weekly-report');
    const management = $('#weekly-management'), deleteButton = $('#weekly-delete');
    const exchangeField = id => exchange.querySelector('#weekly-' + id);
    const importInput = exchangeField('import'), exportButton = exchangeField('export');
    const exportWeek = exchangeField('export-week'), exportEdition = exchangeField('export-edition');
    const exportAll = exchangeField('export-all'), openImported = exchangeField('open-imported');
    const exchangeMessage = exchangeField('exchange-message'), preview = exchangeField('import-preview');
    let fileRead = 0;
    const hintButton = hint.querySelector('button'), hintBody = hint.querySelector('#weekly-hint-body');
    let selected, currentWeek, revisionId, editorWeek, saving = false, hintSaving = false, lastBlock;
    let lookup = new Map(), editorRevision, loadExercises, editorCatalog;

    function weekNavigation(start) {
      selected = start;
      revisionId = null;
      editorWeek = null;
      feedback(message,'');
      render();
    }

    const { goalMetrics, validateGoal } = Hybrid.storageModel;
    const bands = { below: 'Ниже цели', exact: 'На уровне цели', above: 'Выше цели',
      unknown: 'Интенсивность неизвестна', different: 'Другой протокол' };
    const modeNames = { sprints:'Ускорения', treadmill: 'Беговая дорожка', 'journal:': 'Ручная запись без варианта' };
    const modeName = mode => modeNames[mode] ?? mode.slice('journal:'.length);
    const blockName = block => Hybrid.sections.find(section => section.id === block)?.title ?? block;
    const eligible = entry => entry?.selectable === true;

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
      const savedEntry = lookup.get(original.exerciseId);
      if (eligible(savedEntry) && (!original.block || savedEntry.sectionId === original.block)) {
        exercise.value = original.exerciseId;
      }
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
        const block = saved.block ?? (!saved.metric && eligible(entry) ? entry.sectionId : null);
        const running = block === 'anaerobic' && exercise.value === 'interval-run';
        const sprints = running && (saved.mode === 'sprints' || !saved.metric);
        if (running) {
          const selector = document.createElement('select');
          selector.dataset.goalField = 'mode';
          selector.add(new Option('Ускорения','sprints'));
          selector.add(new Option('Интервальный таймер','timer'));
          selector.value = sprints ? 'sprints' : 'timer';
          selector.onchange = () => configure({block, metric:selector.value === 'sprints' ? 'reps' : 'activeMs',
            mode:selector.value === 'sprints' ? 'sprints' : undefined});
          fields.append(labelled('Режим',selector));
        }
        const metric = sprints ? 'reps' : block ? goalMetrics[block] : saved.metric;
        row.goal = { exercise, block, metric, original: saved };
        if (!metric) return;
        const whole = ['reps', 'successfulAttempts'].includes(metric);
        const target = numeric('target', metric === 'activeMs' && saved.target !== undefined ? saved.target / 1000 : saved.target,
          whole ? 1 : Number.EPSILON, whole ? '1' : 'any');
        target.required = true;
        row.goal.target = target;
        fields.append(labelled(metricLabel({exerciseId:exercise.value,metric}), target));
        if (!block) fields.append(el('p', 'Цель прежнего формата. Для нового формата добавь цель заново.', 'weekly-detail'));
        if (sprints) return;
        const intensity = saved.intensity ?? {};
        if (block === 'endurance') {
          const speed = numeric('speed', intensity.speedKmh, Number.EPSILON);
          const mode = document.createElement('select');
          mode.dataset.goalField = 'mode';
          const id = exercise.value;
          const modes = new Set(id === 'run' ? ['treadmill', 'journal:'] : ['journal:']);
          for (const variant of Hybrid.defaultVariants[id] ?? []) modes.add('journal:' + variant);
          for (const workout of read().history) for (const fact of Hybrid.historyFacts.trainingFacts(workout)) {
            if (fact.exerciseId === id && fact.block === block && fact.mode && fact.mode !== 'journal:Интервалы') modes.add(fact.mode);
          }
          if (saved.mode) modes.add(saved.mode);
          for (const item of modes) mode.add(new Option(modeName(item), item));
          mode.value = saved.mode ?? mode.options[0].value;
          Object.assign(row.goal, { speed, mode });
          fields.append(labelled('Режим', mode), labelled('Скорость, км/ч', speed));
        } else if (block === 'anaerobic') {
          const work = numeric('work', intensity.workMs == null ? '' : intensity.workMs / 1000, 0.001);
          const rest = numeric('rest', intensity.restMs == null ? '' : intensity.restMs / 1000);
          work.required = rest.required = exercise.value === 'interval-run';
          Object.assign(row.goal, { work, rest });
          fields.append(labelled('Работа, с', work), labelled('Отдых, с', rest));
          if (running) {
            const workSpeed = numeric('workSpeed',intensity.workSpeedKmh,Number.EPSILON);
            const restSpeed = numeric('restSpeed',intensity.restSpeedKmh);
            workSpeed.required = restSpeed.required = !saved.target || intensity.workSpeedKmh !== undefined;
            Object.assign(row.goal,{workSpeed,restSpeed});
            fields.append(labelled('Работа, км/ч',workSpeed),labelled('Отдых, км/ч',restSpeed));
          }
        } else if (block) {
          const totalWeight = ['press','trap-bar-deadlift','trap-bar-farmer-carry'].includes(exercise.value);
          const profile = Hybrid.recording.resolve(totalWeight || Hybrid.powerReps(exercise.value) ? {id:exercise.value} : { ...entry, id: exercise.value });
          if (block !== 'capacity' && !['added', 'implement', 'total'].includes(profile.weight) && !intensity.basis) return;
          const basis = intensity.basis ?? (
            Hybrid.bodyweightIds.includes(exercise.value) || profile.weight === 'added' ? 'added' :
              profile.weight === 'implement' ? 'implement' : 'total');
          const weight = numeric('weight', intensity.weightKg);
          Object.assign(row.goal, { basis, weight });
          fields.append(labelled((totalWeight || exercise.value === Hybrid.explosiveLiftId) && basis === 'total' ? 'Общий вес, кг' : basis === 'implement' ? 'Вес одного снаряда, кг' :
            basis === 'added' ? 'Доп. вес, кг (0 — свой вес)' : 'Вес, кг', weight));
        }
      }

      row.oninput = () => exercise.setCustomValidity('');
      exercise.onchange = () => {
        for (const node of goalList.querySelectorAll('select[required]')) node.setCustomValidity('');
        configure();
      };
      row.append(labelled('Упражнение', exercise), remove, fields);
      goalList.append(row);
      configure(exercise.value ? original : undefined);
      if (!exercise.value && original.exerciseId) fields.append(el('p',(savedEntry?.name ?? original.exerciseId) +
        ' · Цель недоступна. Выбери упражнение или удали цель из новой редакции.','weekly-detail'));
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
        target: metric === 'activeMs' ? Math.round(target.valueAsNumber * 1000) : target.valueAsNumber };
      if (!block) return { ...original, ...goal };
      goal.block = block;
      if (block === 'anaerobic' && metric === 'reps') goal.mode = 'sprints';
      if (mode) goal.mode = mode.value;
      if (speed?.value) goal.intensity = { speedKmh: speed.valueAsNumber };
      if (work && (work.value || rest.value)) {
        if (!work.value || !rest.value) throw Error('Для интервального протокола укажи работу и отдых.');
        goal.intensity = { workMs: Math.round(work.valueAsNumber * 1000), restMs: Math.round(rest.valueAsNumber * 1000) };
        const {workSpeed,restSpeed} = row.goal;
        if (workSpeed?.value || restSpeed?.value) {
          if (!workSpeed.value || !restSpeed.value) throw Error('Укажи обе скорости.');
          Object.assign(goal.intensity,{workSpeedKmh:workSpeed.valueAsNumber,restSpeedKmh:restSpeed.valueAsNumber});
        }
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
      if (goal.block === 'anaerobic') return 'Работа ' + number(value.workMs, 'activeMs') +
        ' · отдых ' + number(value.restMs, 'activeMs') + (value.workSpeedKmh === undefined ? '' :
          ' · ' + number(value.workSpeedKmh) + ' / ' + number(value.restSpeedKmh) + ' км/ч');
      if (goal.block === 'endurance') return number(value.speedKmh) + ' км/ч';
      return number(value.weightKg) + ' кг' + (value.basis === 'implement' ? ' на снаряд' :
        value.basis === 'added' ? value.weightKg === 0 ? ' · свой вес' : ' дополнительно' : '');
    }

    function progressBar(label, volume) {
      const bar = el('progress', '', 'ui-progress');
      bar.max = 100;
      const percent = volume?.percent;
      bar.value = percent == null ? 0 : Math.min(100, percent);
      bar.setAttribute('aria-label', label);
      bar.setAttribute('aria-valuetext', percent == null ? 'Нет процента выполнения' : number(percent) + '%');
      return bar;
    }

    function summaryProgress(label, result) {
      const row = el('div', '', 'weekly-summary-item');
      const value = el('div', '', 'weekly-line');
      value.append(el('span', label), el('strong', number(result.fact) + ' / ' + number(result.target)));
      row.append(value, progressBar(label, result));
      return row;
    }

    function renderCurrentGoals(result) {
      const root = el('section', '', 'weekly-goals');
      const detail = el('details', '', 'section-disclosure weekly-goal-detail');
      detail.append(el('summary', 'Измерения и распределение'));
      root.append(el('h2', 'Цели по блокам'));
      if (!result.goals.length) root.append(el('p', 'В этой редакции нет целей.', 'muted'));
      const blocks = new Map(Hybrid.sections.map(section => [section.id, []]));
      blocks.set(null, []);
      for (const goal of result.goals) {
        const block = goal.block ?? lookup.get(goal.exerciseId)?.sectionId ?? goal.blocks[0];
        (blocks.get(block) ?? blocks.get(null)).push(goal);
      }
      for (const [block, goals] of blocks) {
        if (!goals.length) continue;
        const section = Hybrid.sections.find(item => item.id === block);
        const group = el('section', '', 'weekly-goal-group');
        if (section) group.dataset.section = section.id;
        group.append(el('h3', section ? section.number + ' · ' + section.title : 'Цели прежнего формата'));
        for (const goal of goals) {
          const line = el('article', '', 'weekly-goal');
          const name = lookup.get(goal.exerciseId)?.name ?? goal.exerciseId;
          const qualification = goal.block === 'anaerobic' ? 'По протоколу' : 'На цели и выше';
          const volume = completionVolume(goal);
          const values = (label, row) => {
            const text = el('div', '', 'weekly-line');
            text.append(el('span', label), el('strong', number(row?.fact ?? null,goal.metric) + ' / ' +
              number(goal.target,goal.metric) + (row?.percent == null ? '' : ' · ' + number(row.percent) + '%')));
            return text;
          };
          line.append(el('h4',name), el('p',[metricLabel(goal),goal.mode && modeName(goal.mode),intensityText(goal)]
            .filter(Boolean).join(' · '),'weekly-detail'),values('Общий объём',goal));
          if (goal.intensity) line.append(values(qualification,volume));
          line.append(progressBar(name + ' · ' + (goal.intensity ? qualification : 'Общий объём'),volume),
            el('p','Остаток · ' + number(volume?.remaining ?? null,goal.metric),'weekly-detail'));
          if (goal.incomplete || goal.failedAttempts !== null || goal.intensityVolumes) {
            const measurements = el('div', '', 'weekly-measurements');
            measurements.append(el('h3',name));
            appendGoalDetails(measurements,goal);
            detail.append(measurements);
          }
          group.append(line);
        }
        root.append(group);
      }
      if (detail.childElementCount > 1) root.append(detail);
      return root;
    }

    function appendGoalDetails(root, goal) {
      if (goal.measuredActiveMs !== undefined && goal.measuredActiveMs !== goal.fact)
        root.append(el('p', 'Замер таймера · ' + number(goal.measuredActiveMs, 'activeMs'), 'weekly-detail'));
      if (goal.incomplete) root.append(el('p', goal.total === null ? 'Измерений объёма нет.' :
        'Показан известный подытог. Часть измерений отсутствует.', 'weekly-detail'));
      if (goal.failedAttempts !== null) root.append(el('p', 'Неудачные попытки · ' + goal.failedAttempts, 'weekly-detail'));
      if (!goal.intensityVolumes) return;
      const list = el('ul', '', 'weekly-bands');
      for (const [band, value] of Object.entries(goal.intensityVolumes)) {
        list.append(el('li', bands[band] + ' · ' + number(value, goal.metric) +
          (goal.distribution ? ' (' + number(goal.distribution[band]) + '%)' : '')));
      }
      root.append(list);
    }

    function renderGoals(result, title, className = '') {
      const goals = el('section', '', 'weekly-goals ' + className);
      goals.append(el('h2', title));
      if (!result.goals.length) goals.append(el('p', 'В этой редакции нет целей.', 'muted'));
      for (const goal of result.goals) {
        const line = el('article', '', 'weekly-goal');
        const intensity = intensityText(goal);
        line.append(el('h3', lookup.get(goal.exerciseId)?.name ?? goal.exerciseId),
          el('p', [metricLabel(goal), goal.mode && modeName(goal.mode), intensity].filter(Boolean).join(' · '), 'weekly-detail'),
          tiles(goal, goal.metric, true));
        if (goal.onTarget) {
          const label = goal.block === 'anaerobic' ? 'Объём по целевому протоколу' : 'Объём на цели и выше';
          line.append(el('p', label + ' · ' + number(goal.onTarget.fact, goal.metric) + ' / ' +
            number(goal.target, goal.metric) + ' · ' + number(goal.onTarget.percent) + '%', 'weekly-detail'));
        }
        appendGoalDetails(line,goal);
        goals.append(line);
      }
      return goals;
    }

    function renderReport(state, plan, revision) {
      report.replaceChildren();
      if (!revision) {
        report.append(el('p', state.available ? 'План на эту неделю ещё не подтверждён.' :
          'План доступен после обновления хранилища во вкладке «Данные».', 'empty-state'));
        return;
      }
      const references = activeReferences(state.references);
      const result = summarize(selected, revision, state.history, references);
      const summary = el('article', '', 'workout-surface weekly-summary');
      summary.append(summaryProgress('Тренировки',result.sessions),
        summaryProgress('Выполненные цели',completedGoals(result.goals)));
      report.append(summary, renderCurrentGoals(result));
      const comparison = Hybrid.weeklyPlan.compare(selected, plan, state.history, references);
      if (comparison) {
        const panel = el('details', '', 'weekly-comparison section-disclosure');
        panel.append(el('summary', 'Сравнить первоначальный и актуальный планы'));
        const columns = el('div', '', 'weekly-editions');
        columns.append(renderGoals(comparison.original, 'Первоначальный план'),
          renderGoals(comparison.current, 'Актуальный план'));
        panel.append(columns);
        report.append(panel);
      }
    }

    function renderExchange(state) {
      const plans = state.plans ?? [];
      const available = plans.filter(approved).sort((a,b) => b.weekStart.localeCompare(a.weekStart));
      const previousWeek = exportWeek.value, previousEdition = exportEdition.value;
      exportWeek.replaceChildren(new Option('Нет утверждённых планов',''));
      if (available.length) exportWeek.replaceChildren(...available.map(plan => new Option(title(plan.weekStart),plan.weekStart)));
      exportWeek.value = [previousWeek, selected].find(start => available.some(plan => plan.weekStart === start))
        ?? available[0]?.weekStart ?? '';
      exportWeek.disabled = !available.length;
      const plan = available.find(item => item.weekStart === exportWeek.value);
      const editions = (plan?.revisions ?? []).filter(edition => edition.status === 'approved');
      exportEdition.replaceChildren(...editions.map((edition,index) =>
        new Option('Редакция ' + (index + 1) + ' · ' + editionDate.format(new Date(edition.createdAt)),edition.id)).reverse());
      const edition = editions.find(item => item.id === previousEdition) ?? approved(plan);
      exportEdition.disabled = editions.length < 2;
      exportEdition.value = edition?.id ?? '';
      importInput.disabled = saving || !state.available;
      exportButton.disabled = !edition || saving;
      exportAll.disabled = !plans.length || saving;
      exportButton.onclick = () => {
        feedback(exchangeMessage,'');
        try {
          download(exportPlan(plan.weekStart,edition),'hybrid-training-plan-'+plan.weekStart+'-');
          feedback(exchangeMessage,'Файл редакции подготовлен.','success');
        } catch(error) { feedback(exchangeMessage,error.message,'error'); }
      };
      exportAll.onclick = () => {
        try {
          download(exportPlans(plans,new Date().toISOString()),'hybrid-training-weekly-plans-');
          feedback(exchangeMessage,'Файл всех планов подготовлен.','success');
        } catch(error) { feedback(exchangeMessage,error.message,'error'); }
      };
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
      renderExchange(state);
      renderReport(state, plan, revision);
      deleteButton.hidden = !plan || !state.available;
      deleteButton.disabled = saving;
      deleteButton.onclick = async () => {
        if (saving || !read().available || !plan ||
            !window.confirm('Удалить план на неделю ' + title(plan.weekStart) + ' и все его редакции?')) return;
        saving = deleteButton.disabled = true;
        try {
          const result = await deletePlan(plan.weekStart,plan.id,plan.revisions.at(-1)?.id);
          if (result.saved) {
            weekNavigation(plan.weekStart);
            feedback(message,'План и его редакции удалены.','success');
          } else feedback(message,result.error ?? 'Не удалось удалить план.','error');
        } catch(error) { feedback(message,error.message,'error'); }
        finally { saving = false; render(); }
      };
      form.hidden = !canEdit;
      if (!canEdit) {
        if (editorWeek !== selected || revision?.id !== latest?.id) management.open = false;
        return;
      }
      if (editorWeek !== selected || editorRevision !== latest?.id || editorCatalog !== state.catalog) {
        if (editorWeek !== selected || editorRevision !== latest?.id) management.open = !latest;
        editorWeek = selected;
        editorRevision = latest?.id;
        editorCatalog = state.catalog;
        fillEditor(latest);
      }
      const previous = [...plans].filter(item => item.weekStart < selected && approved(item))
        .sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
      copy.hidden = !previous;
      copy.onclick = () => {
        fillEditor(approved(previous));
        feedback(message,'Цели перенесены в форму. Проверь их перед подтверждением.');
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
      const collapsed = state.preferences?.collapsedHint !== false;
      hintButton.setAttribute('aria-expanded', String(!collapsed));
      hintBody.hidden = collapsed;
      hintBody.replaceChildren(el('p', 'Предварительно, с черновиком'), el('p', 'Тренировки · ' + counts(result.sessions)));
      for (const goal of result.goals) {
        const def = lookup.get(goal.exerciseId);
        if (goal.block ? goal.block !== block : !goal.blocks.includes(block) && def?.sectionId !== block) continue;
        const text = (def?.name ?? goal.exerciseId) + ' · ' + metricLabel(goal).toLocaleLowerCase('ru') +
          (goal.exerciseId === 'interval-run' && goal.onTarget
            ? ' · ' + intensityText(goal) + ' · по протоколу ' + counts(goal.onTarget, goal.metric)
            : ' · ' + (goal.intensity ? intensityText(goal) + ' · ' : '') + counts(completionVolume(goal), goal.metric));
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
    $('#weekly-open-data').onclick = () => openData();
    exportWeek.onchange = exportEdition.onchange = () => renderExchange(read());
    importInput.onchange = async () => {
      const ticket = ++fileRead, file = importInput.files[0];
      importInput.value = '';
      preview.hidden = true;
      preview.replaceChildren();
      feedback(exchangeMessage,'');
      openImported.hidden = true;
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
          goals.append(el('li',[blockName(goal.block),name,metricLabel(goal)+' '+number(goal.target,goal.metric),
            goal.mode && modeName(goal.mode),intensityText(goal)].filter(Boolean).join(' · ')));
        }
        preview.append(goals);
        const apply = btn('Импортировать план', async () => {
          if (saving || ticket !== fileRead || !read().available) return;
          saving = apply.disabled = importInput.disabled = true;
          try {
            const result = await importPlan(plan, previous?.id ?? null);
            if (result.error) { feedback(exchangeMessage,result.error,'error'); return; }
            if (result.saved || result.unchanged) {
              preview.hidden = true;
              preview.replaceChildren();
              weekNavigation(plan.weekStart);
              exportWeek.value = plan.weekStart;
              openImported.hidden = false;
              openImported.onclick = () => { weekNavigation(plan.weekStart); openPlan(); };
              feedback(exchangeMessage,result.unchanged?'Такой план уже утверждён.':'План импортирован.','success');
            } else {
              feedback(exchangeMessage,'Не удалось сохранить план. Открой приложение заново и повтори импорт.','error');
            }
          } catch(error) { feedback(exchangeMessage,error.message,'error'); }
          finally { saving = false; apply.disabled = !read().available; render(); }
        }, 'primary');
        apply.id = 'weekly-import-confirm';
        preview.append(apply, btn('Отмена', () => { preview.hidden=true; preview.replaceChildren(); }, 'secondary'));
        preview.hidden = false;
      } catch(error) { if (ticket === fileRead) feedback(exchangeMessage,error.message,'error'); }
    };
    add.onclick = () => addGoal().focus();
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !read().available || form.hidden) return;
      const rows = [...goalList.children];
      let goals;
      try { goals = rows.map(values); } catch (error) { feedback(message,error.message,'error'); return; }
      const seen = new Set();
      for (const [index, goal] of goals.entries()) {
        const key = Hybrid.storageModel.goalKey(goal);
        if (seen.has(key)) {
          const field = rows[index].goal.exercise;
          field.setCustomValidity('Такая цель уже есть. Измени нагрузку.');
          field.reportValidity();
          return;
        }
        seen.add(key);
      }
      saving = confirmBtn.disabled = true;
      feedback(message,'');
      try {
        const result = await confirm(selected, sessions.valueAsNumber, goals);
        if (result.saved) {
          render();
          management.open = false;
        }
        feedback(message,result.error ?? (result.saved ? 'План подтверждён.' : ''),
          result.error ? 'error' : result.saved ? 'success' : '');
      } catch (error) {
        feedback(message,error.message,'error');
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
      management.open = true;
      feedback(message,'Редакция из конфликтной копии. Проверь её и подтверди план.');
      sessions.focus();
    }

    return { render, renderHint, restore };
  }

  Hybrid.weeklyView = { create, title };
})();
