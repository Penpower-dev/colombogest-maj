// StamDuif mobile : lecture du texte d'une photo de pedigree, sur le téléphone, sans internet.
// Même moteur que le logiciel (PP-OCRv6 : détection + reconnaissance) avec onnxruntime-web.
// Préparation de la photo comme sur le PC : remise à plat de la feuille, ombres enlevées,
// inclinaison corrigée. Tourne dans un « worker » : l'écran reste fluide pendant la lecture.
import * as ort from "./ort.wasm.min.mjs";

const CACHE_OCR = "stamduif-ocr-1";
const FICHIERS = { det: "det.onnx", rec: "rec.onnx", cles: "cles.txt", wasm: "ort-wasm-simd-threaded.wasm" };
let sessions = null;
let caracteres = null;

function avancer(etape, part) { postMessage({ type: "progression", etape, part }); }

// --------------------------------------------------------------- chargement (une seule fois, puis en cache)
async function telecharger(nom, poids, base, total, lire = true) {
  const url = new URL(nom, import.meta.url).href;
  const cache = await caches.open(CACHE_OCR);
  let rep = await cache.match(url);
  if (rep) return lire ? rep.arrayBuffer() : null;
  rep = await fetch(url);
  if (!rep.ok) throw new Error("telechargement " + nom + " " + rep.status);
  const taille = +rep.headers.get("content-length") || poids;
  const lecteur = rep.body.getReader();
  const morceaux = [];
  let recu = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    morceaux.push(value);
    recu += value.length;
    avancer("telechargement", (base + Math.min(recu, taille)) / total);
  }
  const octets = new Uint8Array(recu);
  let p = 0;
  for (const m of morceaux) { octets.set(m, p); p += m.length; }
  const type = nom.endsWith(".wasm") ? "application/wasm" : (rep.headers.get("content-type") || "application/octet-stream");
  await cache.put(url, new Response(octets, { headers: { "content-type": type } }));
  return octets.buffer;
}

async function preparer() {
  if (sessions) return;
  ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  const tailles = [9929594, 21234383, 74946, 14848852];
  const total = tailles.reduce((a, b) => a + b, 0);
  const det = await telecharger(FICHIERS.det, tailles[0], 0, total);
  const rec = await telecharger(FICHIERS.rec, tailles[1], tailles[0], total);
  const cles = new TextDecoder().decode(await telecharger(FICHIERS.cles, tailles[2], tailles[0] + tailles[1], total));
  // le moteur de calcul lui-même : mis en cache ici (avec la jauge), relu ensuite depuis le cache
  await telecharger(FICHIERS.wasm, tailles[3], tailles[0] + tailles[1] + tailles[2], total, false);
  caracteres = ["blank", ...cles.split("\n"), " "];
  avancer("demarrage", 0);
  const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  try {
    sessions = { det: await ort.InferenceSession.create(det, options), rec: await ort.InferenceSession.create(rec, options) };
  } catch (e) {
    // certains téléphones refusent le calcul sur plusieurs cœurs : on recommence sur un seul
    ort.env.wasm.numThreads = 1;
    sessions = { det: await ort.InferenceSession.create(det, options), rec: await ort.InferenceSession.create(rec, options) };
  }
}

