// Offline shell cache. API calls and media are never cached here.
const CACHE = 'recap-studio-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/util.js', 'js/db.js', 'js/ai.js', 'js/tts.js',
  'js/media.js', 'js/engine.js', 'js/icons.js', 'js/views/home.js', 'js/views/project.js', 'js/views/editor.js',
  'js/views/audio.js', 'js/views/exports.js', 'js/views/engine.js', 'js/views/help.js', 'js/views/ui.js',
  'assets/icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request)));
});
