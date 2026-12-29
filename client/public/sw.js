const SHELL_CACHE = 'campusos-shell-v30';

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { return; }
  event.waitUntil(self.registration.showNotification(data.title || 'CampusOS', {
    body: data.body || 'CampusOS has a new update.',
    icon: '/campusos-icon-192.png',
    badge: '/campusos-icon-192.png',
    tag: data.tag || 'campusos-update',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === target.origin);
    if (existing) { await existing.navigate(target.href); return existing.focus(); }
    return self.clients.openWindow(target.href);
  })());
});

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const response = await fetch('/');
    if (!response.ok) throw new Error('Could not cache the CampusOS app shell.');
    const html = await response.clone().text();
    await cache.put('/', response.clone());
    await cache.put('/index.html', response.clone());

    const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
      .map((match) => match[1])
      .filter((url) => url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/api/'));
    await Promise.all(assets.map(async (url) => {
      try {
        const asset = await fetch(url);
        if (asset.ok) await cache.put(url, asset);
      } catch {
        // The rest of the shell can still be cached if one optional asset fails.
      }
    }));

    await Promise.all([
      '/manifest.webmanifest',
      '/campusos-icon.svg',
      '/campusos-icon-192.png',
      '/campusos-icon-512.png',
      '/dashboard-stars.webp',
    ].map(async (url) => {
      try {
        const asset = await fetch(url);
        if (asset.ok) await cache.put(url, asset);
      } catch {
        // Icons and the manifest can be fetched again when the network is available.
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith('campusos-shell-') && name !== SHELL_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    const cachePromise = caches.open(SHELL_CACHE);
    const refreshShell = fetch(request).then(async (response) => {
      if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
        const cache = await cachePromise;
        await cache.put('/', response.clone());
        await cache.put('/index.html', response.clone());
      }
      return response;
    });
    event.waitUntil(refreshShell.catch(() => {}));
    event.respondWith((async () => {
      const cache = await cachePromise;
      const cached = await cache.match(request) || await cache.match('/') || await cache.match('/index.html');
      if (cached) return cached;
      try {
        return await refreshShell;
      } catch {
        return await cache.match(request) || await cache.match('/') || await cache.match('/index.html') || new Response(
          'Open CampusOS once while connected to prepare it for offline use.',
          { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
        );
      }
    })());
    return;
  }

  if (!url.pathname.startsWith('/assets/')
    && !url.pathname.startsWith('/campusos-icon')
    && url.pathname !== '/dashboard-stars.webp'
    && url.pathname !== '/manifest.webmanifest') return;

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(request);
    if (cached) {
      fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone());
      }).catch(() => {});
      return cached;
    }
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
