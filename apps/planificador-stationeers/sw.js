/* Guarda la aplicación y los iconos de la wiki para usarlos sin conexión. */
const APP = 'planificador-app-v11', ICONS = 'planificador-iconos-v1';
const SHELL = ['./', 'index.html', 'app.js', 'vista3d.js', 'datos.js', 'icono.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('planificador-app-') && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (u.host === 'stationeers-wiki.com' && u.pathname.startsWith('/images/') && r.mode === 'no-cors') {
    e.respondWith(caches.open(ICONS).then(async c => {
      const hit = await c.match(r.url);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok || res.type === 'opaque') c.put(r.url, res.clone());
      return res;
    }));
  } else if (u.origin === location.origin) {
    // Primero la red, para recibir versiones nuevas; sin conexión, la copia guardada.
    e.respondWith(fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(APP).then(c => c.put(r, copy))); }
      return res;
    }).catch(() => caches.match(r, {ignoreSearch: true}).then(m => m || caches.match('index.html'))));
  }
});
