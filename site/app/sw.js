// StamDuif mobile : fonctionne hors ligne (coquille de l'application en cache, données dans IndexedDB)
const CACHE = "stamduif-app-3";
const FICHIERS = ["./", "index.html", "app.js", "i18n.js", "manifest.webmanifest", "icone-180.png", "icone-192.png", "icone-512.png", "pedigree.js", "rubriques.js", "scan.js", "filigrane.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Réseau d'abord (toujours la dernière version), cache si hors ligne. L'API n'est jamais mise en cache.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith("/app/")) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copie = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copie)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
