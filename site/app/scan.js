// StamDuif mobile : scan d'un pedigree (photo ou image), lu sur le téléphone, sans ordinateur.
// La lecture (ocr/moteur.js) donne des lignes de texte avec leur position ; ce fichier les range
// dans les cases de l'arbre exactement comme le logiciel (colombo/scan.py), puis enregistre.
"use strict";

// ------------------------------------------------------------------ bagues (comme scan.py)
const RE_BAGUE = new RegExp(
  String.raw`\b(DV)[\s.\-]{0,2}(\d{4,5})[\s.\-]{1,2}(\d{2})[\s.\-]{1,2}(\d{2,5})(?!\d)` +
  String.raw`|\b([A-Z]{1,3})[\s.\-]{0,2}(\d{2})[\s.\-]{1,2}(\d{3,8})(?!\d)` +
  String.raw`|\b([A-Z]{1,3})(\d{2})(\d{5,8})(?!\d)`);
const RE_BAGUE_INV = /\b(\d{4,8})\s*\/\s*((?:19|20)\d{2})\s*\/\s*([A-Z]{1,3})\b/;
const RE_BAGUE_INV_DEBUT = /^\d{4,8}\s*\/\s*(?:19|20)\d{2}\s*\/\s*[A-Z]{1,3}\b/;
// expressions avec « regard en arrière » : créées à part (un vieux navigateur ne bloque pas toute l'application)
function re(src, drapeaux) { try { return new RegExp(src, drapeaux); } catch (e) { return /(?!)/g; } }
const RE_L1 = re(String.raw`(?<![A-Za-z0-9])[lI](?=\.\s?[A-Za-z0-9])`, "g");
const RE_L2 = re(String.raw`(?<=\d)[lI|](?=\d|\b)|(?<![A-Za-z])[lI|](?=\d{2})`, "g");
const RE_O = re(String.raw`(?<=\d)[oO](?=\d)`, "g");
const PAYS_COURTS = { F: "FR", B: "BE", D: "DE", E: "ES", P: "PT", I: "IT", L: "LU", H: "HU", S: "SE", N: "NO",
  A: "AT", CZ: "CZ", RO: "RO", UK: "GB" };
// autres écritures des pays (colombo/bagues.py)
const ALIAS_PAYS = (() => {
  const a = { FR: ["F", "FRA", "FRANCE"], BE: ["B", "BEL", "BELG", "BELGIE", "BELGIQUE"], NL: ["NLD", "NED", "HOL", "NEDERLAND"],
    DV: ["D", "DE", "GER", "DEU"], GB: ["UK", "GBR", "NEHU", "NPA"], ES: ["E", "ESP"], PT: ["P", "POR"], IT: ["I", "ITA"],
    CH: ["SUI", "CHE"], LU: ["L", "LUX"], AT: ["A", "AUT", "AUS"], PL: ["POL"], CZ: ["CS", "CZE"], SK: ["SVK"],
    HU: ["H", "HUN", "MAG"], RO: ["ROM", "ROU"], SI: ["SLO", "SVN"], DK: ["DAN", "DNK"], IE: ["IRL", "IHU"],
    BG: ["BGR", "BUL"], US: ["USA", "AU", "IF"], ZA: ["SA", "RSA", "ZAF"], CN: ["CHN"], TW: ["TWN", "ROC"] };
  const r = {};
  for (const [c, l] of Object.entries(a)) { r[c] = c; l.forEach((x) => { r[x] = c; }); }
  r.IHU = "IE";
  return r;
})();
function codePays(x) { return ALIAS_PAYS[String(x || "").trim().toUpperCase()] || null; }

function trouverBague(texte) {
  const u = texte.toUpperCase();
  let m = RE_BAGUE_INV.exec(u);
  if (m) return [`${PAYS_COURTS[m[3]] || m[3]}${m[2].slice(2)}-${m[1]}`, m];
  m = RE_BAGUE.exec(u);
  if (!m) return null;
  const g = m.slice(1).filter(Boolean);
  if (g.length === 4) return [`${g[0]} ${g[1]}-${g[2]}-${g[3]}`, m];
  return [`${g[0]}${g[1]}-${g[2]}`, m];
}

