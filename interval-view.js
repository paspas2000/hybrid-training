'use strict';
(() => {
  const phaseNames = { prepare: 'Подготовка', work: 'Работа', rest: 'Восстановление', transition: 'Смена упражнения' };
  const cues = {
    work: [[660, .12], [990, .14]],
    rest: [[520, .15], [350, .18]],
    finished: [[523, .12], [659, .12], [784, .24]],
    count: [[760, .08]]
  };
  const storageKey = 'hybrid:interval-settings:' + new URL('.', location.href).pathname;
  const countdownKey = storageKey + ':countdown';
  const defaults = {
    mode: 'sequential', rounds: 3, transition: 10, sound: true,
    exercises: [{ exerciseId: 'interval-run', work: 30, rest: 15, rounds: 3 }]
  };

  function createIntervalView({ read, snapshot, command, measure, entries, nameFor, measurementProfile }) {
    const $ = id => document.getElementById('interval-' + id);
    const root = $('workspace'), setup = $('setup'), rows = $('exercises'), target = $('target');
    const circular = () => $('mode').value === 'circular';
    let initialized = false, controlling = false, measuring = false, configureAfter = null;
    let context, nextToneAt = 0, audioRun, lastPhaseCue = -1, finishedCue = false;
    const scheduledTones = new Set();
    let countdownPhase, lastCount = 4;
    let measurementRun, measurementResults;

    function unlock() {
      if (!$('sound').checked) return;
      try {
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (Audio) context ??= new Audio();
        context?.resume()?.catch(() => {});
      } catch { /* The timer remains usable without audio. */ }
    }

    function play(cue) {
      if (!$('sound').checked || document.hidden || context?.state !== 'running') return;
      let at = Math.max(context.currentTime, nextToneAt);
      try {
        for (const [frequency, duration] of cues[cue]) {
          const tone = context.createOscillator(), envelope = context.createGain();
          tone.frequency.value = frequency;
          tone.connect(envelope);
          envelope.connect(context.destination);
          envelope.gain.setValueAtTime(.0001, at);
          envelope.gain.exponentialRampToValueAtTime(.23, at + .012);
          envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
          tone.start(at);
          tone.stop(at + duration);
          scheduledTones.add(tone);
          tone.onended = () => { scheduledTones.delete(tone); tone.disconnect(); envelope.disconnect(); };
          at += duration + .028;
        }
        nextToneAt = at;
      } catch { /* Audio availability never controls the timer. */ }
    }

    function stopCues() {
      for (const tone of scheduledTones) {
        try { tone.stop(); } catch { /* The oscillator has already stopped. */ }
      }
      scheduledTones.clear();
      nextToneAt = context?.currentTime ?? 0;
    }

    function selectAudioRun(id) {
      if (id === audioRun) return;
      audioRun = id;
      lastPhaseCue = -1;
      finishedCue = false;
      countdownPhase = null;
      lastCount = 4;
    }

    function publish({ runId, events }) {
      selectAudioRun(runId);
      for (const event of events) {
        if (event.type === 'sessionFinished' && !finishedCue) {
          finishedCue = true;
          stopCues();
          play('finished');
        }
        if (event.type === 'phaseStarted' && event.phaseId > lastPhaseCue) {
          lastPhaseCue = event.phaseId;
          if (event.kind === 'work' || event.kind === 'rest') {
            stopCues();
            play(event.kind);
          }
        }
      }
    }

    function countdown(run, view) {
      if (!run || !view?.phase) return;
      selectAudioRun(run.id);
      if (view.phase.id !== countdownPhase) {
        countdownPhase = view.phase.id;
        lastCount = 4;
        try {
          const mark = JSON.parse(sessionStorage.getItem(countdownKey));
          if (mark?.runId === run.id && mark.phaseId === countdownPhase && [1, 2, 3].includes(mark.seconds)) {
            lastCount = mark.seconds;
          }
        } catch { /* Continue with the in-memory watermark. */ }
      }
      const seconds = Math.ceil(view.remainingMs / 1000);
      if (view.status === 'running' && !view.due && run.phaseId === String(view.phase.id) &&
          seconds >= 1 && seconds < lastCount) {
        lastCount = seconds;
        try {
          sessionStorage.setItem(countdownKey, JSON.stringify({ runId: run.id, phaseId: countdownPhase, seconds }));
        } catch { /* Continue with the in-memory watermark. */ }
        play('count');
      }
    }

    function number(label, key, value, min, max) {
      const field = document.createElement('label');
      const input = document.createElement('input');
      field.textContent = label;
      field.dataset.field = key;
      input.type = 'number';
      input.inputMode = 'numeric';
      input.min = min;
      input.max = max;
      input.required = true;
      input.value = value;
      field.append(input);
      return field;
    }

    function updateSetup() {
      $('rounds-field').hidden = !circular();
      $('rounds').disabled = !circular();
      for (const [index, row] of [...rows.children].entries()) {
        row.querySelector('legend').textContent = 'Упражнение ' + (index + 1);
        row.querySelector('[data-move]').disabled = index === 0;
        row.querySelector('[data-remove]').disabled = rows.children.length === 1;
        const field = row.querySelector('[data-field=rounds]');
        field.hidden = circular();
        field.firstElementChild.disabled = circular();
        const exerciseId = row.querySelector('select').value;
        for (const speed of row.querySelectorAll('[data-speed]')) {
          speed.hidden = exerciseId !== 'interval-run';
          speed.firstElementChild.disabled = speed.hidden;
        }
        const profile = exerciseId ? measurementProfile(exerciseId) : null;
        const weight = row.querySelector('[data-load]');
        weight.hidden = !measurementFields(profile).some(key => key !== 'reps');
        weight.querySelector('input').disabled = weight.hidden;
        if (!weight.hidden) weight.firstElementChild.textContent = Hybrid.recording.weightLabel(profile);
      }
      $('add').disabled = rows.children.length >= 100;
    }

    function addRow(item) {
      const row = document.createElement('fieldset');
      row.className = 'interval-row';
      const legend = document.createElement('legend'), label = document.createElement('label');
      const select = document.createElement('select'), actions = document.createElement('div');
      select.required = true;
      label.textContent = 'Упражнение';
      label.append(select);
      const weight = document.createElement('label'), weightLabel = document.createElement('span');
      const load = document.createElement('input');
      weight.dataset.load = '';
      Object.assign(load, { type: 'number', min: '0', max: '100000', step: 'any', inputMode: 'decimal', placeholder: 'Не указан' });
      weight.append(weightLabel, load);
      select.addEventListener('change', () => { load.value = ''; });
      const move = document.createElement('button'), remove = document.createElement('button');
      move.dataset.move = '';
      remove.dataset.remove = '';
      for (const button of [move, remove]) {
        button.type = 'button';
        button.className = 'text-button';
      }
      move.textContent = 'Выше';
      remove.textContent = 'Удалить';
      move.onclick = () => {
        if (!row.previousElementSibling) return;
        rows.insertBefore(row, row.previousElementSibling);
        updateSetup();
        (move.disabled ? select : move).focus();
        persist();
      };
      remove.onclick = () => {
        const adjacent = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        updateSetup();
        adjacent?.querySelector('select').focus();
        persist();
      };
      actions.className = 'interval-row-actions';
      actions.append(move, remove);
      row.append(legend, label, number('Работа, сек', 'work', item.work, 1, 86400),
        number('Отдых, сек', 'rest', item.rest, 0, 86400), number('Раунды', 'rounds', item.rounds, 1, 1000), weight, actions);
      for (const [key,label,min] of [['workSpeedKmh','Работа, км/ч',0.001],['restSpeedKmh','Отдых, км/ч',0]]) {
        const speed = number(label,key,item[key] ?? '',min,1000);
        speed.dataset.speed = '';
        Object.assign(speed.firstElementChild,{step:'any',inputMode:'decimal'});
        row.insertBefore(speed,weight);
      }
      populate(select, item.exerciseId);
      rows.append(row);
      return select;
    }

    function populate(select, selected) {
      select.replaceChildren(new Option('Выбери упражнение', ''));
      for (const { id, name } of entries()) select.add(new Option(name, id));
      select.value = [...select.options].some(option => option.value === selected) ? selected : '';
    }

    function settings() {
      return {
        mode: $('mode').value, rounds: Number($('rounds').value), transition: Number($('transition').value),
        sound: $('sound').checked,
        exercises: [...rows.children].map(row => ({
          exerciseId: row.querySelector('select').value,
          ...Object.fromEntries([...row.querySelectorAll('[data-field]')].map(field => [
            field.dataset.field, field.firstElementChild.value === '' ? null : Number(field.firstElementChild.value)
          ]))
        }))
      };
    }

    function persist() {
      try { localStorage.setItem(storageKey, JSON.stringify(settings())); } catch { /* Storage can be disabled. */ }
    }

    function initialize() {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Use defaults. */ }
      const config = { ...defaults, ...saved };
      $('mode').value = config.mode === 'circular' ? 'circular' : 'sequential';
      $('rounds').value = config.rounds;
      $('transition').value = config.transition;
      $('sound').checked = config.sound !== false;
      const exercises = Array.isArray(config.exercises) ? config.exercises.filter(item =>
        item && entries().some(entry => entry.id === item.exerciseId)).slice(0, 100) : [];
      for (const item of exercises.length ? exercises : defaults.exercises) addRow(item);
      updateSetup();
      initialized = true;
    }

    function config() {
      const { mode, rounds, transition, exercises } = settings();
      const plan = {
        mode, transitionMs: transition * 1000,
        exercises: exercises.map((item, index) => {
          const load = rows.children[index].querySelector('[data-load] input');
          return {
            exerciseId: item.exerciseId, workMs: item.work * 1000, restMs: item.rest * 1000,
            ...(circular() ? {} : { rounds: item.rounds }),
            ...(!load.disabled && load.value !== '' ? { weightKg: load.valueAsNumber } : {})
          };
        }),
        ...(circular() ? { rounds } : {})
      };
      for (const [index,item] of exercises.entries()) {
        if (item.exerciseId === 'interval-run') plan.exercises[index].speeds = {
          workSpeedKmh:item.workSpeedKmh,restSpeedKmh:item.restSpeedKmh
        };
      }
      return plan;
    }

    function showError(text = '') {
      $('error').textContent = text;
      $('error').hidden = !text;
    }

    async function runAction(type, action, focusId) {
      const measurement = type === 'measure';
      if (measurement ? measuring : controlling) return;
      showError();
      if (measurement) measuring = true;
      else controlling = true;
      let saved;
      try {
        saved = await action();
        if (saved && !measurement) configureAfter = null;
      } catch (error) { showError(error.message); }
      finally {
        if (measurement) measuring = false;
        else controlling = false;
        refresh();
      }
      if (saved && focusId && !root.hidden) $(focusId).focus();
    }

    function control(type) {
      const state = read();
      if (!state || root.hidden) return;
      const { run } = state;
      if (type === 'skip' && (run?.id !== $('skip').dataset.run || run?.phaseId !== $('skip').dataset.phase)) return;
      if (type === 'resume') unlock();
      void runAction(type, () => command(state.token, type, type === 'start' ? config() : undefined),
        type === 'start' ? 'toggle' : type === 'finish' ? 'new' : null);
    }

    function setText(id, value) {
      if ($(id).textContent !== value) $(id).textContent = value;
    }

    const clock = ms => {
      const seconds = Math.ceil(ms / 1000);
      return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    };
    const precision = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
    const wholeSeconds = ms => Math.round(ms / 1000) + ' с';

    function measurementFields(profile) {
      return profile ? Hybrid.recording.fields(profile).filter(key => ['reps', 'weightKg', 'addedWeightKg'].includes(key)) : [];
    }

    function showMeasurements(run, observedWork, locked) {
      const changedRun = measurementRun !== run.id;
      if (changedRun) {
        $('measure-form').reset();
        $('measure').open = false;
        $('measure-status').textContent = '';
        measurementRun = run.id;
      }
      if (changedRun || measurementResults !== run.results) {
        const selected = changedRun ? '' : target.value;
        const options = [];
        for (const result of observedWork) {
          const phase = run.phases[Number(result.phaseId)];
          if (result.durationMs > 0 && measurementFields(measurementProfile(phase.exerciseId)).length) {
            options.push(new Option(nameFor(phase.exerciseId) + ' · раунд ' + phase.round, result.phaseId));
          }
        }
        target.replaceChildren(...options);
        target.value = selected && options.some(option => option.value === selected)
          ? selected : options.at(-1)?.value ?? '';
        measurementResults = run.results;
      }
      $('measure').hidden = target.options.length === 0;
      const exerciseId = run.phases[Number(target.value)]?.exerciseId;
      const profile = exerciseId ? measurementProfile(exerciseId) : null;
      const fields = measurementFields(profile);
      const weightField = fields.find(key => key !== 'reps');
      $('reps-field').hidden = !fields.includes('reps');
      $('weight-field').hidden = !weightField;
      $('weight').dataset.key = weightField || '';
      if (weightField) setText('weight-label', Hybrid.recording.weightLabel(profile));
      target.disabled = measuring;
      $('reps').disabled = measuring || $('reps-field').hidden;
      $('weight').disabled = measuring || !weightField;
      $('measure-save').disabled = locked || measuring;
    }

    function refresh() {
      const state = snapshot();
      const { run, view } = state;
      if (!state.enabled || state.recoveryRequired || run?.status === 'paused' || document.hidden || !$('sound').checked) {
        stopCues();
      }
      if (state.enabled && !state.recoveryRequired) countdown(run, view);
      const opened = state.visible;
      const showRun = !!run && (run.status !== 'finished' || configureAfter !== run.id);
      root.hidden = !opened;
      root.parentElement.toggleAttribute('data-interval-focus', opened && showRun);
      if (!opened) return;
      if (!initialized) initialize();
      setup.hidden = showRun;
      $('session').hidden = !showRun;
      const locked = !state.enabled || state.recoveryRequired || controlling;
      const controls = $('session');
      controls.dataset.status = run?.status || '';
      $('start').disabled = locked;
      $('mute').setAttribute('aria-pressed', String(!$('sound').checked));
      $('mute').textContent = $('sound').checked ? 'Звук включён' : 'Звук выключен';
      if (!showRun) return;

      const finished = run.status === 'finished';
      const phase = finished ? null : view?.phase || run.phases[Number(run.phaseId)];
      const phaseIndex = phase ? Number(phase.id) : run.phases.length;
      const next = run.phases.slice(phaseIndex + (phase?.kind === 'work' ? 1 : 0)).find(item => item.kind === 'work');
      const exercise = phase?.kind === 'work' ? phase : next;
      const observedWork = run.results.filter(result => run.phases[Number(result.phaseId)].kind === 'work');
      const planned = run.phases.filter(item => item.kind === 'work').length;
      const observed = { work: 0, rest: 0, transition: 0 };
      let meters = 0, known = true;
      const addDistance = (phase,ms) => {
        if (!ms || !['work','rest'].includes(phase.kind)) return;
        const speeds = phase.kind === 'work' ? phase.speeds : run.phases[Number(phase.id)-1]?.speeds;
        if (!speeds) known = false;
        else meters += ms * (phase.kind === 'work' ? speeds.workSpeedKmh : speeds.restSpeedKmh) / 3600;
      };
      for (const result of run.results) {
        addDistance(run.phases[Number(result.phaseId)],result.durationMs);
        const kind = run.phases[Number(result.phaseId)].kind;
        if (Object.hasOwn(observed, kind)) observed[kind] += result.durationMs;
      }
      const elapsed = view?.confirmedElapsedMs ?? run.openElapsedMs ?? 0;
      if (phase && Object.hasOwn(observed, phase.kind)) observed[phase.kind] += elapsed;
      if (phase) addDistance(phase,elapsed);
      const total = observed.work + observed.rest;
      setText('estimate',known && total ? 'Работа и отдых · ' + wholeSeconds(total) + ' · Оценка без разгона и торможения · ' +
        precision.format(meters) + ' м · средняя ' + precision.format(meters*3600/total) + ' км/ч' : '');
      controls.dataset.phase = phase?.kind || 'finished';
      setText('phase', state.recoveryRequired ? 'Требуется восстановление' : finished ? 'Серия завершена'
        : state.waiting ? 'Сохранение · таймер приостановлен'
          : (run.status === 'paused' ? 'Пауза · ' : '') + phaseNames[phase.kind]);
      setText('time', finished ? clock(observed.work + observed.rest + observed.transition) : clock(phase.durationMs - elapsed));
      $('time').setAttribute('aria-label', finished ? 'Подтверждённое время работы, отдыха и смены' : 'До конца фазы');
      setText('exercise', exercise ? nameFor(exercise.exerciseId) +
        (exercise.speeds ? ' · ' + exercise.speeds.workSpeedKmh + ' / ' + exercise.speeds.restSpeedKmh + ' км/ч' : '') +
        (exercise.weightKg === undefined ? '' : ' · ' + precision.format(exercise.weightKg) + ' кг') : 'Итог серии');
      $('burpee-standard').hidden = exercise?.exerciseId !== 'burpee';
      setText('next', exercise ? (phase.kind === 'rest' ? 'Далее · ' : '') + 'Раунд ' + exercise.round +
        (phase?.kind === 'work' && next ? ' · Далее ' + nameFor(next.exerciseId) : '') : '');
      $('progress').max = planned;
      const completed = observedWork.filter(result => result.status === 'completed').length;
      $('progress').value = completed;
      setText('progress-label', 'Завершено раундов · ' + completed + ' / ' + planned);
      setText('work-total', wholeSeconds(observed.work));
      setText('rest-total', wholeSeconds(observed.rest));
      setText('transition-total', wholeSeconds(observed.transition));
      $('toggle').textContent = run.status === 'paused' ? 'Продолжить' : 'Пауза';
      for (const id of ['toggle', 'skip', 'finish']) {
        $(id).hidden = finished || state.recoveryRequired;
        $(id).disabled = locked;
      }
      $('skip').disabled ||= run.openElapsedMs === undefined;
      $('skip').dataset.run = run.id;
      $('skip').dataset.phase = run.phaseId || '';
      $('new').hidden = !finished;
      showMeasurements(run, observedWork, locked);
    }

    setup.onchange = event => {
      if (event.target === $('sound')) unlock();
      updateSetup();
      persist();
    };
    $('add').onclick = () => {
      addRow({ ...defaults.exercises[0] }).focus();
      updateSetup();
    };
    setup.onsubmit = event => {
      event.preventDefault();
      unlock();
      persist();
      control('start');
    };
    $('mute').onclick = () => {
      $('sound').checked = !$('sound').checked;
      unlock();
      persist();
      refresh();
    };
    $('toggle').onclick = () => control(snapshot().run?.status === 'paused' ? 'resume' : 'pause');
    $('skip').onclick = event => { if (event.detail <= 1) control('skip'); };
    $('finish').onclick = () => control('finish');
    $('new').onclick = () => {
      configureAfter = snapshot().run?.id;
      for (const select of rows.querySelectorAll('select')) populate(select, select.value);
      for (const load of rows.querySelectorAll('[data-load] input')) load.value = '';
      updateSetup();
      showError();
      refresh();
      $('mode').focus();
    };
    $('measure-form').onsubmit = event => {
      event.preventDefault();
      const { run } = read() || {};
      if (!run || run.id !== measurementRun) return;
      const values = {};
      for (const [input, key] of [[$('reps'), 'reps'], [$('weight'), $('weight').dataset.key]]) {
        if (!input.disabled && input.value !== '') values[key] = input.valueAsNumber;
      }
      const phaseId = target.value;
      $('measure-status').textContent = '';
      void runAction('measure', async () => {
        if (!Object.keys(values).length) throw Error('Введи повторения или вес.');
        const writing = measure(run.id, phaseId, values);
        refresh();
        const saved = await writing;
        if (saved) {
          $('reps').value = '';
          $('weight').value = '';
          $('measure-status').textContent = 'Замер сохранён';
        }
        return saved;
      });
    };
    target.onchange = () => {
      $('reps').value = '';
      $('weight').value = '';
      $('measure-status').textContent = '';
      refresh();
    };
    return { refresh, publish };
  }

  const phaseStatus = { completed:'Завершён', interrupted:'Прерван', skipped:'Пропущен', partial:'Частичный' };

  function renderIntervalEdit(root, facts, { nameFor, profileFor, update, el }) {
    const groups = new Map();
    const seconds = ms => Math.round(ms / 1000) + ' с';
    const rows = root.querySelector('#interval-edit-exercises');
    root.hidden = !facts.length;
    rows.replaceChildren();
    for (const fact of facts) {
      const { phase, run, exerciseId } = fact;
      const id = JSON.stringify([run.id, exerciseId, phase.exerciseIndex]);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(fact);
    }

    for (const group of groups.values()) {
      const name = nameFor(group[0].exerciseId);
      const groupNode = el('details', '', 'section-disclosure');
      const measured = group.reduce((sum, fact) => sum + fact.result.durationMs, 0);
      groupNode.append(el('summary', name + ' · ' + seconds(measured)));
      for (const [index, fact] of group.entries()) {
        const { exerciseId, phase, result, values, scheduledRestMs } = fact;
        const round = phase.round ?? index + 1;
        const profile = profileFor(exerciseId);
        const fields = profile ? Hybrid.recording.fields(profile) : [];
        const row = el('fieldset', '', 'interval-row');
        row.dataset.phase = phase.id;
        const planned = 'Работа ' + seconds(phase.durationMs) + ' · отдых ' +
          (scheduledRestMs === null ? '—' : seconds(scheduledRestMs));
        row.append(el('legend', 'Раунд ' + round), el('p', planned, 'muted'));
        const measuredText = el('p', 'Замер · ' + seconds(result.durationMs) + ' · ' + phaseStatus[result.status], 'muted');
        const volume = el('p', '', 'muted');
        row.append(measuredText, volume);
        const summary = el('p','','muted');
        row.append(summary);
        const refresh = () => {
          if (fact.estimate) {
            const work = result.correction ? result.correction.durationMs ?? result.durationMs : fact.automaticActiveMs;
            const rest = fact.restResult?.correction?.durationMs ?? fact.restResult?.durationMs ?? 0;
            summary.textContent = Hybrid.historyFacts.intervalText(Hybrid.historyFacts.intervalEstimate(work, rest, phase.speeds),
              n => +n.toFixed(3));
          }
          const correction = result.correction;
          volume.textContent = correction
            ? 'Ручная поправка · ' + seconds(correction.durationMs ?? result.durationMs) +
              ' · ' + phaseStatus[correction.status ?? result.status]
            : fact.automaticActiveMs !== result.durationMs
              ? 'Расчётное время · ' + seconds(fact.automaticActiveMs) : '';
          volume.hidden = !volume.textContent;
        };
        refresh();

        function field(label, key, input, value, read) {
          const wrapper = el('label', label);
          input.dataset.intervalEdit = key;
          input.value = value ?? '';
          wrapper.append(input);
          row.append(wrapper);
          input.onchange = () => {
            if (!input.reportValidity()) return;
            if (update(fact, key, input.value === '' ? undefined : read(input))) refresh();
          };
        }
        function numeric(label, key, value, max, step = '1', placeholder = 'Не указано') {
          const input = el('input');
          Object.assign(input, {type:'number', min:'0', max:String(max), step, placeholder,
            inputMode:step === '1' ? 'numeric' : 'decimal'});
          field(label, key, input, value, node => node.valueAsNumber);
        }
        const weightField = fields.find(key => key === 'weightKg' || key === 'addedWeightKg');
        if (weightField || fact.loadKg !== null) {
          numeric(weightField ? Hybrid.recording.weightLabel(profile) : 'Вес, кг', 'weight', fact.loadKg, 100000, 'any');
        }
        if (fields.includes('reps') || values.reps !== undefined) numeric('Повторения', 'reps', values.reps, 100000);
        numeric('Уточнённая работа, с', 'durationMs', result.correction?.durationMs == null
          ? null : result.correction.durationMs / 1000, 86400, '0.001', 'Без поправки');
        if (fact.estimate) {
          if (fact.restResult && phase.speeds) numeric('Уточнённый отдых, с','restDurationMs',
            fact.restResult.correction ? fact.restResult.correction.durationMs/1000 : null,86400,'0.001',
            'Замер ' + fact.restResult.durationMs/1000 + ' с');
          const speeds = [];
          for (const [key,label,min] of [['workSpeedKmh','Работа, км/ч',0.001],['restSpeedKmh','Отдых, км/ч',0]]) {
            const input = el('input'), wrapper = el('label',label);
            input.dataset.intervalEdit = key;
            Object.assign(input,{type:'number',step:'any',inputMode:'decimal',min,max:1000,
              value:phase.speeds?.[key] ?? '',placeholder:'Неизвестно',required:!!phase.speeds});
            wrapper.append(input);
            row.append(wrapper);
            speeds.push(input);
            input.onchange = () => {
              const [work,rest] = speeds;
              if (!input.reportValidity()) return;
              if (!work.value || !rest.value) {
                summary.textContent = 'Для изменения укажи обе скорости.';
                return;
              }
              if (work.reportValidity() && rest.reportValidity() &&
                  update(fact,'speeds',{workSpeedKmh:work.valueAsNumber,restSpeedKmh:rest.valueAsNumber})) refresh();
            };
          }
        }
        const status = el('select');
        status.append(new Option('Исходный статус', ''));
        for (const key of ['completed','interrupted','skipped']) status.add(new Option(phaseStatus[key], key));
        field('Статус', 'status', status, result.correction?.status, node => node.value);
        groupNode.append(row);
      }
      rows.append(groupNode);
    }
  }

  Hybrid.createIntervalView = createIntervalView;
  Hybrid.renderIntervalEdit = renderIntervalEdit;
})();
