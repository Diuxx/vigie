// Affiche offline.html quand le tunnel est fermé. Rien d'autre n'est gardé :
// ni l'application, pour ne jamais ouvrir une vieille version, ni les données de l'API.
const CACHE = 'vigie-offline';
const FILES = ['/offline.html', '/offline.js', '/style.css', '/owl-pause.svg',
  ...['theme.js', 'theme.css', 'fonts.css', 'typography.css', 'components.css', 'tables.css', 'icons.css', 'workspace.css'].map((f) => `/nicolabz/${f}`), '/fonts/hanken-grotesk-latin-wght-normal.woff2'];
const TIMEOUT = 8000; // un tunnel à moitié coupé peut laisser une requête sans réponse

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const network = (request) => Promise.race([
  fetch(request),
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT)),
]);
async function networkThenCache(request, pathname) {
  try {
    const res = await network(request);
    if (res.ok) await (await caches.open(CACHE)).put(pathname, res.clone());
    return res;
  } catch { return (await caches.match(pathname)) ?? Response.error(); }
}
self.addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin) return;
  if (e.request.mode === 'navigate') e.respondWith(network(e.request).catch(async () => (await caches.match('/offline.html')) ?? Response.error()));
  else if (FILES.includes(pathname)) e.respondWith(networkThenCache(e.request, pathname));
});