// --------------------------------------------------------------- outils image (RGBA, Uint8ClampedArray)
function canvas(w, h) { const c = new OffscreenCanvas(w, h); return [c, c.getContext("2d", { willReadFrequently: true })]; }
function redimensionner(src, w, h) {
  // src : ImageBitmap ou OffscreenCanvas
  const [c, x] = canvas(w, h);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = "high";
  x.drawImage(src, 0, 0, w, h);
  return c;
}
function pixels(c) { return c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height); }
function versCanvas(img) { const [c, x] = canvas(img.width, img.height); x.putImageData(img, 0, 0); return c; }
function gris(img) {
  const n = img.width * img.height, g = new Uint8Array(n), d = img.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2] + 0.5) | 0;
  return g;
}
function percentiles(v, ps) {
  const h = new Uint32Array(256);
  for (let i = 0; i < v.length; i++) h[v[i]]++;
  return ps.map((p) => {
    const cible = (p / 100) * (v.length - 1);
    let cumul = 0;
    for (let k = 0; k < 256; k++) { cumul += h[k]; if (cumul > cible) return k; }
    return 255;
  });
}
// min ou max glissant (fenêtre k) sur des lignes puis des colonnes (algorithme de van Herk : O(n))
function filtre1D(src, dst, n, pas, depart, k, estMax) {
  const r = k >> 1, g = new Float32Array(n), h = new Float32Array(n);
  const op = estMax ? Math.max : Math.min;
  for (let i = 0; i < n; i++) {
    const v = src[depart + i * pas];
    g[i] = i % k === 0 ? v : op(g[i - 1], v);
  }
  for (let i = n - 1; i >= 0; i--) {
    const v = src[depart + i * pas];
    h[i] = (i % k === k - 1 || i === n - 1) ? v : op(h[i + 1], v);
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
    dst[depart + i * pas] = op(h[a], g[b]);
  }
}
function morpho(v, w, h, k, estMax) {
  const t = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) filtre1D(v, t, w, 1, y * w, k, estMax);
  for (let x = 0; x < w; x++) filtre1D(t, out, h, w, x, k, estMax);
  return out;
}
function fermeture(v, w, h, k) { return morpho(morpho(v, w, h, k, true), w, h, k, false); }
function flouBoite(v, w, h, r) {
  // moyenne glissante horizontale puis verticale (bords répétés)
  const t = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let i = -r; i <= r; i++) s += v[o + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      t[o + x] = s / n;
      s += v[o + Math.min(w - 1, x + r + 1)] - v[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += t[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
function flouGauss(v, w, h, k) {
  // flou gaussien de taille k approché par 3 moyennes glissantes
  const sigma = 0.3 * ((k - 1) * 0.5 - 1) + 0.8;
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  return flouBoite(flouBoite(flouBoite(v, w, h, r), w, h, r), w, h, r);
}
function agrandir(v, w, h, W, H) {
  // interpolation bilinéaire d'une petite carte (fond) vers la taille de l'image
  const out = new Float32Array(W * H), fx = w / W, fy = h / H;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) * fy - 0.5)), y0 = sy | 0, y1 = Math.min(h - 1, y0 + 1), ay = sy - y0;
    for (let x = 0; x < W; x++) {
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) * fx - 0.5)), x0 = sx | 0, x1 = Math.min(w - 1, x0 + 1), ax = sx - x0;
      const a = v[y0 * w + x0] * (1 - ax) + v[y0 * w + x1] * ax, b = v[y1 * w + x0] * (1 - ax) + v[y1 * w + x1] * ax;
      out[y * W + x] = a * (1 - ay) + b * ay;
    }
  }
  return out;
}

