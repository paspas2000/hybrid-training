'use strict';
(() => {
  const { db, fullBackup } = Hybrid;
  const status = document.querySelector('#recovery-status');
  const save = document.querySelector('#recovery-export');
  const record = document.querySelector('#recovery-record');
  let exported;
  let closed = false;
  window.addEventListener('hybrid-db-closed', () => {
    closed = true;
    save.disabled = record.disabled = true;
    status.textContent = 'Хранилище обновлено. Открой эту страницу снова.';
  });

  save.onclick = async () => {
    save.disabled = record.disabled = true;
    exported = undefined;
    try {
      const current = await db.snapshot();
      const data = fullBackup.build(current, new Date().toISOString());
      const text = fullBackup.serialize(data);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'hybrid-training-recovery.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      exported = data;
      record.disabled = closed;
      status.textContent = 'Проверь, что файл сохранён и доступен.';
    } catch (error) {
      status.textContent = error.message;
    } finally { save.disabled = closed; }
  };

  record.onclick = async () => {
    if (!exported) return;
    const { exportedAt, sourceRevision } = exported;
    exported = undefined;
    save.disabled = record.disabled = true;
    try {
      db.adoptRevision(sourceRevision);
      await db.backup(exportedAt);
      status.textContent = 'Дата экспорта сохранена.';
    } catch (error) {
      status.textContent = error.message;
    } finally { save.disabled = closed; }
  };

  db.open({ recovery: true, protocol: 4 }).then(async () => {
    const data = await db.snapshot();
    status.textContent = 'Доступно тренировок: ' + data.history.length + '.';
    save.disabled = closed;
  }).catch(error => { status.textContent = error.message; });
})();