// bague écrite sans pays devant (pedigrees manuscrits) : « 4292137-13 », « 1098437/18 », « 5680882-96 NL »
const RE_BAGUE_NUM = /^\s*(\d{5,8})\s*\.?\s*[-\/]\s*(\d{2})(?!\d)\s*\.?\s*([A-Z]{1,3}\b)?/;
// « / » lu comme un « 1 » : 4061771114 = 4061771/14
const RE_BAGUE_NUM_COLLEE = /^\s*(\d{7})1(\d{2})(?![\d\/])\s*([A-Z]{1,3}\b)?/;
const INDICES_PAYS = [[/BELG|KBDB|RFCB|DUIVENLIEFHEBBERSBOND/, "BE"], [/\bNPO\b|NEDERLAND/, "NL"],
  [/\bFCF\b|FRANCAISE|FRANÇAISE/, "FR"], [/\bVDT\b|DEUTSCH/, "DE"]];
function paysDuDocument(lignes) {
  const t = lignes.map((l) => l.texte.toUpperCase()).join(" ");
  for (const [rx, c] of INDICES_PAYS) if (rx.test(t)) return c;
  return null;
}
function trouverBagueNum(texte, paysDefaut) {
  const u = texte.toUpperCase();
  for (const rx of [RE_BAGUE_NUM, RE_BAGUE_NUM_COLLEE]) {
    const m = rx.exec(u);
    if (m) {
      let p = m[3] ? (PAYS_COURTS[m[3]] || m[3]) : paysDefaut;
      p = (p && codePays(p)) || paysDefaut || "BE";
      return [`${p}${m[2]}-${m[1]}`, m];
    }
  }
  return null;
}
// pays le plus fréquent des pigeons du colombier (comme feuilles.pays_habituel)
function paysHabituel() {
  const n = {};
  try {
    for (const p of D.pigeons.values()) {
      if ((p.d.statut || "") === "externe") continue;
      const m = /^[A-Z]+/.exec(String(p.d.bague || "").toUpperCase());
      if (m) n[m[0]] = (n[m[0]] || 0) + 1;
    }
  } catch (e) { /* pas de base */ }
  const k = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
  return k || "FR";
}

// ------------------------------------------------------------------ lignes de texte
function L(x0, y0, x1, y1, texte) { return { x0, y0, x1, y1, texte: String(texte).replace(/\s+$/, ""), get h() { return this.y1 - this.y0; } }; }
function mediane(v) {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
}
function rangs(lignes) {
  // ordre de lecture : rangée par rangée (même hauteur), puis de gauche à droite
  const r = [];
  for (const l of [...lignes].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const cy = (l.y0 + l.y1) / 2;
    if (r.length && Math.abs(cy - r[r.length - 1][0]) < 0.55 * Math.max(l.h, 1)) r[r.length - 1][1].push(l);
    else r.push([cy, [l]]);
  }
  return r.flatMap(([, x]) => x.sort((a, b) => a.x0 - b.x0));
}
function recoller(brutes) {
  // recolle les morceaux très proches d'une même ligne (« DV » + « 07237-11-1620 »)
  const res = [];
  for (const l of rangs(brutes.map((b) => L(...b)))) {
    const p = res[res.length - 1];
    const hmin = p ? Math.min(l.h, p.h) : 0, hmax = p ? Math.max(l.h, p.h) : 0;
    if (p && hmax < 1.7 * Math.max(hmin, 1)
        && Math.abs((p.y0 + p.y1) / 2 - (l.y0 + l.y1) / 2) < 0.4 * Math.max(hmin, 1)
        && l.x0 - p.x1 >= 0 && l.x0 - p.x1 < (/^[A-Z]{1,3}$/.test(p.texte.trim()) ? 2.5 : 0.9) * hmin) {
      res[res.length - 1] = L(p.x0, Math.min(p.y0, l.y0), l.x1, Math.max(p.y1, l.y1), p.texte + " " + l.texte);
    } else res.push(l);
  }
  return res;
}
function grouper(valeurs, ecart) {
  const g = [];
  for (const v of [...valeurs].sort((a, b) => a - b)) {
    if (g.length && v - g[g.length - 1][g[g.length - 1].length - 1] <= ecart) g[g.length - 1].push(v);
    else g.push([v]);
  }
  return g;
}
function cheminCase(g, rang) {
  let s = "";
  for (let i = 0; i < g; i++) s += ((rang >> (g - 1 - i)) & 1) === 0 ? "p" : "m";
  return s;
}
function sexeAttendu(ch) { return !ch ? "" : (ch[ch.length - 1] === "p" ? "M" : "F"); }
const CHEMINS5 = (() => { const r = [""]; let n = [""]; for (let i = 0; i < 4; i++) { n = n.flatMap((c) => [c + "p", c + "m"]); r.push(...n); } return r; })();