// --------------------------------------------------------------- 1) remise à plat de la feuille
function otsu(g) {
  const h = new Float64Array(256);
  for (let i = 0; i < g.length; i++) h[g[i]]++;
  let somme = 0;
  for (let k = 0; k < 256; k++) somme += k * h[k];
  let sB = 0, wB = 0, meilleur = 0, seuil = 0;
  for (let k = 0; k < 256; k++) {
    wB += h[k];
    if (!wB) continue;
    const wF = g.length - wB;
    if (!wF) break;
    sB += k * h[k];
    const mB = sB / wB, mF = (somme - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > meilleur) { meilleur = v; seuil = k; }
  }
  return seuil;
}
function resoudre(A, b) {
  // élimination de Gauss (système 8x8 de l'homographie)
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / A[i][i];
      for (let k = i; k < n; k++) A[j][k] -= f * A[i][k];
      b[j] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = s / A[i][i];
  }
  return x;
}
function homographie(de, vers) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = de[i], [u, v] = vers[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return [...resoudre(A, b), 1];
}
function redresserPage(c) {
  const W = c.width, H = c.height, k = 1000 / Math.max(W, H);
  const w = Math.round(W * k), h = Math.round(H * k);
  const p = pixels(redimensionner(c, w, h));
  const g0 = gris(p);
  const gf = flouBoite(Float32Array.from(g0), w, h, 2);
  const g = Uint8Array.from(gf, (x) => x);
  const s = otsu(g);
  let bin = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) bin[i] = g[i] > s ? 1 : 0;
  bin = fermeture(bin, w, h, 9);
  // plus grande tache claire (la feuille)
  const lab = new Int32Array(w * h).fill(-1), pile = new Int32Array(w * h);
  let meilleur = -1, taille = 0, id = 0;
  for (let i = 0; i < w * h; i++) {
    if (!bin[i] || lab[i] >= 0) continue;
    let n = 0, sp = 0;
    pile[sp++] = i; lab[i] = id;
    while (sp) {
      const q = pile[--sp]; n++;
      const x = q % w, y = (q / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const r = yy * w + xx;
        if (bin[r] && lab[r] < 0) { lab[r] = id; pile[sp++] = r; }
      }
    }
    if (n > taille) { taille = n; meilleur = id; }
    id++;
  }
  if (meilleur < 0) return c;
  // trous bouchés : tout ce qui n'est pas atteint depuis le bord sans traverser la feuille
  const dehors = new Uint8Array(w * h);
  let sp = 0;
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const r = y * w + x; if (lab[r] !== meilleur && !dehors[r]) { dehors[r] = 1; pile[sp++] = r; } }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const r = y * w + x; if (lab[r] !== meilleur && !dehors[r]) { dehors[r] = 1; pile[sp++] = r; } }
  while (sp) {
    const q = pile[--sp], x = q % w, y = (q / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const r = yy * w + xx;
      if (!dehors[r] && lab[r] !== meilleur) { dehors[r] = 1; pile[sp++] = r; }
    }
  }
  let aire = 0, hg = null, bd = null, hd = null, bgc = null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (dehors[y * w + x]) continue;
    aire++;
    const s_ = x + y, d_ = y - x;
    if (!hg || s_ < hg[0] + hg[1]) hg = [x, y];
    if (!bd || s_ > bd[0] + bd[1]) bd = [x, y];
    if (!hd || d_ < hd[1] - hd[0]) hd = [x, y];
    if (!bgc || d_ > bgc[1] - bgc[0]) bgc = [x, y];
  }
  const part = aire / (w * h);
  if (!(part > 0.25 && part < 0.93)) return c;  // la feuille remplit déjà la photo (ou rien de net)
  // la tache doit vraiment être un quadrilatère (sinon on ne touche à rien)
  const quad = [hg, hd, bd, bgc];
  let aq = 0;
  for (let i = 0; i < 4; i++) { const [x1, y1] = quad[i], [x2, y2] = quad[(i + 1) % 4]; aq += x1 * y2 - x2 * y1; }
  aq = Math.abs(aq) / 2;
  if (aq < 0.9 * aire || aq > 1.1 * aire) return c;
  const P = quad.map(([x, y]) => [(x + 0.5) / k, (y + 0.5) / k]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const larg = Math.round(Math.max(dist(P[0], P[1]), dist(P[3], P[2])));
  const haut = Math.round(Math.max(dist(P[0], P[3]), dist(P[1], P[2])));
  // homographie inverse : point de l'image finale -> point de la photo
  const M = homographie([[0, 0], [larg, 0], [larg, haut], [0, haut]], P);
  const src = pixels(c), sd = src.data, out = new ImageData(larg, haut), od = out.data;
  for (let y = 0; y < haut; y++) for (let x = 0; x < larg; x++) {
    const z = M[6] * x + M[7] * y + 1;
    let u = (M[0] * x + M[1] * y + M[2]) / z, v = (M[3] * x + M[4] * y + M[5]) / z;
    u = Math.min(W - 1.001, Math.max(0, u)); v = Math.min(H - 1.001, Math.max(0, v));
    const x0 = u | 0, y0 = v | 0, ax = u - x0, ay = v - y0;
    const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4, o = (y * larg + x) * 4;
    for (let ch = 0; ch < 3; ch++) {
      od[o + ch] = (sd[i00 + ch] * (1 - ax) + sd[i10 + ch] * ax) * (1 - ay) + (sd[i01 + ch] * (1 - ax) + sd[i11 + ch] * ax) * ay;
    }
    od[o + 3] = 255;
  }
  return versCanvas(out);
}

