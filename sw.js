/* Service worker «Полей»: офлайн-оболочка и кэш хэшированных ассетов.
 * Навигация всегда сначала идёт в сеть, поэтому после деплоя открывается свежий index.html;
 * без сети возвращается последний сохранённый. Данные заметок остаются в IndexedDB.
 * При сборке vite.config.ts подставляет в 21126bfdac26 хэш содержимого dist: после каждого деплоя
 * меняется sw.js, браузер ставит новый service worker, а старый кэш удаляется в activate. */
const CACHE_PREFIX = 'polya-shell-';
const CACHE = CACHE_PREFIX + 'v2-21126bfdac26';
/* Полный список файлов сборки (assets/*) подставляется vite.config.ts: без него офлайн
 * не загружались бы ленивые чанки редактора, которых нет в index.html. */
const PRECACHE_ASSETS = ["./assets/EditorPane-CVPcyp8x.js","./assets/editor-DJez6Wak.js","./assets/icons-cx46Y67B.js","./assets/index-BXveSAlQ.js","./assets/index-Bf89-wGI.css","./assets/literata-cyrillic-ext-wght-normal-CGKlZYBf.woff2","./assets/literata-cyrillic-wght-normal-DLqwHbi6.woff2","./assets/literata-greek-ext-wght-normal-e3e57Shi.woff2","./assets/literata-greek-wght-normal-CO1l-giJ.woff2","./assets/literata-latin-ext-wght-normal-BnEbWgdZ.woff2","./assets/literata-latin-wght-normal-DLxlUchJ.woff2","./assets/literata-vietnamese-wght-normal-LcSrhZ7T.woff2","./assets/manrope-cyrillic-wght-normal-DfGDO6bq.woff2","./assets/manrope-greek-wght-normal-DYTlBpHj.woff2","./assets/manrope-latin-ext-wght-normal-C-cYlMBm.woff2","./assets/manrope-latin-wght-normal-B6Sd7_ZV.woff2","./assets/manrope-vietnamese-wght-normal-CYN2vEce.woff2","./assets/vendor-BZ8b0WJ7.css","./assets/vendor-JyqVk5u-.js","./favicon.svg","./index.html","./manifest.webmanifest"];
const SCOPE = new URL(self.registration.scope);
const INDEX_URL = new URL('./index.html', SCOPE).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(async (cache) => {
        const extra = Array.isArray(PRECACHE_ASSETS) ? PRECACHE_ASSETS : [];
        await Promise.all(
          ['./', './index.html', './manifest.webmanifest', './favicon.svg', ...extra].map((path) =>
            cache.add(new Request(new URL(path, SCOPE).href, { cache: 'reload' })).catch(() => undefined),
          ),
        );
        // Сразу кэшируем JS/CSS, на которые ссылается index.html: иначе первый офлайн-запуск
        // после установки service worker остался бы без редактора и стилей.
        const index = await cache.match(INDEX_URL, { ignoreVary: true });
        if (index) {
          const html = await index.clone().text();
          const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g))
            .map((match) => new URL(match[1], INDEX_URL).href)
            .filter((url) => url.startsWith(SCOPE.origin + SCOPE.pathname))
            .filter((url, index, all) => all.indexOf(url) === index);
          await Promise.all(
            assets.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)),
          );
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(INDEX_URL, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          // ignoreVary: статика хэширована по содержимому, а Vary (например, Accept-Encoding)
          // у офлайн-запроса может отличаться от сохранённого — иначе вместо кэша получали 504.
          return (
            (await cache.match(INDEX_URL, { ignoreVary: true })) ||
            (await cache.match(new URL('./', SCOPE).href, { ignoreVary: true })) ||
            Response.error()
          );
        }),
    );
    return;
  }

  // Хэшированные js/css/шрифты не меняются между деплоями: отдаём из кэша и обновляем в фоне
  // (stale-while-revalidate). Так повторное открытие не ждёт загрузки редактора и шрифтов.
  const isHashedAsset = /\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i.test(url.pathname);
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request, { ignoreVary: true });
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone()).catch(() => undefined);
          }
          return response;
        })
        .catch(() => undefined);
      if (cached) {
        void network;
        return cached;
      }
      const response = await network;
      return response || new Response('', { status: 504, statusText: 'Offline' });
    })(),
  );
});