function completerPays(lignes, largeur) {
  // bague dont le pays (écrit tout petit) a été lu à part ou pas du tout : « 03-5343048 »
  const seule = /^\s*\d{2}[-.]\d{5,8}\s*[VMF♂♀]?\s*$/;
  const orphelines = lignes.filter((l) => seule.test(l.texte));
  if (!orphelines.length) return lignes;
  const connues = lignes.map((l) => [l, trouverBague(l.texte)]).filter(([, b]) => b).map(([l, b]) => [l, /^[A-Z]+/.exec(b[0])[0]]);
  const retirees = new Set(), remplace = new Map();
  for (const o of orphelines) {
    const cy = (o.y0 + o.y1) / 2, h = Math.max(o.h, 1);
    const voisins = lignes.filter((c) => c !== o && !retirees.has(c) && /^\s*[A-Za-z]{2,3}\s*$/.test(c.texte)
      && codePays(c.texte) && Math.abs((c.y0 + c.y1) / 2 - cy) < 1.6 * h && o.x0 - 4 * h < c.x0 && c.x0 < o.x1);
    let pays;
    if (voisins.length) {
      const v = voisins.reduce((a, c) => (Math.abs((c.y0 + c.y1) / 2 - cy) + Math.abs(c.x0 - o.x0) / 10
        < Math.abs((a.y0 + a.y1) / 2 - cy) + Math.abs(a.x0 - o.x0) / 10 ? c : a));
      retirees.add(v);
      pays = codePays(v.texte);
    } else {
      let col = connues.filter(([l]) => Math.abs(l.x0 - o.x0) < largeur * 0.04).map(([, p]) => p);
      if (!col.length) col = connues.map(([, p]) => p);
      if (!col.length) continue;
      const n = {};
      col.forEach((p) => { n[p] = (n[p] || 0) + 1; });
      pays = Object.keys(n).reduce((a, b) => (n[b] > n[a] ? b : a));
    }
    remplace.set(o, L(o.x0, o.y0, o.x1, o.y1, `${pays} ${o.texte.trim()}`));
  }
  return lignes.filter((l) => !retirees.has(l)).map((l) => remplace.get(l) || l);
}

function casesParArbre(parCol, gen0) {
  // pedigrees dont les cases ne sont pas réparties régulièrement (Pigeonix…) : par filiation
  const cases = new Map();
  const cols = [...parCol.keys()].sort((a, b) => a - b);
  if (!cols.length) return cases;
  const c0 = cols[0], lst0 = [...parCol.get(c0)].sort((a, b) => a[0].y0 - b[0].y0);
  if (c0 + gen0 !== 0) return cases;
  const a0 = lst0[lst0.length >> 1];
  cases.set(c0 + ",0", a0);
  const noeuds = [[c0, 0, a0[0].y0, -1e9, 1e9]];
  for (const c of cols.slice(1)) {
    const dispo = [...parCol.get(c)].sort((a, b) => a[0].y0 - b[0].y0);
    const nouveaux = [];
    for (const [pc, r, y, lo, hi] of noeuds) {
      if (pc !== c - 1) continue;
      const dans = dispo.filter((a) => lo <= a[0].y0 && a[0].y0 < hi);
      const dessus = dans.filter((a) => a[0].y0 < y + 2), dessous = dans.filter((a) => a[0].y0 >= y + 2);
      const pere = dessus.length ? dessus[dessus.length - 1] : null, mere = dessous.length ? dessous[0] : null;
      const milieu = pere && mere ? (pere[0].y0 + mere[0].y0) / 2 : y;
      if (pere) { cases.set(c + "," + 2 * r, pere); nouveaux.push([c, 2 * r, pere[0].y0, lo, milieu]); }
      if (mere) { cases.set(c + "," + (2 * r + 1), mere); nouveaux.push([c, 2 * r + 1, mere[0].y0, milieu, hi]); }
    }
    noeuds.push(...nouveaux);
  }
  return cases;
}

