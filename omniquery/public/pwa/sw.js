// get_service_worker fills in both lines from the built files, so a new build is a new worker and cache
const CACHE_NAME = 'omniquery-cache-dev';
const BUILT_FILES = [];
const APP_SHELL = '/omniquery';
const STATIC_ASSETS = [
  '/assets/omniquery/pwa/manifest.json',
  '/assets/omniquery/pwa/icon-192.png',
  '/assets/omniquery/icons/desktop_icons/solid/omniquery.svg'
];
// Built files carry a hash of their content in their name, so a saved one never goes out of date
const BUILT_DIR = '/assets/omniquery/frontend/assets/';
// Whose app pages the cache holds. Never served: it is not an app page or a file.
const PAGE_USER = '/omniquery-page-user';

const isAppPage = path => path === APP_SHELL || path.startsWith(APP_SHELL + '/');
// the app's own code and images, and the public files a survey or an SOP shows
const isPublicFile = path => path.startsWith('/assets/') || path.startsWith('/files/');

// Frappe's sign-out from Desk (/api/method/logout) and from a website page (a POST to / that names it)
function isSignOut(request, url) {
  const command = url.pathname.startsWith('/api/')
    ? url.pathname.split('/method/')[1]
    : url.searchParams.get('cmd') || request.headers.get('X-Frappe-CMD');
  return command === 'logout' || command === 'web_logout';
}

async function dropPages(cache) {
  for (const key of await cache.keys()) {
    const path = new URL(key.url).pathname;
    if (isAppPage(path) || path === PAGE_USER) await cache.delete(key);
  }
}

// Saves the built files a page names. False when one did not load: the page would open blank.
async function keepFilesOf(html) {
  const cache = await caches.open(CACHE_NAME);
  const named = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  try {
    for (const file of named.filter(path => path.startsWith(BUILT_DIR))) {
      if (!(await cache.match(file))) await cache.add(file);
    }
    return true;
  } catch (e) {
    console.warn('[SW] Page not saved, its files did not load:', e);
    return false;
  }
}

const userOf = html => html.match(/window\.frappe\.user\s*=\s*("[^"]*")/)?.[1];

async function savedUser(cache) {
  const kept = await cache.match(PAGE_USER);
  return kept && kept.text();
}

// An app page names its user, their roles and a session token, so the cache holds one person's pages
// at a time. A page that names no user, such as an error page, is not kept.
async function keepPage(request, response, html) {
  const user = userOf(html);
  if (response.status !== 200 || response.redirected || !user) return;
  const cache = await caches.open(CACHE_NAME);
  if ((await savedUser(cache)) !== user) {
    await dropPages(cache);
    await cache.put(PAGE_USER, new Response(user));
  }
  await cache.put(request, response);
}

// any survey or project page opens from the app's own page
const savedPage = async request =>
  (await caches.match(request, { ignoreSearch: true })) || caches.match(APP_SHELL);

// The page from the server, once its files are here too. When the signal drops between the two after an
// update, the same person's saved page opens instead, with the files it was saved with.
async function openPage(event) {
  const { request } = event;
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const saved = await savedPage(request);
    if (saved) return saved;
    throw error;
  }
  const html = await response.clone().text();
  if (await keepFilesOf(html)) {
    event.waitUntil(keepPage(request, response.clone(), html));
    return response;
  }
  const same = (await savedUser(await caches.open(CACHE_NAME))) === userOf(html);
  return (same && (await savedPage(request))) || response;
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      console.log('[SW] Pre-caching static offline assets');
      // without these the app cannot open, so a failure here fails the install: the worker and cache
      // already on the device stay, and the browser tries again on the next visit
      await cache.addAll(BUILT_FILES);
      for (const asset of STATIC_ASSETS) {
        try {
          await cache.add(asset);
        } catch (e) {
          console.warn('[SW] Pre-cache warning:', asset, e);
        }
      }
      const page = await fetch(APP_SHELL);
      await keepPage(APP_SHELL, page.clone(), await page.text());
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            console.log('[SW] Clearing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Only the app's pages and public files are answered here. Server data, private files and every other
// page go to the network as if there were no service worker, and no copy is kept.
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isSignOut(request, url)) {
    // the saved pages go only once the server has answered: a failed sign-out keeps the offline app
    event.respondWith(
      fetch(request).then(async response => {
        if (response.ok) await dropPages(await caches.open(CACHE_NAME));
        return response;
      })
    );
    return;
  }

  if (request.method !== 'GET') return;
  if (isAppPage(url.pathname)) return event.respondWith(openPage(event));
  if (!isPublicFile(url.pathname)) return;

  if (url.pathname.startsWith(BUILT_DIR)) {
    event.respondWith(
      caches.match(request).then(saved => saved || fetch(request).then(response => {
        const copy = response.clone();
        if (response.status === 200) event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
        return response;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(request).then(response => {
      const copy = response.clone();
      if (response.status === 200) event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
      return response;
    }).catch(async error => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      throw error;
    })
  );
});
