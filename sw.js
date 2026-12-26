/* Garde l'appli disponible hors connexion. À chaque mise à jour : monter VERSION ici et dans js/version.js. */
const VERSION = 'maison-1.13';   // même numéro que js/version.js
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/store.js', 'js/editor.js', 'js/icons.js', 'js/data.js', 'js/linky.js', 'js/meteo.js', 'js/version.js', 'js/config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // Google et Drive passent toujours par le réseau
  /* no-cache : toujours vérifier auprès de GitHub, pour ne jamais mélanger les fichiers de deux versions. */
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