// Range les lignes dans les cases. Retourne { chemin ("", "p", "m", "pp"…) : {bague, nom, sexe, texte} }
function analyserPedigree(brutes, largeur, hauteur, paysDefaut) {
  const res = {};
  let lignes = [];
  // le nom en « gras » est parfois imprimé deux fois, légèrement décalé
  for (const l of recoller(brutes).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    if (lignes.slice(-4).some((u) => u.texte === l.texte && Math.abs(u.y0 - l.y0) < 2 && Math.abs(u.x0 - l.x0) < 3)) continue;
    lignes.push(l);
  }
  // bas de page (logiciel, copyright, site web) : toute la rangée est ignorée
  const pieds = lignes.filter((l) => /©|compuclub|generated|www\.|https?:|\(c\)\s*\d{4}/i.test(l.texte));
  if (pieds.length) lignes = lignes.filter((l) => !pieds.some((p) => Math.abs((l.y0 + l.y1) - (p.y0 + p.y1)) < 1.2 * Math.max(p.h, 1)));
  lignes = completerPays(lignes, largeur);
  let ancres = lignes.map((l) => [l, trouverBague(l.texte)])
    .filter(([l, b]) => b && l.texte.toUpperCase().indexOf(b[1][0]) <= 3);
  let trouver = trouverBague, manuscrit = false;
  if (ancres.length < 3) {
    // presque aucune bague avec pays : pedigree manuscrit « 4292137-13 » ?
    const pays = paysDuDocument(lignes) || paysDefaut || "BE";
    const num = lignes.map((l) => [l, trouverBagueNum(l.texte, pays)]).filter(([, b]) => b);
    if (num.length >= 3) { ancres = num; manuscrit = true; trouver = (t) => trouverBagueNum(t, pays); }
  }
  if (!ancres.length) return res;
  // petit signe lu devant la bague (« Q », « * ») : la ligne commence à la bague
  const nouv = new Map();
  for (const [l, b] of ancres) {
    const s = l.texte.toUpperCase().indexOf(b[1][0]);
    if (s > 0) nouv.set(l, L(l.x0 + (l.x1 - l.x0) * s / Math.max(l.texte.length, 1), l.y0, l.x1, l.y1, l.texte.slice(s)));
  }
  if (nouv.size) {
    lignes = lignes.map((l) => nouv.get(l) || l);
    ancres = ancres.map(([l, b]) => (nouv.has(l) ? [nouv.get(l), trouver(nouv.get(l).texte)] : [l, b])).filter(([, b]) => b);
  }
  const inverse = ancres.filter(([, b]) => RE_BAGUE_INV_DEBUT.test(b[1][0])).length >= 0.5 * ancres.length;
  if (inverse) lignes = lignes.filter((l) => !/^\s*[*★☆kKxX]\s*$/.test(l.texte));
  // 1) colonnes : abscisses de début des bagues
  let colsX = grouper(ancres.map(([l]) => l.x0), largeur * 0.04).map((g) => Math.min(...g));
  if (colsX.length > 5) colsX = colsX.slice(-5);
  const colonne = (x) => { let r = null; colsX.forEach((cx, i) => { if (cx <= x + largeur * 0.02) r = i; }); return r; };
  const parCol = new Map();
  for (const a of ancres) {
    const c = colonne(a[0].x0);
    if (c !== null) { if (!parCol.has(c)) parCol.set(c, []); parCol.get(c).push(a); }
  }
  const nDer = (parCol.get(colsX.length - 1) || []).length;
  const gDer = Math.min(4, Math.max(colsX.length - 1, nDer > 1 ? Math.ceil(Math.log2(nDer)) : 0));
  const gen0 = gDer - (colsX.length - 1);
  // 2) zone verticale des cases
  let autres = [...parCol.entries()].filter(([c]) => c > 0).flatMap(([, l]) => l.map((a) => a[0]));
  if (!autres.length) autres = ancres.map(([l]) => l);
  const haut = Math.min(...autres.map((l) => l.y0)) - 2;
  const derniere = Math.max(...parCol.keys());
  const ysDer = parCol.get(derniere).map(([l]) => l.y0).sort((a, b) => a - b);
  const ecarts = ysDer.slice(1).map((y, i) => y - ysDer[i]).filter((e) => e > 2);
  const pasDer = ecarts.length ? mediane(ecarts) : 0;
  const basDer = lignes.filter((l) => colonne(l.x0) === derniere).map((l) => l.y1);
  let bas = pasDer ? ysDer[ysDer.length - 1] + pasDer : (basDer.length ? Math.max(...basDer) : hauteur);
  // manuscrit : une bague illisible en bas de la dernière colonne ne doit pas raccourcir la zone
  if (manuscrit && basDer.length) bas = Math.max(bas, Math.max(...basDer));
  const H = Math.max(bas - haut, 1);
  const hl = mediane(lignes.map((l) => l.h)) || 10;
  // 3) une bague par case
  let cases = new Map();
  if (inverse) cases = casesParArbre(parCol, gen0);
  else {
    for (const [c, lst] of parCol) {
      const g = c + gen0, n = 2 ** g;
      if (g === 0) {
        // sujet : la bague écrite en taille normale (pas le grand titre)
        cases.set(c + ",0", lst.reduce((a, x) => (Math.abs(x[0].h - hl) < Math.abs(a[0].h - hl) ? x : a)));
        continue;
      }
      for (const a of lst) {
        const rang = Math.min(Math.max(Math.floor((a[0].y0 - haut + 0.25 * (pasDer || hl * 4)) / (H / n)), 0), n - 1);
        if (!cases.has(c + "," + rang)) cases.set(c + "," + rang, a);
      }
    }
  }
  const cle = (k) => k.split(",").map(Number);
  // 4) les autres lignes vont sous la bague la plus proche au-dessus, dans la même colonne
  const contenu = new Map([...cases.keys()].map((k) => [k, []]));
  const fermees = new Set(), nomsDessus = new Map();
  let lignesC = lignes;
  if (inverse) {
    const pris = new Set();
    for (const [k, [al]] of cases) {
      const [kc] = cle(k);
      const dessus = lignes.filter((l) => colonne(l.x0) === kc && l !== al && al.y0 - 1.35 * hl <= l.y0 && l.y0 < al.y0 - 0.3 * hl
        && Math.abs((l.x0 + l.x1) - (al.x0 + al.x1)) < largeur * 0.12);
      if (dessus.length) {
        const n = dessus.reduce((a, l) => (l.y0 > a.y0 ? l : a));
        if (!trouverBague(n.texte) && n.texte.length <= 30) { nomsDessus.set(k, n.texte.trim()); pris.add(n); }
      }
    }
    lignesC = lignes.filter((l) => !pris.has(l) && !/^\s*(m[âa]le|femelle)\s*$/i.test(l.texte));
  }
  for (const l of rangs(lignesC)) {
    const c = colonne(l.x0);
    if (c === null) continue;
    const g = c + gen0;
    const candidats = [...cases.entries()].filter(([k, a]) => cle(k)[0] === c && a[0].y0 <= l.y0 + 1);
    if (!candidats.length) continue;
    const [k, [al]] = candidats.reduce((a, x) => (x[1][0].y0 > a[1][0].y0 ? x : a));
    const lst = contenu.get(k);
    if (l === al) { lst.unshift(l); continue; }
    if (fermees.has(k)) continue;
    if (!inverse && g > 0 && l.y0 > haut + (cle(k)[1] + 1) * H / (2 ** g) - 1) continue;
    const prec = lst.length ? lst[lst.length - 1] : al;
    if (l.y0 - prec.y1 > 3.5 * hl) { fermees.add(k); continue; }
    if (Math.abs(l.x0 - al.x0) > (g ? largeur / 5 : largeur / 3)) continue;
    if (lst.length && Math.abs((l.y0 + l.y1) - (prec.y0 + prec.y1)) < 1.1 * hl) {
      // morceau de la même ligne (photo) : on recolle dans l'ordre
      const [a, b] = l.x0 >= prec.x0 ? [prec, l] : [l, prec];
      const esp = Math.max(1, Math.round((b.x0 - a.x1) / (0.5 * Math.max(l.h, 1))));
      lst[lst.length - 1] = L(a.x0, Math.min(a.y0, b.y0), Math.max(a.x1, b.x1), Math.max(a.y1, b.y1), a.texte + " ".repeat(esp) + b.texte);
      continue;
    }
    lst.push(l);
  }
  for (const [k, lst] of contenu) {
    if (!lst.length) continue;
    const [c, rang] = cle(k), g = c + gen0, ch = cheminCase(g, rang);
    const [al, b] = cases.get(k);
    const reste = lst[0].texte.toUpperCase().replace(b[1][0], "").replace(/^[\s\-.]+|[\s\-.]+$/g, "");
    const suite = lst.slice(1);
    let nom = "";
    if (inverse) { nom = nomsDessus.get(k) || ""; if (nom === "?" || nom === "-") nom = ""; }
    else if (suite.length && suite[0].y0 - lst[0].y0 < 1.8 * hl && !/^\s*\d+[.)]/.test(suite[0].texte)) nom = suite.shift().texte.trim();
    const pas = suite.slice(1).map((x, i) => x.y0 - suite[i].y0).filter((d) => d > 0.5 * hl).sort((a, b) => a - b);
    const pasNormal = pas.length ? pas[pas.length >> 2] : hl;
    let corps = [];
    suite.forEach((x, i) => { if (i && x.y0 - suite[i - 1].y0 > 1.6 * pasNormal) corps.push(""); corps.push(x.texte); });
    let sexe = sexeAttendu(ch);
    if (!sexe && inverse) {
      const proches = lignes.filter((x) => al.y0 - 4 * hl <= x.y0 && x.y0 < al.y0 && Math.abs(x.x0 - al.x0) < largeur * 0.15).map((x) => x.texte).join(" ");
      sexe = /m[âa]le/i.test(proches) ? "M" : (/femelle/i.test(proches) ? "F" : "");
    } else if (!sexe) {
      const r = reste + " " + lst[0].texte;
      sexe = /♀|\b[VF]\b/.test(r) ? "F" : (/♂|\bM\b/.test(r) ? "M" : "");
    }
    if (inverse && corps.length && ["?", "-"].includes(corps[0].trim())) corps = corps.slice(1);
    corps = corps.map((x) => x.replace(RE_L1, "1").replace(RE_L2, "1").replace(RE_O, "0"));
    res[ch] = { bague: b[0], nom, sexe, texte: corps.join("\n").replace(/^\n+|\n+$/g, "") };
  }
  return res;
}

