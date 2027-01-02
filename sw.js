// Opens from the saved copy. When this file changes, the new version is saved in the background and used on the next launch.
// All files of a version are saved together, so the app never mixes versions.
// Raise the number in CACHE on every release, here and in VERSION, in app.js. The Android app reads it from here.
// 1.0.1 is a fix, 1.1.0 has something new, 2.0.0 changes the way of using the app.
const CACHE = 'speakstill-app-1.0.7';
const FILES = ['./', 'style.css', 'theme.js', 'i18n.js', 'native.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))
    .then(() => self.skipWaiting())
));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('speakstill-app-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || !r.url.startsWith(self.registration.scope)) return; // never touches ElevenLabs
  // Only the address of the app opens the app. The other pages, such as about.html, come from the site
  if (r.mode === 'navigate' && !['', 'index.html'].includes(new URL(r.url).pathname.slice(new URL(self.registration.scope).pathname.length))) return;
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(r.mode === 'navigate' ? './' : r, {ignoreSearch: true}))
    .then(saved => saved || fetch(r)));
});
