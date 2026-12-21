'use strict';
// Increase VERSION whenever any app-shell file changes.
const VERSION = 'v6.1.58';
const STORAGE_PROTOCOLS = [4, 5, 6, 7, 8, 9];
const PREFIX = 'hybrid-training:' + self.registration.scope + ':';
const RECOVERY = self.location.pathname.endsWith('/recovery-service-worker.js');
const CACHE = PREFIX + VERSION + (RECOVERY ? '-recovery' : '');
const SHELL = ['./', './index.html', './styles.css', './data.js', './db.js', './storage-model.js', './model.js', './coach.js', './timing.js', './timer-engine.js', './interval-engine.js', './running-engine.js', './timer-session.js', './simple-stats.js', './history-facts.js', './weekly-plan.js', './weekly-storage.js', './analytics.js', './analytics-export.js', './weekly-view.js', './history-view.js', './stats-view.js', './backup.js', './full-backup.js', './app.js', './interval-view.js', './running-view.js', './recovery.html', './recovery.js', './manifest.json', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
const ASSETS = new Set(SHELL.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  // Ignore the browser's HTTP cache when a new worker warms its offline shell.
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new Request(path, { cache: 'reload' })))));
  // Updates wait until the user explicitly accepts, protecting the current editing session.
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'RECOVERY_READY' && event.ports[0]) {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      const results = await Promise.all(SHELL.map(file => cache.match(file)));
      event.ports[0].postMessage(results.every(Boolean) &&
        (event.data.protocol === undefined ? true : STORAGE_PROTOCOLS.includes(event.data.protocol) ? event.data.protocol : false));
    })().catch(() => event.ports[0].postMessage(false)));
  }
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  // App-shell only: do not cache exported data, arbitrary URLs, or any requests outside this repository.
  if (event.request.mode === 'navigate') {
    const entry = RECOVERY || url.pathname === new URL('./recovery.html', self.registration.scope).pathname
      ? './recovery.html' : './index.html';
    event.respondWith(caches.open(CACHE).then(cache => cache.match(entry)).then(cached => cached || fetch(event.request)));
  } else if (ASSETS.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request)).then(cached => cached || fetch(event.request)));
  }
});