// ------------------------------------------------------------------ enregistrement (comme scan.enregistrer)
function estAncetre(a, x) {
  // a est-il un ancêtre de x ? (évite qu'un pigeon devienne son propre ancêtre)
  const vus = new Set(), pile = [x];
  while (pile.length) {
    const p = D.pigeons.get(pile.pop());
    if (!p || vus.has(p.u)) continue;
    vus.add(p.u);
    for (const par of [p.d.pere_id, p.d.mere_id]) { if (par === a) return true; if (par) pile.push(par); }
  }
  return false;
}
async function enregistrerScan(cases, auColombier) {
  // un même pigeon peut figurer plusieurs fois (consanguinité) : on garde la version la plus complète
  const meilleur = {};
  for (const ch of CHEMINS5) {
    const d = cases[ch];
    if (!d || !d.bague) continue;
    const kb = cleBague(d.bague), m = meilleur[kb] || (meilleur[kb] = { nom: "", texte: "" });
    for (const champ of ["nom", "texte"]) if ((d[champ] || "").trim().length > m[champ].trim().length) m[champ] = d[champ];
  }
  const ids = {};
  let crees = 0, completes = 0;
  for (const ch of CHEMINS5) {
    let d = cases[ch];
    if (!d || !(d.bague || d.nom)) continue;
    if (d.bague) { const m = meilleur[cleBague(d.bague)]; d = Object.assign({}, d, m.nom ? { nom: m.nom } : {}, m.texte ? { texte: m.texte } : {}); }
    const existant = d.bague ? pigeonParBague(d.bague) : null;
    if (existant) {
      const e = existant.d, maj = {};
      for (const [champ, src] of [["nom", "nom"], ["sexe", "sexe"], ["texte_pedigree", "texte"]]) {
        const val = (d[src] || "").trim(), ancien = (e[champ] || "").trim();
        const plusComplet = champ === "texte_pedigree" && val !== ancien && val.split("\n").length >= ancien.split("\n").length + 2;
        if (val && (!ancien || plusComplet)) maj[champ] = val;
      }
      if (sexeAttendu(ch) && e.sexe !== sexeAttendu(ch)) maj.sexe = sexeAttendu(ch);
      if (Object.keys(maj).length) {
        await enregistrer("pigeons", existant.u, Object.assign({}, e, maj, { modifie: horodatage() }));
        completes++;
      }
      ids[ch] = existant.u;
    } else {
      const u = nouvelUid(), b = d.bague ? normaliserBague(d.bague) : "";
      await enregistrer("pigeons", u, {
        bague: b, nom: (d.nom || "").trim(), sexe: d.sexe || "", couleur: "", texte_pedigree: (d.texte || "").trim(),
        statut: ch === "" && auColombier ? "actif" : "externe", annee: anneeDeBague(b), cree: horodatage(), modifie: horodatage() });
      ids[ch] = u;
      crees++;
    }
  }
  // le pedigree scanné fait foi pour les parents
  for (const [ch, u] of Object.entries(ids)) {
    const p = D.pigeons.get(u);
    const maj = {};
    for (const [x, champ] of [["p", "pere_id"], ["m", "mere_id"]]) {
      const par = ids[ch + x];
      if (par && p.d[champ] !== par && par !== u && !estAncetre(u, par)) maj[champ] = par;
    }
    if (Object.keys(maj).length) await enregistrer("pigeons", u, Object.assign({}, p.d, maj, { modifie: horodatage() }));
  }
  return [crees, completes, ids[""]];
}

