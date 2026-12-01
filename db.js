'use strict';
(() => {
  let connection, revision;
  let writes = Promise.resolve();
  const path = new URL('./', document.baseURI).pathname;
  const revisionKey = '__revision';
  const conflictPrefix = '__conflict:';

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('hybrid-training:' + path, 2);
      let blocked = false;
      request.onupgradeneeded = event => {
        if (blocked) { request.transaction.abort(); return; }
        const db = request.result;
        if (event.oldVersion === 0) {
          db.createObjectStore('history', { keyPath: 'id' });
          db.createObjectStore('settings');
        }
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Для обновления хранилища закрой другие вкладки дневника и открой приложение снова.'));
      };
      request.onsuccess = () => {
        if (blocked) { request.result.close(); return; }
        connection = request.result;
        revision = undefined;
        const opened = connection;
        opened.onversionchange = () => {
          opened.close();
          if (connection === opened) connection = undefined;
          window.dispatchEvent(new Event('hybrid-db-closed'));
        };
        resolve();
      };
    });
  }
  function transaction(stores, mode, callback) {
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
  function write(stores, callback) {
    const task = writes.then(async () => {
      if (!validRevision(revision)) throw new Error('Ревизия хранилища не загружена.');
      const expected = revision;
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
      });
      revision = next;
    });
    writes = task.catch(() => {});
    return task;
  }
  Hybrid.db = {
    open,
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
      const storedRevision = settings.get(revisionKey);
      return () => ({ history: history.result, draft: draft.result, backup: backup.result, editing: editing.result, catalog: catalog.result, templates: templates.result, legacySnapshot: legacySnapshot.result, revision: storedRevision.result === undefined ? 0 : storedRevision.result });
    }),
    draft: value => write(['settings'], tx => tx.objectStore('settings').put(value, 'draft')),
    finish: workout => write(['history', 'settings'], tx => {
      tx.objectStore('history').add(workout);
      tx.objectStore('settings').delete('draft');
    }),
    updateWorkout: workout => write(['history','settings'], tx => {tx.objectStore('history').put(workout);tx.objectStore('settings').delete('editing')}),
    editing: value => write(['settings'],tx=>value?tx.objectStore('settings').put(value,'editing'):tx.objectStore('settings').delete('editing')),
    deleteWorkout: id => write(['history'], tx => tx.objectStore('history').delete(id)),
    import: (history, draft, catalog, templates, extra={}) => write(['history', 'settings'], tx => {
      history.forEach(workout => tx.objectStore('history').add(workout));
      for(const correction of extra.corrections||[]){
        const request=tx.objectStore('history').get(correction.before.id);
        request.onsuccess=()=>{try{
          if(correction.before.id!==correction.after.id||!request.result||JSON.stringify(Hybrid.model.validate(request.result,true))!==JSON.stringify(correction.before))throw Error('Тренировка изменилась после проверки файла. Исправления не применены.');
          tx.objectStore('history').put(correction.after);
        }catch(error){tx.operationError=error;tx.abort()}};
      }
      if (draft) tx.objectStore('settings').put(draft, 'draft');
      if (catalog) tx.objectStore('settings').put(catalog, 'catalog');
      if (templates) tx.objectStore('settings').put(templates, 'templates');
      for(const key of ['editing','legacySnapshot','backup'])if(extra[key]!=null)tx.objectStore('settings').put(extra[key],key);
    }),
    backup: value => write(['settings'], tx => tx.objectStore('settings').put(value, 'backup')),
    catalog: value => write(['settings'], tx => tx.objectStore('settings').put(value, 'catalog')),
    templates: value => write(['settings'], tx => tx.objectStore('settings').put(value, 'templates')),
    migrate: (history, draft, snapshot) => write(['history', 'settings'], tx => {
      const workouts = tx.objectStore('history'), settings = tx.objectStore('settings');
      history.forEach(workout => workouts.put(workout));
      if (draft) settings.put(draft, 'draft');
      settings.put(snapshot, 'legacySnapshot');
    }),
    saveConflict: (id, value) => {
      if (typeof id !== 'string' || !id) return Promise.reject(new Error('Некорректный идентификатор конфликтной копии.'));
      return transaction(['settings'], 'readwrite', tx => tx.objectStore('settings').put(value, conflictPrefix + id));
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
