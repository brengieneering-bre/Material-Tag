/* Material Tag — keeps the crew scanner's files on the phone so it opens with no signal.
 * Our own files: try the network first (so updates show up), fall back to the saved copy after a few seconds.
 * Scanner library and fonts: saved copy first, refreshed in the background.
 * The backend (script.google.com) is never cached: offline.js handles data.
 * Change VERSION when you want every phone to drop its old saved files.
 */
const VERSION = 'mt-2026-12-22';
const SHELL = ['./', 'index.html', 'yard.html', 'app.js', 'look.js', 'offline.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

const LIBS = ['https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL).then(() => Promise.all(LIBS.map(u => c.add(u).catch(() => {}))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

function networkFirst(req) {
  return new Promise(resolve => {
    let done = false;
    const fromCache = () => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : null));
    // A weak signal can hang for a long time: after 4 seconds use the saved copy.
    const t = setTimeout(() => fromCache().then(r => { if (r && !done) { done = true; resolve(r); } }), 4000);
    fetch(req).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      if (!done) { done = true; clearTimeout(t); resolve(res); }
    }).catch(() => fromCache().then(r => { if (!done) { done = true; clearTimeout(t); resolve(r || Response.error()); } }));
  });
}
function cacheFirst(req) {
  return caches.match(req).then(hit => {
    const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; }).catch(() => hit);
    return hit || net;
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    const name = url.pathname.split('/').pop() || '';
    // Only the crew scanner's files. The dashboard and admin always load fresh.
    if (req.mode === 'navigate' ? /^(|index\.html|yard\.html)$/.test(name) : SHELL.includes(name)) e.respondWith(networkFirst(req));
    return;
  }
  if (CDN.test(req.url)) e.respondWith(cacheFirst(req));
});