// ------------------------------------------------------------------ écrans
let scanCourant = null;  // { cases, apercu (URL), largeur, hauteur }
let lecteurOCR = null;

function libelleCase(ch) {
  if (!ch) return t("sujet");
  return ch.split("").map((x) => t(x === "p" ? "pere" : "mere")).join(" › ");
}
function compatibleScan() {
  return typeof OffscreenCanvas !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && "caches" in self;
}

function ecranScanner() {
  if (location.hash.includes("?verif") && scanCourant) return ecranVerifScan();
  const deja = localStorage.getItem("sd_ocr_pret") === "1";
  vue().innerHTML = titre(t("scan_titre")) + `
    <div class="carte"><p>${t("scan_intro")}</p>
      <label class="bouton">📷 ${t("scan_photo")}<input type="file" id="photo" accept="image/*" capture="environment" hidden></label>
      <label class="bouton second">🖼️ ${t("scan_galerie")}<input type="file" id="galerie" accept="image/*" hidden></label>
    </div>
    <div id="progres" class="carte" hidden><p id="etape" class="gris"></p><div class="jauge"><div id="jauge"></div></div></div>
    <details class="carte"><summary>💡 ${t("scan_conseils_titre")}</summary><p class="aide">${t("scan_conseils")}</p></details>
    ${deja ? "" : `<p class="aide">ℹ️ ${t("scan_premiere")}</p>`}`;
  if (!compatibleScan()) {
    $("#progres").hidden = false;
    $("#etape").textContent = t("scan_incompatible");
    document.querySelectorAll("#vue input[type=file]").forEach((i) => { i.disabled = true; });
    return;
  }
  const choisir = (ev) => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (f) lireImage(f); };
  $("#photo").onchange = choisir;
  $("#galerie").onchange = choisir;
}

