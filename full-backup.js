'use strict';
(() => {
  const { fields, id, time, list } = Hybrid.storageModel;
  const settingsKeys = ['draft', 'backup', 'editing', 'catalog', 'templates', 'legacySnapshot', 'plans', 'references', 'preferences'];
  const maxBytes = 50 * 1024 * 1024;
  const mixed = workout => workout?.intervalVersion !== undefined;
  const mixedSettings = settings => mixed(settings?.draft) || mixed(settings?.editing?.base) ||
    mixed(settings?.editing?.workout) || Array.isArray(settings?.templates) && settings.templates.some(item => mixed(item?.workout));
  const mixedArchive = value => Boolean(value?.storageVersion !== undefined ||
    Array.isArray(value?.history) && value.history.some(mixed) || mixedSettings(value?.settings) || mixedSettings(value));
  const requiresIntervals = value => mixedArchive(value) ||
    Array.isArray(value?.conflicts) && value.conflicts.some(copy => mixedArchive(copy?.value));

  function checkArchiveProtocol(archive) {
    if (requiresIntervals(archive) && (archive?.storageVersion !== 4 || archive?.schemaVersion !== 9 ||
        archive.kind !== 'conflict' || !Array.isArray(archive.conflicts) || archive.conflicts.length)) {
      throw new Error('Для интервальной конфликтной копии требуется протокол хранилища v4.');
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

  function validateEnvelope(value, isConflict) {
    checkJson(value);
    fields(value, ['app', 'schemaVersion', 'kind', 'exportedAt', 'sourceRevision', 'history', 'settings', 'conflicts'], ['storageVersion']);
    if (value.app !== 'hybrid-training' || value.schemaVersion !== 9 ||
        value.kind !== (isConflict ? 'conflict' : 'full')) {
      throw new Error(isConflict ? 'Нужна конфликтная копия «Гибрид» версии 9.' : 'Нужен полный снимок «Гибрид» версии 9.');
    }
    if (value.storageVersion !== undefined ? value.storageVersion !== 4 : requiresIntervals(value)) {
      throw new Error('Для интервального снимка требуется протокол хранилища v4.');
    }
    if (isConflict && (!Array.isArray(value.conflicts) || value.conflicts.length)) {
      throw new Error('Конфликтная копия не может содержать вложенные копии.');
    }
    if (!Number.isSafeInteger(value.sourceRevision) || value.sourceRevision < 0) throw new Error('Некорректная ревизия снимка.');
    time(value.exportedAt);
    const { settings } = value;
    fields(settings, [], settingsKeys);
    list(value.history, 10000, workout => Hybrid.model.validate(workout, true), workout => workout.id);
    if (settings.draft != null) {
      const draft = Hybrid.model.validate(settings.draft, false, true);
      if (draft.lifecycle?.timerVersion === 1 && value.history.some(workout => workout.id === draft.lifecycle.sessionId)) {
        throw new Error('Черновик уже присутствует в истории.');
      }
    }
    if (settings.editing != null) {
      // The target may have been deleted in another tab. Preserve the orphan as recovery evidence.
      Hybrid.backup.validateEditing(settings.editing);
    }
    if (settings.catalog !== undefined) list(settings.catalog, 10000, Hybrid.backup.validateDefinition, definition => definition.id);
    if (settings.templates !== undefined) list(settings.templates, 10000, Hybrid.model.template, template => template.id);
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
    if (requiresIntervals(data)) data.storageVersion = 4;
    return validate(data);
  }

  function parse(text) {
    if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Полный снимок превышает 50 МБ.');
    return validate(JSON.parse(text));
  }

  function serialize(value) {
    const text = JSON.stringify(validate(value));
    if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Полный снимок превышает 50 МБ.');
    return text;
  }

  function fingerprint(snapshot) {
    checkJson(snapshot);
    return JSON.stringify(snapshot);
  }

  Hybrid.fullBackup = { validate, validateConflict, build, parse, serialize, fingerprint, validateLegacyMetadata,
    maxBytes, settingsKeys, mixed, mixedSettings, requiresIntervals, checkArchiveProtocol };
})();