// --------------------------------------------------------------- 2) ombres et fond grisâtre enlevés
function eclairer(c) {
  const W = c.width, H = c.height, img = pixels(c), d = img.data;
  const taille = Math.max(15, (Math.floor(Math.max(W, H) / 60)) | 1);
  // le fond est estimé sur une image 4 fois plus petite (même résultat, bien plus rapide)
  const f = 4, w = Math.max(1, Math.round(W / f)), h = Math.max(1, Math.round(H / f));
  const petit = pixels(redimensionner(c, w, h)), pd = petit.data;
  const kp = Math.max(3, Math.round(taille / f) | 1);
  const g = Float32Array.from(gris(petit));
  const fondG = fermeture(g, w, h, kp);
  const [p5, p50, p95] = percentiles(Uint8Array.from(fondG, (x) => x), [5, 50, 95]);
  if (p50 > 215 && p95 - p5 < 35) return c;  // papier déjà blanc et éclairage uniforme
  const out = new ImageData(W, H), od = out.data;
  for (let ch = 0; ch < 3; ch++) {
    const v = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) v[i] = pd[i * 4 + ch];
    const fond = agrandir(flouGauss(fermeture(v, w, h, kp), w, h, kp), w, h, W, H);
    for (let i = 0; i < W * H; i++) od[i * 4 + ch] = Math.min(255, Math.round(d[i * 4 + ch] * 255 / Math.max(fond[i], 1)));
  }
  for (let i = 0; i < W * H; i++) od[i * 4 + 3] = 255;
  // contraste étiré si l'encre est pâle (photo délavée)
  const [bas] = percentiles(gris(out), [1]);
  if (bas > 60) {
    const e = 255 / Math.max(255 - bas, 1);
    for (let i = 0; i < od.length; i++) if (i % 4 !== 3) od[i] = (od[i] - bas) * e;
  }
  return versCanvas(out);
}

