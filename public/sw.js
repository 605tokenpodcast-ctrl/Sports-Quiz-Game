// Service worker for the installed game (home screen app). Only the host's page registers it
// (utils/installApp.ts).
//
// Rule one: an installed copy must never get stuck on an old game or an old question bank.
// The page and the question banks are asked from the site every time, and the copy saved here is
// only used when the site can't be reached or answers with an error of its own (5xx). The built
// JS/CSS files have a content hash in their names, so a new page always asks for new files.
// All of a release's files (build-files.json, written by vite.config.ts) are saved together and
// the release before is kept, so a game under way isn't broken when a new one is published.
//
// Rule two: if saving goes wrong (a full disk, say), the game carries on from the network.
//
// Everything not named below goes straight to the network: phone connections (PeerJS), Google
// Sheets columns, the manifest, the app icons and this file.

// Don't change this name just because the code below changed: that throws away the saved files
// of a game someone is playing.
const CACHE = 'arena-quiz-v1';
const PAGE = './';
/** The question banks, one for each mode. The first is the one every installed copy has always saved. */
const BANKS = ['questions/nfl.json', 'questions/pop.json', 'questions/classic.json'];
const BUILD_LIST = 'build-files.json';

/** Hashed build output, e.g. assets/index-B3x9_kQa.js: the same name never changes content. */
const HASHED = /^assets\/[^/]+-[\w-]{8,}\.(?:js|css)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(saveForOffline().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(removeOldCaches().catch(() => {}).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const home = new URL(self.registration.scope);
  const url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) return;
  const file = url.pathname.slice(home.pathname.length);

  if (req.mode === 'navigate') {
    // Only the game itself: a picture opened in its own tab must not be saved as the page.
    if (file === '' || file === 'index.html') event.respondWith(networkFirst(event, PAGE));
  } else if (BANKS.includes(file)) {
    event.respondWith(networkFirst(event, file));
  } else if (HASHED.test(file)) {
    event.respondWith(savedFirst(event));
  } else if (file.startsWith('assets/')) {
    event.respondWith(savedThenRefresh(event)); // pictures and music
  }
});

async function networkFirst(event, key) {
  const cache = await openCache();
  let res;
  try {
    // By address, not by passing the request on: a browser that won't re-issue a page request
    // with other options would throw, and that must not be mistaken for "no connection". A
    // redirect (the site moved) is handed back for the browser to follow.
    res = await fetch(event.request.url, {cache: 'no-cache', redirect: 'manual'});
  } catch (err) {
    const saved = await savedCopy(cache, key);
    if (saved) return saved;
    throw err;
  }
  if (res.status >= 500) return (await savedCopy(cache, key)) || res;
  if (res.ok) {
    save(event, cache, key, res);
    if (key === PAGE && cache) event.waitUntil(saveBuild(cache).catch(() => {}));
  }
  return res;
}

async function savedFirst(event) {
  const cache = await openCache();
  const saved = await savedCopy(cache, event.request);
  if (saved) return saved;
  const res = await fetch(event.request);
  if (res.ok) save(event, cache, event.request, res);
  return res;
}

async function savedThenRefresh(event) {
  const cache = await openCache();
  const saved = await savedCopy(cache, event.request);
  const fresh = fetch(event.request, {cache: 'no-cache'}).then((res) => {
    if (res.ok) save(event, cache, event.request, res);
    return res;
  });
  if (!saved) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return saved;
}

const openCache = () => caches.open(CACHE).catch(() => null);
const savedCopy = (cache, key) => (cache ? cache.match(key).catch(() => undefined) : undefined);

/** Saves a copy without holding up the answer. */
function save(event, cache, key, res) {
  if (cache) event.waitUntil(cache.put(key, res.clone()).catch(() => {}));
}

/** The first visit loads before this worker is in charge, so save the page and its files here. */
async function saveForOffline() {
  const cache = await caches.open(CACHE);
  const page = await fetch(PAGE, {cache: 'no-cache'});
  if (!page.ok || page.redirected) return;
  await saveBuild(cache);
  await cache.add(new Request(BANKS[0], {cache: 'no-cache'}));
  await cache.put(PAGE, page);
  // The other modes' questions, so they can be picked without a connection too. Missing one is no reason to fail.
  for (const bank of BANKS.slice(1)) await cache.add(new Request(bank, {cache: 'no-cache'})).catch(() => {});
}

/** Saves every JS/CSS file of the current release and drops those older than the one before. */
async function saveBuild(cache) {
  const res = await fetch(BUILD_LIST, {cache: 'no-cache'});
  if (!res.ok) return;
  const {files} = await res.clone().json();
  const before = await cache.match(BUILD_LIST);
  const oldFiles = before ? (await before.json()).files : [];
  if (files.join() === oldFiles.join()) return;
  const missing = [];
  for (const file of files) if (!(await cache.match(file))) missing.push(file);
  await cache.addAll(missing);
  const home = self.registration.scope;
  const keep = new Set([...files, ...oldFiles]);
  for (const key of await cache.keys()) {
    const file = key.url.slice(home.length);
    if (HASHED.test(file) && !keep.has(file)) await cache.delete(key);
  }
  await cache.put(BUILD_LIST, res);
}

/** Caches from an older version of this file. Other games on this site have their own names. */
async function removeOldCaches() {
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith('arena-quiz-') && n !== CACHE).map((n) => caches.delete(n)));
}
