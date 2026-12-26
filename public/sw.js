// Service worker for the installed game (home screen app).
//
// Rule one: an installed copy must never get stuck on an old game or an old question bank.
// So the page itself and questions/*.json always come from the network first, and the copy
// saved here is only used when there's no connection at all. The built JS/CSS files have a
// content hash in their names, so a new release always asks for new files. All of a release's
// files (build-files.json, written by vite.config.ts) are saved together, so a game that is
// under way keeps working when a new release is published. The release before is kept too. Everything else (pictures, music, icons) is served
// from the saved copy and refreshed in the background.
//
// Only this site's own GET requests are handled. The room relay (PeerJS), Google Sheets
// columns and anything else on another site go straight to the network.

const CACHE = 'arena-quiz-v1';
const PAGE_KEY = './';
const BUILD_LIST = 'build-files.json';
const BANK = 'questions/nfl.json';
const PRECACHE = [BANK, 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(saveForOffline().catch(() => {}).then(() => self.skipWaiting()));
});

/** The first visit loads before this worker is in charge, so save the page and its files here. */
async function saveForOffline() {
  const cache = await caches.open(CACHE);
  const page = await fetch(PAGE_KEY, {cache: 'no-cache'});
  if (!page.ok) return;
  await saveBuild(cache);
  await cache.addAll(PRECACHE.map((u) => new Request(u, {cache: 'no-cache'})));
  await cache.put(PAGE_KEY, page);
}

/** Saves every JS/CSS file of the current release and drops those older than the one before. */
async function saveBuild(cache) {
  const res = await fetch(BUILD_LIST, {cache: 'no-cache'});
  if (!res.ok) return;
  const before = await cache.match(BUILD_LIST);
  const files = await res.clone().json();
  const oldFiles = before ? await before.json() : [];
  if (JSON.stringify(files) === JSON.stringify(oldFiles)) return;
  const address = (u) => new URL(u, self.registration.scope).href;
  const missing = [];
  for (const file of files) if (!(await cache.match(file))) missing.push(file);
  await cache.addAll(missing);
  const keep = new Set([...files, ...oldFiles].map(address));
  for (const key of await cache.keys()) {
    if (HASHED.test(new URL(key.url).pathname) && !keep.has(key.url)) await cache.delete(key);
  }
  await cache.put(BUILD_LIST, res);
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('arena-quiz-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Hashed build output, e.g. assets/index-B3x9_kQa.js: the same name never changes content. */
const HASHED = /\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;

  if (url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/' + BUILD_LIST)) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(event, PAGE_KEY, true));
  } else if (url.pathname.includes('/questions/')) {
    event.respondWith(networkFirst(event, url.pathname, false));
  } else if (HASHED.test(url.pathname)) {
    event.respondWith(cacheFirst(event));
  } else {
    event.respondWith(staleWhileRevalidate(event));
  }
});

/** Saves a copy without holding up the answer. A full disk must never break the game. */
function save(event, cache, key, res) {
  const copy = res.clone();
  event.waitUntil(cache.put(key, copy).catch(() => {}));
}

async function networkFirst(event, key, isPage) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(event.request, {cache: 'no-cache'});
    if (res.ok) {
      save(event, cache, key, res);
      if (isPage) event.waitUntil(saveBuild(cache).catch(() => {}));
    } else if (res.status >= 500) {
      return (await cache.match(key)) || res;
    }
    return res;
  } catch (err) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw err;
  }
}

async function cacheFirst(event) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(event.request);
  if (saved) return saved;
  const res = await fetch(event.request);
  if (res.ok) save(event, cache, event.request, res);
  return res;
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(event.request);
  const fresh = fetch(event.request, {cache: 'no-cache'}).then((res) => {
    if (res.ok) save(event, cache, event.request, res);
    return res;
  });
  if (!saved) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return saved;
}
