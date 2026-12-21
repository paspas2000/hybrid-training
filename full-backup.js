'use strict';
(() => {
  const { fields, id, time, list } = Hybrid.storageModel;
  const settingsKeys = ['draft', 'backup', 'editing', 'catalog', 'templates', 'legacySnapshot', 'plans', 'references', 'preferences'];
  const maxBytes = 50 * 1024 * 1024;
  const protocols = [4, 5, 6, 7, 8, 9];
  const hasItems = (items, predicate) => Array.isArray(items) && items.some(predicate);
  const workoutProtocol = workout => {
    if (hasItems(workout?.intervalRuns, run => {
      if (hasItems(run?.phases, phase => phase?.speeds !== undefined)) return true;
      if (!hasItems(run?.results, result => result?.correction)) return false;
      const corrected = new Set(run.results.filter(r => r?.correction).map(r => r.phaseId));
      return hasItems(run.phases, phase => phase?.kind === 'rest' && corrected.has(phase.id));
    })) return 9;
    if (hasItems(workout?.intervalRuns, run => hasItems(run?.results, result => result?.correction !== undefined))) return 8;
    if (workout?.intervalVersion === 1 && hasItems(workout.intervalRuns, run => hasItems(run?.phases, phase =>
      phase?.restMs !== undefined || phase?.weightKg !== undefined || phase?.kind === 'transition' && phase.durationMs > 0))) return 7;
    return workout?.runningVersion !== undefined ? 5 : workout?.intervalVersion !== undefined ? 4 : 0;
  };
  const listProtocol = (list, getWorkout = item => item) => Array.isArray(list)
    ? list.reduce((version, item) => Math.max(version, workoutProtocol(getWorkout(item))), 0) : 0;
  const planProtocol = settings => hasItems(settings?.plans, plan =>
    hasItems(plan?.revisions, revision => {
      const seen = new Set();
      return hasItems(revision?.goals, goal => {
        const key = JSON.stringify([goal?.exerciseId, goal?.block, goal?.mode]);
        if (seen.has(key) || goal?.mode === 'sprints' || goal?.intensity?.workSpeedKmh !== undefined) return true;
        seen.add(key);
        return false;
      });
    })) ? 9 : hasItems(settings?.plans, plan =>
    hasItems(plan?.revisions, revision => hasItems(revision?.goals, goal => goal?.block !== undefined))) ? 6 : 0;
  const settingsProtocol = settings => Math.max(planProtocol(settings), workoutProtocol(settings?.draft), workoutProtocol(settings?.editing?.base),
    workoutProtocol(settings?.editing?.workout), listProtocol(settings?.templates, item => item?.workout));
  const archiveProtocol = value => Math.max(protocols.includes(value?.storageVersion) ? value.storageVersion : 0,
    listProtocol(value?.history), settingsProtocol(value?.settings), settingsProtocol(value));
  const requiredProtocol = value => Array.isArray(value?.conflicts)
    ? value.conflicts.reduce((version, copy) => Math.max(version, archiveProtocol(copy?.value)), archiveProtocol(value))
    : archiveProtocol(value);
  const protocolError = version => new Error('Для снимка требуется протокол хранилища v' + version + '.');

  function checkArchiveProtocol(archive) {
    if (archive?.storageVersion !== undefined && !protocols.includes(archive.storageVersion)) throw protocolError(archive.storageVersion);
    const protocol = requiredProtocol(archive);
    if (protocol && (archive?.storageVersion !== protocol || archive?.schemaVersion !== 9 ||
        archive.kind !== 'conflict' || !Array.isArray(archive.conflicts) || archive.conflicts.length)) {
      throw protocolError(protocol);
    }
  }

  function checkJson(value, depth = 0, budget = { left: 2000000 }) {
    if (depth > 40 || --budget.left < 0) throw new Error('Снимок слишком сложный.');
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return;
    if (!value || typeof value !== 'object') throw new Error('Снимок содержит значения, не представимые в JSON.');
    if (!Array.isArray(value) && ![null, Object.prototype].includes(Object.getPrototypeOf(value))) {
      throw new Error('Снимок содержит значения, не представимые в JSON.');
    }
    for (const [key, entry] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Недопустимый ключ снимка.');
      checkJson(entry, depth + 1, budget);
    }
  }

  function validateLegacyMetadata(legacySnapshot, lastBackup) {
    if (lastBackup != null) time(lastBackup);
    if (legacySnapshot == null || typeof legacySnapshot === 'string') return;
    if (typeof legacySnapshot !== 'object' || Array.isArray(legacySnapshot)) {
      throw new Error('Некорректный архив старой истории.');
    }
    // Match the depth budget of settings.legacySnapshot in the full envelope.
    checkJson(legacySnapshot, 2);
  }

  function validateEnvelope(value, isConflict, stored = false) {
    const validateWorkout = stored ? Hybrid.model.validateStored : Hybrid.model.validate;
    checkJson(value);
    fields(value, ['app', 'schemaVersion', 'kind', 'exportedAt', 'sourceRevision', 'history', 'settings', 'conflicts'], ['storageVersion']);
    if (value.app !== 'hybrid-training' || value.schemaVersion !== 9 ||
        value.kind !== (isConflict ? 'conflict' : 'full')) {
      throw new Error(isConflict ? 'Нужна конфликтная копия «Гибрид» версии 9.' : 'Нужен полный снимок «Гибрид» версии 9.');
    }
    if (value.storageVersion !== undefined && !protocols.includes(value.storageVersion)) throw protocolError(value.storageVersion);
    const protocol = requiredProtocol(value);
    if (protocol && value.storageVersion !== protocol) throw protocolError(protocol);
    if (isConflict && (!Array.isArray(value.conflicts) || value.conflicts.length)) {
      throw new Error('Конфликтная копия не может содержать вложенные копии.');
    }
    if (!Number.isSafeInteger(value.sourceRevision) || value.sourceRevision < 0) throw new Error('Некорректная ревизия снимка.');
    time(value.exportedAt);
    const { settings } = value;
    fields(settings, [], settingsKeys);
    list(value.history, 10000, workout => validateWorkout(workout, true), workout => workout.id);
    if (settings.draft != null) {
      const draft = validateWorkout(settings.draft, false, true);
      if (draft.lifecycle?.timerVersion === 1 && value.history.some(workout => workout.id === draft.lifecycle.sessionId)) {
        throw new Error('Черновик уже присутствует в истории.');
      }
    }
    if (settings.editing != null) {
      // The target may have been deleted in another tab. Preserve the orphan as recovery evidence.
      Hybrid.backup.validateEditing(settings.editing, validateWorkout);
    }
    if (settings.catalog !== undefined) list(settings.catalog, 10000, Hybrid.backup.validateDefinition, definition => definition.id);
    if (settings.templates !== undefined) list(settings.templates, 10000, stored ? Hybrid.model.templateStored : Hybrid.model.template, template => template.id);
    validateLegacyMetadata(settings.legacySnapshot, settings.backup);
    for (const key of ['plans', 'references', 'preferences']) {
      if (settings[key] !== undefined) Hybrid.storageModel[key](settings[key]);
    }
    list(value.conflicts, 10000, copy => {
      fields(copy, ['id', 'value']);
      id(copy.id);
      const archive = copy.value;
      const isV9 = archive?.schemaVersion === 9 && archive.kind === 'conflict' &&
        Array.isArray(archive.conflicts) && !archive.conflicts.length;
      if (archive?.app !== 'hybrid-training' || (archive.schemaVersion !== 8 && !isV9) || !Array.isArray(archive.history)) {
        throw new Error('Некорректная конфликтная копия.');
      }
      time(copy.value.exportedAt);
      // An archive may contain an unfinished input. Preserve the bytes and
      // validate the workout only if the user later applies the archive.
      checkArchiveProtocol(archive);
    }, copy => copy.id);
    return value;
  }

  const validate = value => validateEnvelope(value, false);
  const validateConflict = value => validateEnvelope(value, true);

  function build(snapshot, exportedAt) {
    const settings = {};
    for (const key of settingsKeys) if (Object.hasOwn(snapshot, key)) settings[key] = snapshot[key];
    const data = {
      app: 'hybrid-training', schemaVersion: 9, kind: 'full', exportedAt,
      sourceRevision: snapshot.revision, history: snapshot.history, settings, conflicts: snapshot.conflicts
    };
    const protocol = requiredProtocol(data);
    if (protocol) data.storageVersion = protocol;
    return validateEnvelope(data, false, true);
  }

  function parse(text) {
    if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Полный снимок превышает 50 МБ.');
    return validate(JSON.parse(text));
  }

  function serialize(value) {
    const text = JSON.stringify(validateEnvelope(value, false, true));
    if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Полный снимок превышает 50 МБ.');
    return text;
  }

  function fingerprint(snapshot) {
    checkJson(snapshot);
    return JSON.stringify(snapshot);
  }

  Hybrid.fullBackup = { validate, validateConflict, build, parse, serialize, fingerprint, validateLegacyMetadata,
    maxBytes, settingsKeys, workoutProtocol, listProtocol, settingsProtocol, planProtocol, requiredProtocol, checkArchiveProtocol };
})();
