// Service worker: serves the whole app from one cache, so it works offline
// and every file comes from the same version. It never touches the hours.
// The build fills in the version and the file list.
const CACHE = "logline-0.12.0-a0b9108a";
const FILES = ["icons/180.png","icons/192.png","icons/512.png","icons/maskable.png","index.html","js/backup.js","js/balance.js","js/contracts.js","js/csv.js","js/days.js","js/daysoff.js","js/db.js","js/dom.js","js/figures.js","js/graphs.js","js/holidays.js","js/hours.js","js/install.js","js/intervals.js","js/main.js","js/model.js","js/myhour.js","js/pdf.js","js/platform.js","js/progress.js","js/projects.js","js/reportpdf.js","js/reports.js","js/time.js","js/version.js","logline-example.json","manifest.webmanifest","manual.html","style.css"];

self.addEventListener("install", event => {
  // "reload": past the browser's HTTP cache, which may hold older files.
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(f => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys
      .filter(k => k.startsWith("logline-") && k !== CACHE)
      .map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// A new version waits until the app is closed, or until the user taps Update.
self.addEventListener("message", event => {
  if (event.data === "update")
    self.skipWaiting();
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin)
    return;
  const wanted = request.mode !== "navigate" ? request
    : new URL(request.url).pathname.endsWith("/manual.html") ? "manual.html" : "index.html";
  event.respondWith(caches.open(CACHE)
    .then(cache => cache.match(wanted, { ignoreSearch: true }))
    .then(hit => hit || fetch(request)));
});