// --------------------------------------------------------------- 3) détection des lignes de texte
function rond32(x) { return Math.max(32, Math.round(x / 32) * 32); }
async function detecter(c) {
  const W = c.width, H = c.height;
  let w = W, h = H;
  if (Math.max(w, h) > 3200) { const r = 3200 / Math.max(w, h); w = w * r; h = h * r; }
  if (Math.min(w, h) < 736) { const r = 736 / Math.min(w, h); w = w * r; h = h * r; }
  w = rond32(w | 0); h = rond32(h | 0);
  const img = pixels(redimensionner(c, w, h)).data, n = w * h;
  const t = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {  // ordre B, G, R comme sur le PC (OpenCV)
    t[i] = img[j + 2] / 127.5 - 1;
    t[n + i] = img[j + 1] / 127.5 - 1;
    t[2 * n + i] = img[j] / 127.5 - 1;
  }
  const res = await sessions.det.run({ x: new ort.Tensor("float32", t, [1, 3, h, w]) });
  const pred = res[sessions.det.outputNames[0]].data;
  // carte binaire (seuil 0,3) dilatée 2x2, puis une boîte orientée par tache
  const masque = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    masque[i] = pred[i] > 0.3 || (x && pred[i - 1] > 0.3) || (y && pred[i - w] > 0.3) || (x && y && pred[i - w - 1] > 0.3) ? 1 : 0;
  }
  const vu = new Uint8Array(n), pile = new Int32Array(n), boites = [];
  for (let i0 = 0; i0 < n && boites.length < 1000; i0++) {
    if (!masque[i0] || vu[i0]) continue;
    let sp = 0, k = 0;
    const pts = [];
    pile[sp++] = i0; vu[i0] = 1;
    while (sp) {
      const q = pile[--sp], x = q % w, y = (q / w) | 0;
      pts.push(x, y); k++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const r = yy * w + xx;
        if (masque[r] && !vu[r]) { vu[r] = 1; pile[sp++] = r; }
      }
    }
    if (k < 4) continue;
    const b = boiteOrientee(pts);
    if (Math.min(b.l, b.h) < 3) continue;
    if (scoreBoite(pred, w, h, b) < 0.5) continue;
    // agrandissement (« unclip ») : les lettres sont plus hautes que la zone détectée
    const dist = (b.l * b.h * 1.6) / (2 * (b.l + b.h));
    b.l += 2 * dist; b.h += 2 * dist;
    if (Math.min(b.l, b.h) < 5) continue;
    const coins = coinsBoite(b).map(([x, y]) => [
      Math.min(W - 1, Math.max(0, Math.round(x / w * W))), Math.min(H - 1, Math.max(0, Math.round(y / h * H)))]);
    const q = ordonner(coins);
    if (Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]) <= 3 || Math.hypot(q[0][0] - q[3][0], q[0][1] - q[3][1]) <= 3) continue;
    boites.push(q);
  }
  // tri : de haut en bas, puis de gauche à droite sur une même ligne
  boites.sort((a, b) => a[0][1] - b[0][1]);
  let ligne = 0;
  const ids = boites.map((b, i) => { if (i && b[0][1] - boites[i - 1][0][1] >= 10) ligne++; return ligne; });
  return boites.map((b, i) => [b, ids[i]]).sort((a, b) => a[1] - b[1] || a[0][0][0] - b[0][0][0]).map((x) => x[0]);
}
function boiteOrientee(pts) {
  // axe principal de la tache (analyse en composantes principales) = sens du texte
  const n = pts.length / 2;
  let mx = 0, my = 0;
  for (let i = 0; i < pts.length; i += 2) { mx += pts[i]; my += pts[i + 1]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < pts.length; i += 2) { const dx = pts[i] - mx, dy = pts[i + 1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(a), uy = Math.sin(a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const dx = pts[i] - mx, dy = pts[i + 1] - my, u = dx * ux + dy * uy, v = -dx * uy + dy * ux;
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  // pixels -> surface : +1 pour couvrir le pixel entier
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  let l = u1 - u0 + 1, h = v1 - v0 + 1, ang = a;
  if (h > l) { [l, h] = [h, l]; ang = a + Math.PI / 2; }
  return { cx: mx + cu * ux - cv * uy, cy: my + cu * uy + cv * ux, l, h, a: ang };
}
function coinsBoite(b) {
  const ux = Math.cos(b.a), uy = Math.sin(b.a), l = b.l / 2, h = b.h / 2;
  return [[-l, -h], [l, -h], [l, h], [-l, h]].map(([u, v]) => [b.cx + u * ux - v * uy, b.cy + u * uy + v * ux]);
}
function scoreBoite(pred, w, h, b) {
  const c = coinsBoite(b), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  const ux = Math.cos(b.a), uy = Math.sin(b.a);
  let s = 0, k = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x - b.cx, dy = y - b.cy;
    if (Math.abs(dx * ux + dy * uy) <= b.l / 2 + 0.5 && Math.abs(-dx * uy + dy * ux) <= b.h / 2 + 0.5) { s += pred[y * w + x]; k++; }
  }
  return k ? s / k : 0;
}
function ordonner(p) {
  // haut-gauche, haut-droite, bas-droite, bas-gauche
  const x = [...p].sort((a, b) => a[0] - b[0]);
  const [hg, bg] = x.slice(0, 2).sort((a, b) => a[1] - b[1]);
  const [hd, bd] = x.slice(2).sort((a, b) => a[1] - b[1]);
  return [hg, hd, bd, bg];
}

// --------------------------------------------------------------- 4) lecture de chaque ligne
function decouper(src, W, H, q, hauteur, largeurMax) {
  // redresse la zone (4 coins) en une bande de 48 pixels de haut, normalisée pour le modèle
  const lw = Math.max(Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]), Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1])) | 0;
  const lh = Math.max(Math.hypot(q[0][0] - q[3][0], q[0][1] - q[3][1]), Math.hypot(q[1][0] - q[2][0], q[1][1] - q[2][1])) | 0;
  let [a, b, c, d] = q;
  let cw = lw, chh = lh;
  if (lh / Math.max(lw, 1) >= 1.5) { [a, b, c, d] = [b, c, d, a]; cw = lh; chh = lw; }  // texte vertical
  const ratio = cw / Math.max(chh, 1);
  const rw = Math.min(largeurMax, Math.ceil(hauteur * ratio));
  return { a, b, c, d, rw, ratio };
}
function remplir(t, base, largeur, sd, W, H, z) {
  const { a, b, d, rw } = z, n = 48 * largeur;
  for (let y = 0; y < 48; y++) for (let x = 0; x < rw; x++) {
    const fx = (x + 0.5) / rw, fy = (y + 0.5) / 48;
    let u = a[0] + (b[0] - a[0]) * fx + (d[0] - a[0]) * fy, v = a[1] + (b[1] - a[1]) * fx + (d[1] - a[1]) * fy;
    u = Math.min(W - 1.001, Math.max(0, u - 0.5)); v = Math.min(H - 1.001, Math.max(0, v - 0.5));
    const x0 = u | 0, y0 = v | 0, ax = u - x0, ay = v - y0;
    const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4, o = y * largeur + x;
    for (let ch = 0; ch < 3; ch++) {
      const val = (sd[i00 + ch] * (1 - ax) + sd[i10 + ch] * ax) * (1 - ay) + (sd[i01 + ch] * (1 - ax) + sd[i11 + ch] * ax) * ay;
      t[base + (2 - ch) * n + o] = val / 127.5 - 1;  // plans B, G, R
    }
  }
}
async function reconnaitre(c, boites, debut, part) {
  const W = c.width, H = c.height, sd = pixels(c).data;
  const zones = boites.map((q) => decouper(sd, W, H, q, 48, 1e9));
  const ordre = zones.map((z, i) => i).sort((i, j) => zones[i].ratio - zones[j].ratio);
  const res = new Array(boites.length).fill(null);
  for (let k = 0; k < ordre.length; k += 6) {
    const lot = ordre.slice(k, k + 6);
    const maxR = Math.max(320 / 48, ...lot.map((i) => zones[i].ratio));
    const largeur = Math.floor(48 * maxR);
    const t = new Float32Array(lot.length * 3 * 48 * largeur);
    lot.forEach((i, j) => {
      const z = zones[i];
      z.rw = Math.min(largeur, Math.ceil(48 * z.ratio));
      remplir(t, j * 3 * 48 * largeur, largeur, sd, W, H, z);
    });
    const out = await sessions.rec.run({ x: new ort.Tensor("float32", t, [lot.length, 3, 48, largeur]) });
    const p = out[sessions.rec.outputNames[0]], [, T, C] = p.dims, data = p.data;
    lot.forEach((i, j) => {
      let texte = "", somme = 0, nb = 0, avant = -1;
      for (let s = 0; s < T; s++) {
        const o = (j * T + s) * C;
        let m = 0, pm = data[o];
        for (let q = 1; q < C; q++) if (data[o + q] > pm) { pm = data[o + q]; m = q; }
        if (m !== avant && m !== 0) { texte += caracteres[m] || ""; somme += pm; nb++; }
        avant = m;
      }
      res[i] = [texte, nb ? somme / nb : 0];
    });
    avancer("lecture", debut + part * Math.min(1, (k + lot.length) / ordre.length));
  }
  return boites.map((b, i) => [b, res[i][0], res[i][1]]).filter(([, t, s]) => t.trim() && s >= 0.5);
}

