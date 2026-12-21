'use strict';
(() => {
  let connection, revision;
  let writes = Promise.resolve();
  const path = new URL('./', document.baseURI).pathname;
  const revisionKey = '__revision';
  const conflictPrefix = '__conflict:';

  const name = 'hybrid-training:' + path;
  const settingsKeys = () => Hybrid.fullBackup.settingsKeys;
  const stores = ['history', 'settings'];
  let opening;
  let recoveryMode = false;

  function connect(opened) {
    connection = opened;
    revision = undefined;
    opened.onclose = () => {
      if (connection === opened) {
        connection = undefined;
        revision = undefined;
        window.dispatchEvent(new Event('hybrid-db-closed'));
      }
    };
    opened.onversionchange = () => { opened.close(); opened.onclose(); };
  }

  function requestOpen(version, upgrade) {
    return new Promise((resolve, reject) => {
      const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
      let cancelled = false;
      let failure;
      request.onblocked = () => {
        cancelled = true;
        reject(Object.assign(new Error('Для обновления хранилища закрой другие вкладки дневника и повтори попытку.'), { code: 'UPGRADE_BLOCKED' }));
      };
      request.onupgradeneeded = event => {
        const tx = request.transaction;
        if (cancelled) { tx.abort(); return; }
        try { upgrade(event.oldVersion, request.result, tx, error => { failure = error; tx.abort(); }); }
        catch (error) { failure = error; tx.abort(); }
      };
      request.onerror = () => reject(failure || request.error);
      request.onsuccess = () => {
        if (cancelled) { request.result.close(); return; }
        resolve(request.result);
      };
    });
  }

  function withOpen(task) {
    if (opening) return Promise.reject(new Error('Хранилище уже открывается.'));
    opening = task().finally(() => { opening = undefined; });
    return opening;
  }

  function createStores(db) {
    db.createObjectStore('history', { keyPath: 'id' });
    db.createObjectStore('settings');
  }

  function open({ recovery = false, protocol } = {}) {
    if (recoveryMode && !recovery) return deniedInRecovery();
    return withOpen(async () => {
      // A recovery entry cannot reopen this module with write permissions.
      if (recovery) recoveryMode = true;
      let missing = false;
      let opened;
      try {
        opened = await requestOpen(undefined, (old, db, tx) => {
          missing = old === 0;
          tx.abort();
        });
      } catch (error) {
        if (!missing || error.name !== 'AbortError') throw error;
      }
      if (!opened && !recovery) opened = await requestOpen(3, (old, db) => {
        if (old !== 0) throw new Error('База возникла в другой вкладке. Открой приложение снова.');
        createStores(db);
      });
      const latest = [4, 5, 6, 7, 8, 9].includes(protocol) ? protocol : 3;
      if (!opened || opened.version < (recovery ? 3 : 2) || opened.version > latest) {
        opened?.close();
        throw new Error('Эта версия хранилища не поддерживается. Для базы v1 сначала открой совместимую версию v2.');
      }
      connect(opened);
      return opened.version;
    });
  }

  function snapshotRequests(tx) {
    const settings = tx.objectStore('settings');
    const keys = settings.getAllKeys();
    const values = settings.getAll();
    const history = tx.objectStore('history').getAll();
    return { done: history, result() {
      const state = { history: history.result, conflicts: [], revision: 0 };
      for (const [i, key] of keys.result.entries()) {
        const value = values.result[i];
        if (key === revisionKey) state.revision = value;
        else if (settingsKeys().includes(key)) state[key] = value;
        else if (typeof key === 'string' && key.startsWith(conflictPrefix)) {
          state.conflicts.push({ id: key.slice(conflictPrefix.length), value });
        } else throw new Error('Неизвестный ключ хранилища. Операция остановлена.');
      }
      if (!validRevision(state.revision)) throw new Error('Повреждена ревизия хранилища.');
      return state;
    } };
  }

  function upgrade(expected) {
    if (recoveryMode) return deniedInRecovery();
    return withOpen(async () => {
      if (connection?.version !== 2) throw new Error('Переход возможен только из открытой базы v2.');
      const previous = connection;
      await writes;
      previous.close();
      connection = undefined;
      revision = undefined;
      let upgraded = false;
      const opened = await requestOpen(3, (old, db, tx, abort) => {
        upgraded = true;
        if (old !== 2) throw new Error('Исходная версия базы изменилась.');
        const snapshot = snapshotRequests(tx);
        snapshot.done.onsuccess = () => {
          try {
            const actual = snapshot.result();
            if (Hybrid.fullBackup.fingerprint(actual) !== expected || actual.revision === Number.MAX_SAFE_INTEGER) {
              throw new Error('Данные изменились после экспорта. Подготовь новую резервную копию.');
            }
            // Existing data is already model v2. The database version is the migration marker.
            tx.objectStore('settings').put(actual.revision + 1, revisionKey);
          } catch (error) { abort(error); }
        };
      });
      if (!upgraded) {
        opened.close();
        throw new Error('База уже обновлена другой вкладкой. Открой приложение снова.');
      }
      connect(opened);
      return opened.version;
    });
  }
  function enableProtocol(protocol, { requireEmpty = false } = {}, commitUpgrade) {
    if (recoveryMode) return deniedInRecovery();
    return withOpen(async () => {
      await writes;
      if (![4, 5, 6, 7, 8, 9].includes(protocol)) throw protocolError(protocol);
      if (connection?.version >= protocol) {
        if (commitUpgrade) throw protocolUpgradeConflict();
        return;
      }
      if (![3, 4, 5, 6, 7, 8].includes(connection?.version) || !validRevision(revision)) throw protocolError(protocol);
      const previous = connection;
      const previousVersion = previous.version;
      const expected = revision;
      if (requireEmpty) {
        const state = await transaction(stores, 'readonly', tx => snapshotRequests(tx).result);
        if (connection !== previous || state.revision !== expected) throw protocolUpgradeConflict();
        if (restoreOccupied(state)) throw restoreOccupiedError();
      }
      previous.close();
      connection = undefined;
      revision = undefined;
      let upgraded = false;
      const opened = await requestOpen(protocol, (old, db, tx, abort) => {
        if (old !== previousVersion) throw protocolUpgradeConflict();
        const settings = tx.objectStore('settings');
        const snapshot = requireEmpty ? snapshotRequests(tx) : null;
        const request = settings.get(revisionKey);
        request.onsuccess = () => {
          try {
            const actual = request.result === undefined ? 0 : request.result;
            const state = snapshot?.result();
            if (actual !== expected || expected === Number.MAX_SAFE_INTEGER ||
                state && restoreOccupied(state)) throw protocolUpgradeConflict();
            if (commitUpgrade) commitUpgrade(tx, state);
            settings.put(expected + 1, revisionKey);
            upgraded = true;
          } catch (error) { abort(error); }
        };
      });
      if (!upgraded) {
        opened.close();
        throw protocolUpgradeConflict();
      }
      connect(opened);
      adoptRevision(expected + 1);
    });
  }
  function protocolError(protocol) {
    return Error('Для записи требуется хранилище v' + protocol + ' и совместимый режим восстановления.');
  }
  function protocolUpgradeConflict() {
    return Object.assign(Error('Хранилище изменилось до обновления протокола.'), { code: 'REVISION_CONFLICT' });
  }
  async function protocolWrite(required, operation) {
    if (required && !(connection?.version >= required)) throw protocolError(required);
    return operation();
  }
  function transaction(stores, mode, callback, exportMarker = false) {
    // Includes non-OCC conflict archive writes, which also use this primitive.
    if (recoveryMode && mode !== 'readonly' && !exportMarker) return deniedInRecovery();
    return new Promise((resolve, reject) => {
      try {
        if (!connection) throw new Error('Хранилище закрыто или обновлено в другой вкладке. Сохрани локальные изменения и открой приложение снова.');
        const tx = connection.transaction(stores, mode);
        let result;
        tx.oncomplete = () => {
          try { resolve(typeof result === 'function' ? result() : result); }
          catch (error) { reject(error); }
        };
        tx.onabort = () => reject(tx.operationError || tx.error || new Error('Не удалось сохранить данные.'));
        try { result = callback(tx); }
        catch (error) { tx.operationError = error; tx.abort(); }
      } catch (error) { reject(error); }
    });
  }
  function validRevision(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }
  function adoptRevision(value) {
    if (!validRevision(value)) throw new Error('Некорректная ревизия хранилища.');
    revision = value;
  }
  // Check and update the revision in the same readwrite transaction as the data.
  // Queue writes in this tab so successive calls observe the revision of the preceding commit.
  function deniedInRecovery() {
    return Promise.reject(new Error('Режим восстановления разрешает только запись даты проверенного экспорта.'));
  }
  function write(stores, callback, exportMarker = false, snapshotRevision) {
    if (recoveryMode && !exportMarker) return deniedInRecovery();
    const task = writes.then(async () => {
      const expected = snapshotRevision === undefined ? revision : snapshotRevision;
      if (!validRevision(expected)) throw new Error('Ревизия хранилища не загружена.');
      const opened = connection;
      const next = await transaction([...new Set([...stores, 'settings'])], 'readwrite', tx => {
        const settings = tx.objectStore('settings');
        const request = settings.get(revisionKey);
        request.onsuccess = () => {
          try {
            const actual = request.result === undefined ? 0 : request.result;
            if (!validRevision(actual)) throw new Error('Повреждена ревизия хранилища.');
            if (actual !== expected) {
              const error = new Error('Данные изменены в другой вкладке. Локальные изменения требуют восстановления.');
              error.code = 'REVISION_CONFLICT';
              error.expectedRevision = expected;
              error.actualRevision = actual;
              throw error;
            }
            if (actual === Number.MAX_SAFE_INTEGER) throw new Error('Достигнут предел ревизии хранилища.');
            callback(tx);
            settings.put(actual + 1, revisionKey);
          } catch (error) { tx.operationError = error; tx.abort(); }
        };
        return () => expected + 1;
      }, exportMarker);
      if (connection !== opened) throw new Error('Соединение с хранилищем изменилось. Загрузи актуальные данные.');
      revision = next;
    });
    writes = task.catch(() => {});
    return task;
  }
  function hasUserSetting(state, key) {
    if (!Object.hasOwn(state, key) || key === 'backup' || state[key] == null) return false;
    if (['catalog', 'templates', 'plans', 'references'].includes(key) && Array.isArray(state[key])) {
      return state[key].length > 0;
    }
    if (key === 'preferences') return Object.keys(state[key]).length > 0;
    return true;
  }
  function restoreOccupied(state) {
    return state.history.length || state.conflicts.length || settingsKeys().some(key => hasUserSetting(state, key));
  }
  function restoreOccupiedError() {
    return Object.assign(Error('Полное восстановление доступно только в пустой базе.'), { code: 'RESTORE_OCCUPIED' });
  }

  function restore(snapshot) {
    if (recoveryMode) return deniedInRecovery();
    if (!(connection?.version >= 3)) return Promise.reject(new Error('Для восстановления JSON v9 нужна база v3 или новее.'));
    const data = Hybrid.fullBackup.validate(snapshot);
    const protocol = Hybrid.fullBackup.requiredProtocol(data);
    const apply = (tx, state) => {
      if (restoreOccupied(state)) throw restoreOccupiedError();
      const history = tx.objectStore('history'), settings = tx.objectStore('settings');
      for (const workout of data.history) history.add(workout);
      for (const key of settingsKeys()) {
        if (Object.hasOwn(data.settings, key)) settings.put(data.settings[key], key);
        else if (Object.hasOwn(state, key)) settings.delete(key);
      }
      for (const copy of data.conflicts) settings.add(copy.value, conflictPrefix + copy.id);
    };
    if (protocol > connection.version) return enableProtocol(protocol, { requireEmpty: true }, apply);
    return write(stores, tx => {
      const current = snapshotRequests(tx);
      current.done.onsuccess = () => {
        try { apply(tx, current.result()); }
        catch (error) { tx.operationError = error; tx.abort(); }
      };
    });
  }
  function finish(workout) {
    return protocolWrite(Hybrid.fullBackup.workoutProtocol(workout), () => write(['history', 'settings'], tx => {
      const history = tx.objectStore('history'), settings = tx.objectStore('settings');
      const sessionId = workout.lifecycle?.timerVersion === 1 ? workout.lifecycle.sessionId : null;
      const current = sessionId ? settings.get('draft') : null;
      const existing = history.get(workout.id);
      existing.onsuccess = () => {
        try {
          if (sessionId && (workout.id !== sessionId || workout.lifecycle.state !== 'finished')) {
            throw Error('Некорректное завершение тренировки.');
          }
          if (existing.result && JSON.stringify(existing.result) === JSON.stringify(workout)) {
            throw Object.assign(new Error('Тренировка уже сохранена.'), { code: 'ALREADY_FINISHED' });
          }
          const lifecycle = current?.result?.lifecycle;
          if (existing.result || sessionId && (lifecycle?.sessionId !== sessionId ||
              lifecycle.timerVersion !== 1 || lifecycle.state === 'recoveryRequired' ||
              current.result.intervalVersion !== workout.intervalVersion ||
              current.result.runningVersion !== workout.runningVersion)) {
            throw Error('Сохранённый черновик не соответствует завершаемой тренировке.');
          }
          history.add(workout);
          settings.delete('draft');
        } catch (error) { tx.operationError = error; tx.abort(); }
      };
    })).catch(error => {
      if (error.code === 'ALREADY_FINISHED') return { alreadyFinished: true };
      throw error;
    });
  }

  const draftSessionId = draft => draft?.lifecycle?.timerVersion === 1 ? draft.lifecycle.sessionId : null;
  const draftIdConflict = () => Object.assign(
    new Error('Тренировка с ID активного черновика уже есть в истории или импортируемом файле.'),
    { code: 'DRAFT_ID_CONFLICT' }
  );

  function checkedRequest(tx, request, apply) {
    request.onsuccess = () => {
      try { apply(request.result); }
      catch (error) { tx.operationError = error; tx.abort(); }
    };
  }

  function checkRestoredDraft(tx, draft, apply) {
    const sessionId = draftSessionId(draft);
    if (!sessionId) { apply(); return; }
    checkedRequest(tx, tx.objectStore('history').get(sessionId), existing => {
      if (existing) throw draftIdConflict();
      apply();
    });
  }

  function restoreDraft(draft, archiveId, archive) {
    return protocolWrite(Math.max(Hybrid.fullBackup.workoutProtocol(draft), Hybrid.fullBackup.requiredProtocol(archive)), () =>
      saveDraftWithArchive(draft, archiveId, archive));
  }
  function saveDraftWithArchive(draft, archiveId, archive) {
    Hybrid.fullBackup.checkArchiveProtocol(archive);
    return write(stores, tx => checkRestoredDraft(tx, draft, () => {
      const settings = tx.objectStore('settings');
      settings.add(archive, conflictPrefix + archiveId);
      settings.put(draft, 'draft');
    }));
  }

  Hybrid.db = {
    open,
    upgrade,
    enableProtocol,
    restore,
    restoreDraft,
    version: () => connection?.version,
    revision: () => revision,
    snapshot: () => transaction(stores, 'readonly', tx => snapshotRequests(tx).result),
    adoptRevision,
    read: () => transaction(['history', 'settings'], 'readonly', tx => {
      const history = tx.objectStore('history').getAll();
      const settings = tx.objectStore('settings');
      const draft = settings.get('draft');
      const backup = settings.get('backup');
      const editing = settings.get('editing');
      const catalog = settings.get('catalog');
      const templates = settings.get('templates');
      const legacySnapshot = settings.get('legacySnapshot');
      const planning = ['plans', 'references', 'preferences'].map(key => [key, settings.get(key)]);
      const storedRevision = settings.get(revisionKey);
      return () => ({ history: history.result, draft: draft.result, backup: backup.result, editing: editing.result,
        catalog: catalog.result, templates: templates.result, legacySnapshot: legacySnapshot.result,
        revision: storedRevision.result === undefined ? 0 : storedRevision.result,
        ...Object.fromEntries(planning.filter(([, request]) => request.result !== undefined)
          .map(([key, request]) => [key, request.result])) });
    }),
    weekly: change => {
      const data = Hybrid.weeklyStorage.settings(change);
      const protocol = Hybrid.fullBackup.planProtocol(data);
      const save = tx => {
        const settings = tx.objectStore('settings');
        for (const [key, entry] of Object.entries(data)) settings.put(entry, key);
      };
      if (protocol && connection?.version < protocol) return enableProtocol(protocol, undefined, save);
      return protocolWrite(Math.max(3, protocol), () => write(['settings'], save));
    },
    draft: value => protocolWrite(Hybrid.fullBackup.workoutProtocol(value), () =>
      write(['settings'], tx => tx.objectStore('settings').put(value, 'draft'))),
    finish,
    updateWorkout: workout => protocolWrite(Hybrid.fullBackup.workoutProtocol(workout), () =>
      write(['history', 'settings'], tx => {
        const history = tx.objectStore('history');
        checkedRequest(tx, history.get(workout.id), existing => {
          if (existing?.runningVersion === 1 || workout.runningVersion === 1) {
            if (!existing) throw Error('Завершённая пробежка отсутствует в истории.');
            Hybrid.backup.checkRunningHistory(Hybrid.model.validateStored(existing, true), Hybrid.model.validate(workout, true));
          }
          history.put(workout);
          tx.objectStore('settings').delete('editing');
        });
      })),
    editing: (value, snapshotRevision) => {
      const protocol = Hybrid.fullBackup.settingsProtocol({editing:value});
      const save = tx => value ? tx.objectStore('settings').put(value, 'editing') : tx.objectStore('settings').delete('editing');
      if (snapshotRevision === undefined && protocol && connection?.version < protocol)
        return enableProtocol(protocol, undefined, save);
      return protocolWrite(protocol, () => write(['settings'], save, false, snapshotRevision));
    },
    deleteWorkout: id => write(['history'], tx => tx.objectStore('history').delete(id)),
    import: (history, draft, catalog, templates, extra={}) => protocolWrite(
      Math.max(Hybrid.fullBackup.listProtocol(history), Hybrid.fullBackup.listProtocol(extra.corrections, item => item.after),
        Hybrid.fullBackup.settingsProtocol({draft,templates,editing:extra.editing})), () => write(stores, tx => {
      const workouts = tx.objectStore('history'), settings = tx.objectStore('settings');
      const corrections = extra.corrections || [];
      const incomingIds = new Set([...history.map(workout => workout.id), ...corrections.map(({after}) => after.id)]);
      const apply = () => {
        history.forEach(workout => workouts.add(workout));
        for (const correction of corrections) {
          checkedRequest(tx, workouts.get(correction.before.id), existing => {
            if (correction.before.id !== correction.after.id || !existing ||
                JSON.stringify(Hybrid.model.validateStored(existing, true)) !== JSON.stringify(correction.before)) {
              throw Error('Тренировка изменилась после проверки файла. Исправления не применены.');
            }
            workouts.put(correction.after);
          });
        }
        if (draft) settings.put(draft, 'draft');
        if (catalog) settings.put(catalog, 'catalog');
        if (templates) settings.put(templates, 'templates');
        for (const key of ['editing', 'legacySnapshot', 'backup']) if (extra[key] != null) settings.put(extra[key], key);
      };
      checkedRequest(tx, settings.get('draft'), current => {
        if (incomingIds.has(draftSessionId(current)) || incomingIds.has(draftSessionId(draft))) throw draftIdConflict();
        checkRestoredDraft(tx, draft, apply);
      });
    })),
    backup: value => {
      if (recoveryMode) Hybrid.storageModel.time(value);
      return write(['settings'], tx => tx.objectStore('settings').put(value, 'backup'), true);
    },
    catalog: value => write(['settings'], tx => tx.objectStore('settings').put(value, 'catalog')),
    templates: value => protocolWrite(Hybrid.fullBackup.settingsProtocol({templates:value}), () =>
      write(['settings'], tx => tx.objectStore('settings').put(value, 'templates'))),
    migrate: (history, draft, snapshot, snapshotRevision) => protocolWrite(
      Math.max(Hybrid.fullBackup.listProtocol(history), Hybrid.fullBackup.workoutProtocol(draft)), () => write(['history', 'settings'], tx => {
      const workouts = tx.objectStore('history'), settings = tx.objectStore('settings');
      history.forEach(workout => workouts.put(workout));
      if (draft) settings.put(draft, 'draft');
      settings.put(snapshot, 'legacySnapshot');
    }, false, snapshotRevision)),
    saveConflict: (id, value) => {
      if (typeof id !== 'string' || !id) return Promise.reject(new Error('Некорректный идентификатор конфликтной копии.'));
      return protocolWrite(Hybrid.fullBackup.requiredProtocol(value), () => {
        Hybrid.fullBackup.checkArchiveProtocol(value);
        return transaction(['settings'], 'readwrite', tx => tx.objectStore('settings').put(value, conflictPrefix + id));
      });
    },
    readConflicts: () => transaction(['settings'], 'readonly', tx => {
      const store = tx.objectStore('settings');
      const range = IDBKeyRange.bound(conflictPrefix, conflictPrefix + '\uffff');
      const keys = store.getAllKeys(range);
      const values = store.getAll(range);
      return () => keys.result.flatMap((key, i) => typeof key === 'string' && key.startsWith(conflictPrefix) ? [{id:key.slice(conflictPrefix.length),value:values.result[i]}] : []);
    }),
    deleteConflict: id => {
      if (typeof id !== 'string' || !id) return Promise.reject(new Error('Некорректный идентификатор конфликтной копии.'));
      return transaction(['settings'], 'readwrite', tx => tx.objectStore('settings').delete(conflictPrefix + id));
    }
  };
})();