async function lireImage(fichier) {
  if (lectureSeuleBloque()) return;
  const etapes = { telechargement: "scan_e_dl", demarrage: "scan_e_demarrage", preparation: "scan_e_prep", detection: "scan_e_detection", lecture: "scan_e_lecture" };
  $("#progres").hidden = false;
  document.querySelectorAll("#vue label.bouton").forEach((b) => { b.style.pointerEvents = "none"; b.style.opacity = ".5"; });
  const montrer = (cle, part) => {
    const e = $("#etape"), j = $("#jauge");
    if (e) e.textContent = t(cle) + (part != null ? ` ${Math.round(part * 100)} %` : "");
    if (j) j.style.width = Math.round((part || 0) * 100) + "%";
  };
  montrer("scan_e_ouverture", null);
  try {
    const image = await createImageBitmap(fichier, { imageOrientation: "from-image" }).catch(() => createImageBitmap(fichier));
    if (lecteurOCR) lecteurOCR.terminate();
    lecteurOCR = new Worker("ocr/moteur.js", { type: "module" });
    const r = await new Promise((ok, ko) => {
      lecteurOCR.onerror = (e) => ko(new Error(e.message || "worker"));
      lecteurOCR.onmessage = (e) => {
        const m = e.data;
        if (m.type === "progression") montrer(etapes[m.etape] || "scan_e_lecture", m.part);
        else if (m.type === "resultat") ok(m);
        else if (m.type === "erreur") ko(new Error(m.message));
      };
      lecteurOCR.postMessage({ type: "lire", image }, [image]);
    });
    lecteurOCR.terminate();
    lecteurOCR = null;
    localStorage.setItem("sd_ocr_pret", "1");
    // scripts du moteur gardés aussi sur le téléphone : le scan marche ensuite sans internet
    caches.open("stamduif-ocr-1").then((c) => c.addAll(["ocr/moteur.js", "ocr/ort.wasm.min.mjs", "ocr/ort-wasm-simd-threaded.mjs"])).catch(() => {});
    const cases = analyserPedigree(r.lignes, r.largeur, r.hauteur, paysHabituel());
    if (!Object.keys(cases).length) {
      montrer("scan_rien", null);
      document.querySelectorAll("#vue label.bouton").forEach((b) => { b.style.pointerEvents = ""; b.style.opacity = ""; });
      return;
    }
    if (scanCourant && scanCourant.apercu) URL.revokeObjectURL(scanCourant.apercu);
    scanCourant = { cases, apercu: URL.createObjectURL(r.apercu), vides: false };
    location.hash = "#/scanner?verif";
  } catch (e) {
    if (lecteurOCR) { lecteurOCR.terminate(); lecteurOCR = null; }
    montrer("scan_erreur", null);
    $("#etape").textContent += " (" + (e && e.message ? e.message : e) + ")";
    document.querySelectorAll("#vue label.bouton").forEach((b) => { b.style.pointerEvents = ""; b.style.opacity = ""; });
  }
}

