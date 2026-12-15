// Texas Voca 서비스 워커: 앱 설치를 가능하게 하고, 인터넷이 끊겼을 때 마지막으로 받은 화면을 보여 준다.
// 항상 인터넷에서 먼저 받아 오므로 업데이트는 바로 반영된다. 다른 사이트(로그인·온라인 대전) 요청에는 손대지 않는다.
const CACHE = 'texasvoca-v2';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/favicon-192.png', '/fb.js', '/firebase-config.js'])).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  // 약관 문서가 앱 화면 저장본을 덮어쓰지 않게 주소별로 저장한다
  const key = r.mode !== 'navigate' ? r : u.pathname === '/index.html' ? '/' : u.pathname;
  // 저장본(HTTP 캐시)을 쓰지 않고 서버에 새 버전이 있는지 항상 확인한다
  e.respondWith(
    fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(key).then((m) => m || caches.match('/')))
  );
});
