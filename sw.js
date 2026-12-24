/* 🍅 토마토 순공 — focus-cam 전용 서비스 워커
 * 범위(scope): /focus-cam/  (독립 배포)
 *
 * 원칙
 *  - 앱 껍데기(HTML·CSS·JS·매니페스트·아이콘)만 캐시에 담아 둔다.
 *  - 온라인이면 항상 네트워크에서 새 파일을 받고(Network-First), 오프라인일 때만
 *    마지막으로 본 화면을 보여 준다. 그래서 앱을 고쳐도 폰이 옛 화면에 묶이지 않는다.
 *  - MediaPipe CDN 등 다른 출처(origin) 요청과 같은 출처의 다른 앱 경로(/pokemon-quest/ 등)는
 *    절대 가로채지 않는다.
 *  - 카메라 영상은 서비스 워커를 거치지 않는다(기기 안에서만 처리).
 */
const CACHE_NAME = 'focuscam-shell-v1';

const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/favicon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('focuscam-') && k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;                 // CDN·모델 파일은 그대로 통과
  const scope = self.registration.scope;
  if (!url.href.startsWith(scope)) return;                        // 같은 출처의 다른 앱은 건드리지 않음

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
