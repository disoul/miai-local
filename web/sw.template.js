// The app's service worker: after the first visit, every file the app needs is answered from the browser's cache,
// so the app opens and plays with no network at all.
//
// The build fills in the lists: CORE is what a page needs to start and play (the entry, scripts, styles,
// WebAssembly modules, tiles, sounds), installed with the worker; EXTRA is the rest (the model packages and the
// CJK font subsets), fetched in the background once the page asks, with progress reported to it.
//
// The app may be published in a folder of a site (a GitHub project site) instead of at a site's root. The lists and
// everything else here name the app's files as the app does, from its own root; `at` gives the address the browser
// has for one. The origin may hold other sites in other folders: their requests and their caches are none of this
// worker's business.
const VERSION = '__VERSION__';
const FOLDER = '__FOLDER__';
const CORE = __CORE__;
const EXTRA = __EXTRA__;
const CACHE = FOLDER === '' ? 'miai-localweb' : `miai-localweb:${FOLDER.slice(1)}`;
const ENTRY = '/index.html';
const at = url => FOLDER + url;
/** The app's path in a pathname of this origin, or null for an address outside the app's folder. */
const within = pathname => (FOLDER === '' ? pathname
  : pathname === FOLDER || pathname.startsWith(`${FOLDER}/`) ? pathname.slice(FOLDER.length) || '/' : null);
// What the cache says of itself: the build it holds whole, that build's files, and the files of the build before.
const KEPT_VERSION = '/__version';
const KEPT_FILES = '/__files';
const KEPT_BEFORE = '/__files-before';
// The app's page routes. Any other address under its root that is not one of its files goes to the network untouched
// (at the root of a personal GitHub Pages site, the project sites beside it).
const PAGES = /^\/(?:|play|library|settings|favorites|e|p\/[A-Z0-9]{6}|r\/[0-9a-f]{20}(?:\/.*)?|log\/[0-9a-f]{20})\/?$/;
// Files whose name does not change with their content: fetched again when the app's version changes.
const UNHASHED = url => !/\/assets\/.+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/.test(url) && !url.startsWith('/models/');

async function store(cache, url, fresh) {
  const response = await fetch(new Request(at(url), { cache: fresh ? 'reload' : 'default' }));
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  await cache.put(at(url), response);
}

async function missing(cache, urls) {
  const kept = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  return urls.filter(url => !kept.has(at(url)));
}

async function list(cache, key) {
  const kept = await cache.match(at(key));
  return kept === undefined ? [] : kept.json();
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const version = await cache.match(at(KEPT_VERSION));
    const changed = version === undefined || (await version.text()) !== VERSION;
    // The build's own files first and its entry last: until every file the entry names is in the cache, the cache
    // goes on holding the build before whole, and a failed install changes nothing a page can see.
    const absent = await missing(cache, CORE);
    await Promise.all(absent.filter(url => !UNHASHED(url)).map(url => store(cache, url, true)));
    const renewed = changed ? CORE.filter(UNHASHED) : absent.filter(UNHASHED);
    await Promise.all(renewed.filter(url => url !== ENTRY).map(url => store(cache, url, true)));
    if (renewed.includes(ENTRY)) await store(cache, ENTRY, true);
    if (changed) {
      // A page of the build before may still be open (a table in play is never reloaded under its player): its
      // files stay until the build after this one.
      await cache.put(at(KEPT_BEFORE), new Response(JSON.stringify(await list(cache, KEPT_FILES))));
      await cache.put(at(KEPT_FILES), new Response(JSON.stringify([...CORE, ...EXTRA])));
      await cache.put(at(KEPT_VERSION), new Response(VERSION));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const wanted = new Set([...CORE, ...EXTRA, ...(await list(cache, KEPT_BEFORE)), KEPT_VERSION, KEPT_FILES, KEPT_BEFORE].map(at));
    for (const request of await cache.keys()) {
      if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
    }
    await self.clients.claim();
  })());
});

// A file on its way into the cache, by its path: whoever asks for it meanwhile waits for that one copy (three
// engine workers ask for the same model package when a table opens before the background fill has reached it).
const arriving = new Map();

function ensure(cache, url) {
  let pending = arriving.get(url);
  if (pending === undefined) {
    pending = store(cache, url, false).finally(() => arriving.delete(url));
    arriving.set(url, pending);
  }
  return pending;
}

/** Answer a request for one of the app's own files (`key`: its path, or the entry for a page route). */
async function answer(event, key) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const kept = await cache.match(at(key));
  if (kept !== undefined) return kept;
  // A file of the build before this one that the cache no longer has, or anything else under the app's folders.
  if (key !== ENTRY && !CORE.includes(key) && !EXTRA.includes(key)) return fetch(request);
  const pending = arriving.get(key);
  if (pending !== undefined) {
    try {
      await pending;
    } catch {
      return fetch(request);
    }
    return (await cache.match(at(key))) ?? fetch(request);
  }
  // The first to ask is answered as the file arrives from the network, and a copy of it goes into the cache.
  const response = await fetch(key === ENTRY ? at(ENTRY) : request);
  if (response.status !== 200) return response;
  const written = cache.put(at(key), response.clone()).finally(() => arriving.delete(key));
  arriving.set(key, written);
  event.waitUntil(written.catch(() => undefined));
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = within(url.pathname);
  if (path === null) return;
  const listed = CORE.includes(path) || EXTRA.includes(path);
  // A page route of the single-page app: the entry answers, and the app reads the address. A file opened in a tab
  // of its own (the license texts) is still that file.
  const page = request.mode === 'navigate' && !listed && PAGES.test(path);
  // The build's files, its pages, and the hashed files of the build before (a page of that build may still be open).
  if (!listed && !page && !path.startsWith('/assets/')) return;
  event.respondWith(answer(event, page ? ENTRY : path));
});

/** Where the offline copy stands, for the page's own check before the network goes away. */
async function status() {
  const cache = await caches.open(CACHE);
  const all = [...CORE, ...EXTRA];
  const absent = await missing(cache, all);
  return { type: 'offline-status', version: VERSION, total: all.length, kept: all.length - absent.length, missing: absent.slice(0, 20) };
}

let filling = null;

async function report(message) {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true })) client.postMessage(message);
}

/** Fetch everything not kept yet, a few files at a time, and say how far it is. */
async function fill() {
  const cache = await caches.open(CACHE);
  const all = [...CORE, ...EXTRA];
  const wanted = await missing(cache, all);
  let done = all.length - wanted.length;
  let failed = 0;
  await report({ type: 'offline-progress', done, total: all.length });
  const queue = [...wanted];
  const worker = async () => {
    for (;;) {
      const url = queue.shift();
      if (url === undefined) return;
      try {
        // A page may have asked for the file meanwhile and had it kept on the way.
        if (await cache.match(at(url)) === undefined) await ensure(cache, url);
        done += 1;
      } catch {
        failed += 1;
      }
      await report({ type: 'offline-progress', done, total: all.length });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  await report(failed ? { type: 'offline-failed', missing: failed } : { type: 'offline-ready', version: VERSION });
}

self.addEventListener('message', event => {
  const kind = event.data && event.data.type;
  if (kind === 'offline-fill') {
    filling = (filling ?? Promise.resolve()).then(fill, fill);
    event.waitUntil(filling);
  } else if (kind === 'offline-status') {
    // Answered on the port the page sent, or to the page itself.
    event.waitUntil(status().then(answer => (event.ports[0] ?? event.source).postMessage(answer)));
  }
});
