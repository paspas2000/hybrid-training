'use strict';

(() => {
  const preference = 'hybrid-running-start-speed';
  const displayNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const decimal = value => {
    const text = value.trim();
    return /^\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
  };
  const time = ms => Hybrid.model.formatDuration(Math.floor(ms / 1000));
  const metric = (value, unit) => value === null ? '—' : displayNumber.format(value) + ' ' + unit;
  const speedAfter = (speed, delta) => Number((speed + delta).toPrecision(15));

  function createRunningView({ snapshot, read, command }) {
    const $ = id => document.getElementById('running-' + id);
    const root = $('workspace');
    const startSpeed = $('start-speed');
    const fields = [$('correct-time'), $('correct-distance')];
    const steps = [...$('speed-steps').querySelectorAll('button')];
    const speedValid = Hybrid.runningEngine.speedValid;
    const deltas = [];
    let pending = false;
    let setupAfter;
    let correctionRun;
    let savedFields = [];

    function setText(id, text) {
      const node = $(id);
      if (node.textContent !== text) node.textContent = text;
    }

    function error(message = '') {
      setText('error', message);
      $('error').hidden = !message;
    }

    function values() {
      return fields.map(field => field.value);
    }

    function hasEdits(run) {
      return !!run && run.id === correctionRun && values().some((value, i) => value !== savedFields[i]);
    }

    function syncCorrections(run) {
      const saved = run.corrections;
      const next = [
        saved?.activeMs == null ? '' : Hybrid.model.formatDuration(saved.activeMs / 1000),
        saved?.distanceM == null ? '' : String(saved.distanceM).replace('.', ',')
      ];
      const newRun = correctionRun !== run.id;
      fields.forEach((field, i) => {
        if (newRun || !pending && field.value === savedFields[i] && field.value !== next[i]) field.value = next[i];
      });
      correctionRun = run.id;
      savedFields = next;
    }

    function refresh() {
      const { visible, enabled, run, view, recoveryRequired } = snapshot();
      const session = !!run && (run.status !== 'finished' || setupAfter !== run.id);
      root.hidden = !visible;
      root.parentElement.toggleAttribute('data-running-focus', visible && session);
      if (!visible) return;

      $('setup').hidden = session;
      $('session').hidden = !session;
      $('wait').hidden = !pending;
      const locked = !enabled || pending || recoveryRequired;
      $('start').disabled = locked;
      startSpeed.readOnly = !enabled && !pending;
      if (!session) return;

      const finished = run.status === 'finished';
      const running = run.status === 'running';
      $('session').dataset.status = run.status;
      setText('state', { running: 'Бег на дорожке', paused: 'Пауза', recoveryRequired: 'Отсчёт прерван',
        finished: 'Итоги пробежки' }[run.status]);
      $('speed-steps').hidden = finished;
      $('speed-metric').hidden = finished;
      $('actions').hidden = finished;
      $('correction').hidden = !finished;
      $('new').hidden = !finished;
      $('incomplete').hidden = !run.incomplete;
      $('toggle').disabled = locked;
      $('finish').disabled = locked;
      $('new').disabled = locked;
      setText('toggle', running ? 'Пауза' : 'Продолжить');
      for (const step of steps) {
        step.disabled = !running || recoveryRequired || !enabled && !pending ||
          !pending && !speedValid(speedAfter(view?.speedKmh, Number(step.dataset.delta)));
      }

      if (view) {
        const { calculated } = view;
        setText('time', time(calculated.activeMs));
        setText('speed', metric(view.speedKmh, 'км/ч'));
        setText('distance', metric(calculated.distanceM / 1000, 'км'));
        setText('average', metric(calculated.averageSpeedKmh, 'км/ч'));
        setText('pace', calculated.paceSecPerKm === null ? '—' :
          Hybrid.model.formatDuration(Math.round(calculated.paceSecPerKm)) + ' мин/км');
      }
      if (finished) {
        syncCorrections(run);
        const edited = hasEdits(run);
        $('save').disabled = locked || !edited;
        for (const field of fields) field.readOnly = !enabled && !pending;
        setText('save-state', pending ? '' : edited ? 'Есть несохранённые поправки' :
          run.corrections ? 'Поправки сохранены' : '');
      }
    }

    async function perform(action, focus) {
      if (pending) return;
      pending = true;
      error();
      refresh();
      let succeeded = false;
      try {
        await action();
        succeeded = true;
      } catch (problem) {
        error(problem.message);
      } finally {
        deltas.length = 0;
        pending = false;
        refresh();
      }
      if (succeeded && focus && !root.hidden) $(focus).focus({ preventScroll: true });
    }

    async function issue(type, config, current = read()) {
      if (!current || current.recoveryRequired) throw Error('Команда бега сейчас недоступна.');
      const applied = await command(current.token, type, config);
      if (!applied && !(type === 'correct' && read()?.run?.id === config.runId)) {
        throw Error('Команда бега не сохранена.');
      }
    }

    try {
      const remembered = localStorage.getItem(preference);
      if (speedValid(decimal(remembered ?? ''))) startSpeed.value = remembered;
    } catch { /* The preference is optional when storage is disabled. */ }

    startSpeed.oninput = () => {
      error();
      if (speedValid(decimal(startSpeed.value))) {
        try { localStorage.setItem(preference, startSpeed.value.trim()); } catch { /* Preference only. */ }
      }
    };
    $('setup').onsubmit = event => {
      event.preventDefault();
      const speedKmh = decimal(startSpeed.value);
      if (!speedValid(speedKmh)) {
        error('Введи начальную скорость больше нуля, в км/ч.');
        startSpeed.focus();
        return;
      }
      perform(() => issue('start', { speedKmh }), 'toggle');
    };
    for (const step of steps) {
      step.onclick = () => {
        deltas.push(Number(step.dataset.delta));
        perform(async () => {
          const runId = read()?.run?.id;
          while (deltas.length) {
            const current = read();
            if (!runId || current?.run?.id !== runId || current.run.status !== 'running' || !current.view) {
              throw Error('Скорость можно менять во время бега.');
            }
            const speedKmh = speedAfter(current.view.speedKmh, deltas.shift());
            if (!speedValid(speedKmh)) {
              error('Скорость должна оставаться в допустимом диапазоне.');
              continue;
            }
            await issue('setSpeed', { speedKmh }, current);
          }
        });
      };
    }
    $('toggle').onclick = () => {
      const current = read();
      const type = current?.run?.status === 'running' ? 'pause' : 'resume';
      perform(() => issue(type, undefined, current), 'toggle');
    };
    $('finish').onclick = () => perform(() => issue('finish'), 'state');
    $('new').onclick = () => {
      const { run } = snapshot();
      if (hasEdits(run) && !confirm('Начать новую пробежку без сохранения поправок?')) return;
      correctionRun = undefined;
      setupAfter = run.id;
      error();
      refresh();
      startSpeed.focus({ preventScroll: true });
    };
    for (const field of fields) field.oninput = () => { error(); refresh(); };
    $('correction').onsubmit = event => {
      event.preventDefault();
      const { run } = snapshot();
      perform(async () => {
        const [duration, distance] = values().map(value => value.trim());
        const activeMs = duration === savedFields[0] ? run.corrections?.activeMs ?? null :
          duration ? Math.round(Hybrid.model.parseDuration(duration) * 1000) : null;
        const distanceM = distance === savedFields[1] ? run.corrections?.distanceM ?? null :
          distance ? decimal(distance) : null;
        if (distanceM !== null && (!Number.isFinite(distanceM) || distanceM < 0)) {
          throw Error('Введи дистанцию в метрах.');
        }
        await issue('correct', { runId: run.id, activeMs, distanceM });
        // Keep edits made after submission. Normalize only the submitted values.
        if (fields[0].value.trim() === duration) fields[0].value =
          activeMs === null ? '' : Hybrid.model.formatDuration(activeMs / 1000);
        if (fields[1].value.trim() === distance) fields[1].value =
          distanceM === null ? '' : String(distanceM).replace('.', ',');
      });
    };
    return { refresh, hasEdits, pending: () => pending && !root.hidden };
  }

  Hybrid.createRunningView = createRunningView;
})();