function angleTexte(res) {
  const angles = [];
  for (const [b, t] of res) {
    const [[x0, y0], [x1, y1]] = b;
    if (t.length >= 6 && Math.abs(x1 - x0) > 1) angles.push(Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI);
  }
  if (angles.length < 5) return 0;
  angles.sort((a, b) => a - b);
  const m = angles.length >> 1;
  return angles.length % 2 ? angles[m] : (angles[m - 1] + angles[m]) / 2;
}
function tourner(c, angle) {
  const r = angle * Math.PI / 180, cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r));
  const nw = Math.floor(c.height * sin + c.width * cos), nh = Math.floor(c.height * cos + c.width * sin);
  const [o, x] = canvas(nw, nh);
  x.fillStyle = "#fff";
  x.fillRect(0, 0, nw, nh);
  x.translate(nw / 2, nh / 2);
  x.rotate(-r);  // même sens que cv2.getRotationMatrix2D(angle)
  x.imageSmoothingQuality = "high";
  x.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}

async function lire(bitmap, brut) {
  await preparer();
  avancer("preparation", 0);
  let W = bitmap.width, H = bitmap.height;
  // comme sur le PC : grande photo réduite à 3500 px, petite image agrandie à 2200 px
  const f = Math.max(W, H) > 3500 ? 3500 / Math.max(W, H) : (Math.max(W, H) < 2200 ? 2200 / Math.max(W, H) : 1);
  W = Math.round(W * f); H = Math.round(H * f);
  let c = redimensionner(bitmap, W, H);
  if (!brut) {
    c = redresserPage(c);
    c = eclairer(c);
  }
  avancer("detection", 0.05);
  let boites = await detecter(c);
  let res = await reconnaitre(c, boites, 0.15, brut ? 0.85 : 0.4);
  const angle = brut ? 0 : angleTexte(res);
  if (Math.abs(angle) > 0.7) {
    c = tourner(c, angle);
    avancer("detection", 0.55);
    boites = await detecter(c);
    res = await reconnaitre(c, boites, 0.6, 0.4);
  }
  const lignes = res.map(([b, t]) => {
    const xs = b.map((p) => p[0]), ys = b.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), t];
  });
  const apercu = await c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return { lignes, largeur: c.width, hauteur: c.height, apercu };
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "preparer") { await preparer(); postMessage({ type: "pret" }); }
    if (m.type === "lire") postMessage(Object.assign({ type: "resultat" }, await lire(m.image, m.brut)));
  } catch (err) {
    postMessage({ type: "erreur", message: String((err && err.message) || err) });
  }
};