function ecranVerifScan() {
  const s = scanCourant, cases = s.cases;
  const trouvees = CHEMINS5.filter((ch) => cases[ch]).length;
  const bloc = (ch, i) => {
    const d = cases[ch] || { bague: "", nom: "", sexe: sexeAttendu(ch), texte: "" };
    const vide = !cases[ch];
    const deja = d.bague && pigeonParBague(d.bague);
    return `<details class="carte casescan${vide ? " vide" : ""}" data-ch="${ch}" ${ch === "" ? "open" : ""} ${vide && !s.vides ? "hidden" : ""}>
      <summary>${ch ? sexeIcone(sexeAttendu(ch)) : "⭐"}<span class="txt"><small>${esc(libelleCase(ch))}</small>
        <b id="r${i}">${esc(d.bague || "—")}</b> <span class="nom" id="rn${i}">${esc(d.nom || "")}</span></span>
        ${deja ? `<span class="puce">${t("scan_deja")}</span>` : ""}<span class="chev">›</span></summary>
      ${champ(t("bague"), entree("b" + i, d.bague, "text", 'autocapitalize="characters" autocomplete="off"'))}
      ${champ(t("nom"), entree("n" + i, d.nom))}
      ${ch ? "" : champ(t("sexe"), selection("s" + i, [["", t("inconnu")], ["M", t("male")], ["F", t("femelle")]], d.sexe))}
      ${champ(t("texte_pedigree"), `<textarea id="t${i}" rows="${Math.min(8, Math.max(2, (d.texte || "").split("\n").length + 1))}">${esc(d.texte || "")}</textarea>`)}
    </details>`;
  };
  vue().innerHTML = titre(t("scan_verif"), true) + `
    <div class="carte"><a href="${s.apercu}" target="_blank" rel="noopener"><img src="${s.apercu}" class="apercu scan" alt=""></a>
      <p class="aide">${t("scan_trouvees").replace("{n}", trouvees)} ${t("scan_verif_aide")}</p></div>
    <form id="f" class="form">
      ${CHEMINS5.map(bloc).join("")}
      <label class="case"><input type="checkbox" id="vides" ${s.vides ? "checked" : ""}> ${t("scan_vides")}</label>
      <label class="case"><input type="checkbox" id="colombier" checked> ${t("scan_au_colombier")}</label>
      <div class="actions"><button class="bouton" type="submit">💾 ${t("enregistrer")}</button>
      <button class="bouton second" type="button" id="refaire">📷 ${t("scan_refaire")}</button></div>
    </form>`;
  const lire = () => {
    const r = {};
    CHEMINS5.forEach((ch, i) => {
      const bague = v("b" + i), nom = v("n" + i), texte = ($("#t" + i).value || "").replace(/\s+$/, "");
      if (!bague && !nom && !texte) return;
      r[ch] = { bague, nom, texte, sexe: ch ? sexeAttendu(ch) : v("s" + i) };
    });
    return r;
  };
  $("#vides").onchange = () => {
    s.vides = $("#vides").checked;
    document.querySelectorAll(".casescan.vide").forEach((e) => { e.hidden = !s.vides; });
  };
  // le résumé de chaque case suit ce qui est tapé
  CHEMINS5.forEach((ch, i) => {
    $("#b" + i).oninput = () => { $("#r" + i).textContent = v("b" + i) || "—"; };
    $("#n" + i).oninput = () => { $("#rn" + i).textContent = v("n" + i); };
  });
  $("#refaire").onclick = () => { location.hash = "#/scanner"; };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const cases2 = lire();
    if (!cases2[""] || !cases2[""].bague) { message(t("scan_sujet_requis")); return; }
    const [crees, completes, sujet] = await enregistrerScan(cases2, $("#colombier").checked);
    URL.revokeObjectURL(s.apercu);
    scanCourant = null;
    location.replace("#/pigeon/" + sujet);
    setTimeout(() => message(t("scan_enregistre").replace("{c}", crees).replace("{m}", completes)), 300);
  };
}
