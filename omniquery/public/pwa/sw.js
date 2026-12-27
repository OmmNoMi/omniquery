const CACHE_NAME = 'omniquery-cache-v32';
const APP_SHELL = '/omniquery';
const STATIC_ASSETS = [
  '/assets/omniquery/dist/omniquery.bundle.js',
  '/assets/omniquery/dist/omniquery.bundle.css',
  '/assets/omniquery/pwa/manifest.json',
  '/assets/omniquery/pwa/icon-192.png',
  '/assets/omniquery/icons/desktop_icons/solid/omniquery.svg'
];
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

// An app page names its user, their roles and a session token, so the cache holds one person's pages
// at a time. A page that names no user, such as an error page, is not kept.
async function keepPage(request, response) {
  if (response.status !== 200 || response.redirected) return;
  const user = (await response.clone().text()).match(/window\.frappe\.user\s*=\s*("[^"]*")/)?.[1];
  if (!user) return;
  const cache = await caches.open(CACHE_NAME);
  const kept = await cache.match(PAGE_USER);
  if (!kept || (await kept.text()) !== user) {
    await dropPages(cache);
    await cache.put(PAGE_USER, new Response(user));
  }
  await cache.put(request, response);
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      console.log('[SW] Pre-caching static offline assets');
      for (const asset of STATIC_ASSETS) {
        try {
          await cache.add(asset);
        } catch (e) {
          console.warn('[SW] Pre-cache warning:', asset, e);
        }
      }
      try {
        await keepPage(APP_SHELL, await fetch(APP_SHELL));
      } catch (e) {
        console.warn('[SW] Pre-cache warning:', APP_SHELL, e);
      }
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

  const page = isAppPage(url.pathname);
  if (request.method !== 'GET' || !(page || isPublicFile(url.pathname))) return;

  event.respondWith(
    fetch(request).then(response => {
      const copy = response.clone();
      if (page) event.waitUntil(keepPage(request, copy));
      else if (response.status === 200) event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
      return response;
    }).catch(async error => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      // any survey or project page opens from the app's own page
      const shell = page && await caches.match('/omniquery');
      if (shell) return shell;
      throw error;
    })
  );
});
