// StamDuif mobile : fonctionne hors ligne (coquille de l'application en cache, données dans IndexedDB)
const CACHE = "stamduif-app-10";
const FICHIERS = ["./", "index.html", "app.js", "consang.js", "i18n.js", "manifest.webmanifest", "icone-180.png", "icone-192.png", "icone-512.png", "pedigree.js", "rubriques.js", "carte.js", "scan.js", "filigrane.png", "ped_constantes.js", "polices/Inconsolata-Regular.woff2", "polices/DejaVuSans.woff2", "polices/DejaVuSans-Bold.woff2", "polices/LiberationSans-Bold.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && !k.startsWith("stamduif-ocr")).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Réseau d'abord (toujours la dernière version), cache si hors ligne. L'API n'est jamais mise en cache.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith("/app/")
) return;
  if (url.pathname.startsWith("/app/ocr/")) { e.respondWith(fichierOCR(e.request, url)); return; }
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copie = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copie)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});

// Moteur de lecture du scan : gros fichiers (modèles, wasm) gardés une fois pour toutes (leur nom change
// à chaque nouvelle version), scripts toujours repris du réseau quand il y en a un.
const CACHE_OCR = "stamduif-ocr-1";
async function fichierOCR(req, url) {
  const c = await caches.open(CACHE_OCR);
  if (/\.(onnx|wasm|txt)$/.test(url.pathname)) {
    const r = await c.match(req, { ignoreSearch: true });
    if (r) return r;
    const n = await fetch(req);
    if (n.ok) await c.put(req, n.clone());
    return n;
  }
  try {
    const n = await fetch(req);
    if (n.ok) await c.put(req, n.clone());
    return n;
  } catch (err) {
    const r = await c.match(req, { ignoreSearch: true });
    if (r) return r;
    throw err;
  }
}
