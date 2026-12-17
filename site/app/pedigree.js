// StamDuif mobile : dessin du pedigree (A4 paysage) et partage en PDF ou en image.
"use strict";

const PED_L = 2067, PED_H = 2923;  // A4 portrait à 250 points par pouce (comme le logiciel)

function profil() {
  const p = D.profil && D.profil.get("profil0000");
  return p ? p.d : null;
}
function enLectureSeule() { const p = profil(); return !!(p && p.etat === "expire"); }

// arbre : clés 0 (sujet), 1-2 (parents), 3-6, 7-14, 15-30 (ordre : père avant mère)
function idsArbre(u, gens) {
  const ids = [u];
  for (let i = 0; ids.length < Math.pow(2, gens) - 1; i++) {
    const f = ids[i] && D.pigeons.get(ids[i]);
    ids.push(f ? f.d.pere_id || null : null, f ? f.d.mere_id || null : null);
  }
  return ids;
}

function marquesRepetees(ids) {
  // pigeon présent 2 fois ou plus, ou couple répété : case mise en valeur (comme sur le PC)
  const vus = {}, marques = new Set();
  ids.forEach((x, i) => { if (x) (vus[x] = vus[x] || []).push(i); });
  Object.values(vus).forEach((l) => { if (l.length > 1) l.forEach((i) => marques.add(i)); });
  const couples = {};
  for (let i = 0; 2 * i + 2 < ids.length; i++) {
    const p = ids[2 * i + 1], m = ids[2 * i + 2];
    if (p && m) (couples[p + "|" + m] = couples[p + "|" + m] || []).push(2 * i + 1, 2 * i + 2);
  }
  Object.values(couples).forEach((l) => { if (l.length > 2) l.forEach((i) => marques.add(i)); });
  return marques;
}

// ------------------------------------------------------------------ dessin identique au logiciel
// Bas de la feuille (coordonnées + pied de page), comme BAS_PAGE de colombo/pedigree_pdf.py
const BAS_PAGE = 812;

// Port de colombo/pedigree_pdf.py : modèle « classique » (generer) et modèles libres (generer_modele).
// Coordonnées en points A4 portrait (595 x 842), mesurées depuis le haut, comme sur le PC.
const PT = PED_L / 595.28;
const POLICES = { Mono: "PedMono", Sans: "PedSans", SansBold: "PedSansBold", ArialBold: "PedArialBold" };
let policesPretes = null;
function chargerPolices() {
  if (policesPretes) return policesPretes;
  const f = [["PedMono", "Inconsolata-Regular"], ["PedSans", "DejaVuSans"], ["PedSansBold", "DejaVuSans-Bold"], ["PedArialBold", "LiberationSans-Bold"]];
  policesPretes = Promise.all(f.map(([n, fichier]) => {
    const ff = new FontFace(n, `url(polices/${fichier}.woff2)`);
    return ff.load().then((x) => document.fonts.add(x)).catch(() => null);
  }));
  return policesPretes;
}
function rgb(c) { return /^#?[0-9a-f]{6}$/i.test(c || "") ? "#" + String(c).replace("#", "") : null; }
function clair(hex) { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >= 127.5; }
function assombrir(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f).toString(16).padStart(2, "0")).join("");
}
function chargerImage(src) {
  return new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
}
// textwrap.wrap de Python (coupure aux espaces, mots trop longs coupés, traits d'union entre lettres)
const RE_TIRET = (() => { try { return new RegExp("(?<=[A-Za-zÀ-ÿ]-)(?=[A-Za-zÀ-ÿ])"); } catch (e) { return null; } })();
function envelopper(texte, largeur) {
  const morceaux = [];
  for (const m of String(texte).split(/(\s+)/)) {
    if (!m) continue;
    if (/^\s/.test(m) || !RE_TIRET) morceaux.push(m); else morceaux.push(...m.split(RE_TIRET));
  }
  const ch = morceaux.reverse(), lignes = [];
  while (ch.length) {
    let cur = [], n = 0;
    if (lignes.length && ch[ch.length - 1].trim() === "") ch.pop();
    while (ch.length) {
      const l = ch[ch.length - 1].length;
      if (n + l <= largeur) { cur.push(ch.pop()); n += l; } else break;
    }
    if (ch.length && ch[ch.length - 1].length > largeur) {
      const reste = Math.max(1, largeur - n);
      const c = ch.pop();
      cur.push(c.slice(0, reste)); n += reste;
      ch.push(c.slice(reste));
    }
    if (cur.length && cur[cur.length - 1].trim() === "") { n -= cur[cur.length - 1].length; cur.pop(); }
    if (cur.length) lignes.push(cur.join(""));
  }
  return lignes;
}
function decouper(texte, largeur) {
  let l = [];
  for (const ligne of String(texte || "").split("\n")) { const w = envelopper(ligne, Math.max(largeur, 4)); l = l.concat(w.length ? w : [""]); }
  while (l.length && !l[l.length - 1].trim()) l.pop();
  return l;
}

class PagePed {
  constructor(ctx, ajuster = true) { this.x = ctx; this.ajuster = ajuster; this.encre = "#000"; }
  largeur(s, police, taille) { this.x.font = `${taille}px ${POLICES[police]}`; return this.x.measureText(s).width; }
  texte(x, y, s, police, taille, espace = 0) {
    const c = this.x;
    c.fillStyle = this.encre;
    c.font = `${taille}px ${POLICES[police]}`;
    if (espace && "letterSpacing" in c) c.letterSpacing = espace + "px";
    c.fillText(s, x, y);
    if (espace && "letterSpacing" in c) c.letterSpacing = "0px";
  }
  symbole(sexe, ox, oy, e = 1) {
    const sym = PED_SYMBOLES[sexe === "F" ? "female" : "male"], c = this.x;
    c.beginPath();
    for (const sub of sym.subpaths) {
      for (const [op, p] of sub) {
        if (op === "m") c.moveTo(ox + p[0] * e, oy + p[1] * e);
        else if (op === "l") c.lineTo(ox + p[0] * e, oy + p[1] * e);
        else c.bezierCurveTo(ox + p[0] * e, oy + p[1] * e, ox + p[2] * e, oy + p[3] * e, ox + p[4] * e, oy + p[5] * e);
      }
      c.closePath();
    }
    c.fillStyle = this.encre;
    c.fill("nonzero");
  }
  arrondi(x, y, w, h, r) {
    const c = this.x;
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r);
    c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
    c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r);
    c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.closePath();
  }
  rogner(x, y, w, h) { const c = this.x; c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); }
  image(img, x, y, w, h, cadre = false) {
    if (!img) return false;
    const e = Math.min(w / img.width, h / img.height), dw = img.width * e, dh = img.height * e;
    const dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
    this.x.drawImage(img, dx, dy, dw, dh);
    if (cadre) { this.x.strokeStyle = "#666"; this.x.lineWidth = 0.8; this.x.strokeRect(dx, dy, dw, dh); }
    return true;
  }
  // ---- modèle classique
  caseClassique(x, y, w, h, pig, dxSym = 0, dxNom = 5, dxTxt = 3, dyTxt = 34, trait = true) {
    const c = this.x, vedette = !!(pig && pig.vedette);
    const fond = rgb(pig && pig.couleur) || (vedette ? "#e6e6e6" : "#ffffff");
    const sombre = !clair(fond), encre = sombre ? "#ffffff" : "#000000";
    c.fillStyle = fond; c.strokeStyle = "#666666"; c.lineWidth = 1;
    this.arrondi(x + 0.5, y + 0.5, w - 1, h - 1, 2.5); c.fill(); c.stroke();
    c.fillStyle = vedette && !sombre ? "#000000" : sombre ? encre : "#666666";
    if (trait) c.fillRect(x + 1, y + 25, w - 2, 1);
    if (!pig) return;
    this.encre = encre;
    this.rogner(x + 1, y + 1, w - 2, h - 2);
    if (pig.sexe === "M" || pig.sexe === "F") this.symbole(pig.sexe, x + dxSym, y);
    this.texte(x + 5, y + 11, pig.bague || "", "ArialBold", 9);
    const nom = pig.nom || "";
    this.texte(x + dxNom, y + 22, nom, "Mono", 8);
    this.texte(x + dxNom - 0.5, y + 22, nom, "Mono", 8);
    let lignes = [], debut = 0, pas = 0, taille = 8;
    for (taille of [8, 7.5, 7, 6.5, 6, 5.5, 5]) {
      lignes = decouper(pig.texte || "", Math.max(Math.floor((w - 6) / (taille / 2)), 8));
      debut = dyTxt - (8 - taille); pas = taille * 1.125;
      if (!this.ajuster || debut + (lignes.length - 1) * pas + 2 <= h - 1) break;
    }
    let yy = y + debut;
    for (const m of lignes) { if (yy > y + h + pas) break; this.texte(x + dxTxt, yy, m, "Mono", taille); yy += pas; }
    this.x.restore();
    this.encre = "#000";
    if (vedette) { c.strokeStyle = "#000"; c.lineWidth = 2; this.arrondi(x + 1, y + 1, w - 2, h - 2, 2); c.stroke(); }
  }
  entete(pig, largeurMax) {
    const bague = (pig.bague || "") + " ";
    let t1 = 22, t2 = 18;
    if (largeurMax) {
      const tw = this.largeur(bague, "SansBold", 22) + 18;
      if (tw > largeurMax) t1 = 22 * largeurMax / tw;
      const tn = this.largeur(pig.nom || "", "SansBold", 18);
      if (tn > largeurMax) t2 = 18 * largeurMax / tn;
    }
    this.texte(36, 52, bague, "SansBold", t1);
    if (pig.sexe === "M" || pig.sexe === "F") {
      const tw = this.largeur(bague, "SansBold", t1), e = 1.375 * t1 / 22;
      this.symbole(pig.sexe, 36 + tw + 2.64 * t1 / 22 - 114 * e, 52 - 8.258 * t1 / 22 - 12 * e, e);
    }
    this.texte(36, 76, pig.nom || "", "SansBold", t2);
  }
  coordonnees(coord) {
    const lignes = coord.lignes || [];
    let y = BAS_PAGE - 13 * (lignes.length - 1);
    if (coord.titre) this.texte(36, y - 15, coord.titre, "ArialBold", 11);
    for (const l of lignes) { this.texte(36, y, l, "Mono", 10, 0.375); y += 13; }
  }
  filigrane(img) {
    if (!img) return;
    let w = 420, h = w * img.height / img.width;
    if (h > 600) { h = 600; w = 600 * img.width / img.height; }
    this.x.drawImage(img, (28 + 566) / 2 - w / 2, (28 + 670) / 2 - h / 2, w, h);
  }
  logo(img, coord, xMax) {
    if (!img) return;
    const lignes = coord.lignes || [];
    const hautBloc = BAS_PAGE - 13 * (lignes.length - 1) - (coord.titre ? 15 : 0);
    const bas = hautBloc - 14, dh = Math.min(bas - 458, 110), dw = xMax - 6 - 36;
    if (dh < 20 || dw < 20) return;
    const e = Math.min(dw / img.width, dh / img.height);
    this.x.drawImage(img, 36, bas - img.height * e, img.width * e, img.height * e);
  }
  pied(s) { this.texte(566 - this.largeur(s, "Sans", 8), BAS_PAGE, s, "Sans", 8); }
  // ---- modèles libres
  caseLibre(x, y, w, h, pig, st, cle) {
    const c = this.x, vedette = !!(pig && pig.vedette);
    let fond = rgb(pig && pig.couleur);
    if (!fond) {
      if (st.branches && cle !== "sujet") fond = chemin(cle)[0] === "p" ? "#e8f0fb" : "#fbebf2";
      else fond = rgb(st.fond) || "#ffffff";
      if (vedette) fond = assombrir(fond, 0.9);
    }
    const sombre = !clair(fond), encre = sombre ? "#ffffff" : "#000000";
    const r = parseFloat(st.rayon != null ? st.rayon : 2.5), bord = rgb(st.bord) || "#666666";
    if (st.ombre) { c.fillStyle = "#b8b8b8"; this.arrondi(x + 2.5, y + 2.5, w, h, r); c.fill(); }
    c.fillStyle = fond; c.strokeStyle = bord; c.lineWidth = 0.9;
    this.arrondi(x + 0.5, y + 0.5, w - 1, h - 1, r); c.fill(); c.stroke();
    const petit = h < 30, ht = petit ? 7 : Math.min(9, Math.max(7, h / 6)), haut = petit ? ht + 3 : ht + 15;
    const bandeau = rgb(st.bandeau);
    if (bandeau && !petit && !(pig && pig.couleur)) { c.fillStyle = bandeau; c.fillRect(x + 1, y + 1, w - 2, Math.min(haut, h - 1) - 1); }
    if (!petit && h > haut + 4) { c.fillStyle = vedette ? "#000" : bord; c.fillRect(x + 1, y + haut - 0.8, w - 2, 0.8); }
    if (pig) {
      this.rogner(x + 1, y + 1, w - 2, h - 2);
      this.encre = encre;
      const e = petit ? Math.min(1, Math.max(0.55, h / 34)) : 1;
      if (pig.sexe === "M" || pig.sexe === "F") this.symbole(pig.sexe, x + w - 3 - 126 * e, y + (petit ? 0 : 0.5) - 2 * e, e);
      this.encre = sombre ? encre : (rgb(st.bague) || "#000000");
      const bague = pig.bague || "";
      let tb = ht;
      while (tb > 5 && this.largeur(bague, "ArialBold", tb) > w - 8 - 14 * e) tb -= 0.5;
      this.texte(x + 4, y + tb + 2, bague, "ArialBold", tb);
      this.encre = encre;
      const nom = pig.nom || "";
      if (petit) {
        if (h >= 17) { const tn = Math.min(6.5, h / 3); this.texte(x + 4, y + tb + 3 + tn, nom, "Mono", tn); this.texte(x + 3.6, y + tb + 3 + tn, nom, "Mono", tn); }
      } else {
        this.texte(x + 4, y + ht + 12, nom, "Mono", ht - 1);
        this.texte(x + 3.5, y + ht + 12, nom, "Mono", ht - 1);
        const base = parseFloat(st.taille || 8);
        const tailles = [base, base - 0.5, base - 1, base - 1.5, base - 2, base - 2.5, 5.5, 5].filter((t) => t >= 5);
        let lignes = [], pas = 0, debut = 0, taille = 5;
        for (taille of (tailles.length ? tailles : [5])) {
          lignes = decouper(pig.texte || "", Math.floor((w - 6) / (taille / 2)));
          pas = taille * 1.125; debut = haut + taille + 1;
          if (debut + (lignes.length - 1) * pas + 2 <= h - 1) break;
        }
        let yy = y + debut;
        for (const m of lignes) { if (yy > y + h + pas) break; this.texte(x + 3, yy, m, "Mono", taille); yy += pas; }
      }
      c.restore();
      this.encre = "#000";
    }
    if (vedette) { c.strokeStyle = "#000"; c.lineWidth = 1.8; this.arrondi(x + 1, y + 1, w - 2, h - 2, r); c.stroke(); }
  }
  liaisons(cases, couleur) {
    const c = this.x;
    c.strokeStyle = rgb(couleur) || "#666666"; c.lineWidth = 0.8;
    for (const [k, [x, y, w, h]] of Object.entries(cases)) {
      const ch = chemin(k), pa = cases[cle(ch + "p")], pb = cases[cle(ch + "m")];
      if (!pa || !pb) continue;
      const x0 = x + w, y0 = y + h / 2, xp = Math.min(pa[0], pb[0]), xm = x0 + (xp - x0) / 2;
      const ya = pa[1] + pa[3] / 2, yb = pb[1] + pb[3] / 2;
      c.beginPath();
      c.moveTo(x0, y0); c.lineTo(xm, y0); c.moveTo(xm, ya); c.lineTo(xm, yb);
      c.moveTo(xm, ya); c.lineTo(pa[0], ya); c.moveTo(xm, yb); c.lineTo(pb[0], yb);
      c.stroke();
    }
  }
  enteteLibre(x, y, pig, largeurMax) {
    const bague = (pig.bague || "") + " ";
    let t1 = 22;
    const tw = this.largeur(bague, "SansBold", t1) + 18;
    if (tw > largeurMax) t1 = Math.max(10, 22 * largeurMax / tw);
    const tn = this.largeur(pig.nom || "", "SansBold", 18);
    const t2 = tn ? Math.max(9, 18 * Math.min(1, largeurMax / tn)) : 18;
    this.texte(x, y, bague, "SansBold", t1);
    if (pig.sexe === "M" || pig.sexe === "F") {
      const w2 = this.largeur(bague, "SansBold", t1), e = 1.375 * t1 / 22;
      this.symbole(pig.sexe, x + w2 + 2.64 * t1 / 22 - 114 * e, y - 8.258 * t1 / 22 - 12 * e, e);
    }
    this.texte(x, y + 24 * t1 / 22, pig.nom || "", "SansBold", t2);
  }
  coordLibre(x, y, coord, largeurMax) {
    // réduit le bloc si besoin pour ne pas déborder sur une case voisine
    const lignes = coord.lignes || [];
    let e = 1;
    if (largeurMax) {
      const larg = Math.max(this.largeur(coord.titre || "", "ArialBold", 11),
        ...lignes.map((l) => this.largeur(l, "Mono", 10) + 0.375 * l.length));
      if (larg > largeurMax && largeurMax > 0) e = Math.max(largeurMax / larg, 0.6);
    }
    if (coord.titre) { this.texte(x, y, coord.titre, "ArialBold", 11 * e); y += 15 * e; }
    for (const l of lignes) { this.texte(x, y, l, "Mono", 10 * e, 0.375 * e); y += 13 * e; }
  }
  texteLibre(t) {
    const taille = parseFloat(t.taille || 12);
    this.encre = rgb(t.couleur) || "#000000";
    let y = parseFloat(t.y || 0);
    for (const l of String(t.texte || "").split("\n")) { this.texte(parseFloat(t.x || 0), y + taille, l, t.gras ? "SansBold" : "Sans", taille); y += taille * 1.25; }
    this.encre = "#000";
  }
}

function cle(ch) { return { "": "sujet", p: "pere", m: "mere" }[ch] != null ? { "": "sujet", p: "pere", m: "mere" }[ch] : ch; }
function chemin(k) { return { sujet: "", pere: "p", mere: "m" }[k] != null ? { sujet: "", pere: "p", mere: "m" }[k] : k; }
function estCase(k) { return k === "sujet" || k === "pere" || k === "mere" || /^[pm]{2,}$/.test(k); }
function repetes(donnees) {
  // pigeons (même bague) et couples (même père + même mère) présents plusieurs fois
  const marque = new Set(), vus = {}, couples = {};
  for (const [k, p] of Object.entries(donnees)) {
    if (!estCase(k) || k === "sujet" || !p) continue;
    const b = (p.bague || "").replace(/ /g, "").toUpperCase();
    if (b && !/^[.\-_]+$/.test(b)) (vus[b] = vus[b] || []).push(k);
  }
  for (const k of Object.keys(donnees).filter(estCase)) {
    const a = cle(chemin(k) + "p"), b = cle(chemin(k) + "m");
    const pa = donnees[a], pb = donnees[b];
    const c = [(pa && pa.bague || "").trim().toUpperCase(), (pb && pb.bague || "").trim().toUpperCase()];
    if (c[0] && c[1]) (couples[c.join("|")] = couples[c.join("|")] || []).push(a, b);
  }
  Object.values(vus).forEach((l) => { if (l.length > 1) l.forEach((k) => marque.add(k)); });
  Object.values(couples).forEach((l) => { if (l.length > 2) l.forEach((k) => marque.add(k)); });
  return marque;
}

// données au format du logiciel (arbre.construire) pour n générations
function donneesArbre(u, gens) {
  const d = {};
  const ids = { sujet: u };
  const chemins = [""];
  let niveau = [""];
  for (let g = 1; g < gens; g++) { niveau = niveau.flatMap((c) => [c + "p", c + "m"]); chemins.push(...niveau); }
  for (const c of chemins.slice(1)) {
    const parent = ids[cle(c.slice(0, -1))], f = parent && D.pigeons.get(parent);
    ids[cle(c)] = f ? (c.slice(-1) === "p" ? f.d.pere_id : f.d.mere_id) || null : null;
  }
  for (const [k, id] of Object.entries(ids)) {
    const f = id && D.pigeons.get(id);
    d[k] = f ? { bague: f.d.bague || "", nom: f.d.nom || "", sexe: f.d.sexe || null, texte: f.d.texte_pedigree || "",
      vedette: !!f.d.vedette, couleur: f.d.couleur_case || "" } : null;
  }
  return d;
}
function cinquiemeConnue(u) { return idsArbre(u, 5).slice(15).some(Boolean); }

// Modèle à utiliser : celui choisi dans le logiciel (envoyé avec le profil), sinon le classique
function modelePedigree(gens) {
  const p = profil() || {}, ms = p.modeles || {};
  const cles_ = Object.keys(ms);
  if (!cles_.length) return { id: "classique", generations: gens };
  if (ms[String(gens)] && (ms[String(gens)].id === "classique" || ms[String(gens)].id === "arbre")) return ms[String(gens)];
  return ms[cles_[0]];
}
function generationsModele(m) { return m && m.id !== "classique" && m.id !== "arbre" ? m.generations : null; }

async function dessinerPedigree(u, gensVoulues) {
  await chargerPolices();
  const prof = profil() || {};
  let m = modelePedigree(gensVoulues);
  let gens = generationsModele(m) || gensVoulues;
  if (!generationsModele(m)) {
    if (gens === 5 && !cinquiemeConnue(u)) gens = 4;  // 5e génération inconnue : 4 colonnes
    m = modelePedigree(gens);
  }
  const donnees = donneesArbre(u, gens);
  for (const k of repetes(donnees)) donnees[k] = Object.assign({}, donnees[k], { vedette: true });
  const coord = { titre: prof.titre || "", lignes: prof.lignes || [] };
  let pied = prof.pied || "";
  if (prof.etat !== "licence") pied = (pied ? pied + "   —   " : "") + t("version_essai");
  const imgFili = prof.filigrane === false ? null : await chargerImage(imageProfil("profilfili") || "filigrane.png");
  const imgLogo = await chargerImage(imageProfil("profillogo"));

  const c = document.createElement("canvas");
  c.width = PED_L; c.height = PED_H;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, PED_L, PED_H);
  x.setTransform(PT, 0, 0, PT, 0, 0);
  x.textBaseline = "alphabetic";
  const pg = new PagePed(x);
  if (!m || m.id === "classique") {
    const cinq = gens === 5;
    const cases = cinq ? PED_CASES5 : PED_CASES, decal = cinq ? PED_DECAL5 : PED_DECAL;
    for (const [k, [cx, cy, cw, ch]] of Object.entries(cases)) pg.caseClassique(cx, cy, cw, ch, donnees[k], ...decal[k]);
    pg.entete(donnees.sujet || {}, cinq ? 243 - 36 - 6 : null);
    pg.coordonnees(coord);
    pg.logo(imgLogo, coord, cases.mere[0]);
    pg.filigrane(imgFili);
    if (pied) pg.pied(pied);
  } else {
    const st = m.style || {};
    const cases = Object.fromEntries(Object.entries(m.cases || {}).filter(([, v]) => v));
    if (m.filigrane && imgFili) pg.image(imgFili, ...m.filigrane);
    if (st.liaisons) pg.liaisons(cases, st.bord);
    for (const [k, [cx, cy, cw, ch]] of Object.entries(cases)) pg.caseLibre(cx, cy, cw, ch, donnees[k], st, k);
    const sujet = donnees.sujet || {};
    if (m.entete) {
      const [ex, ey] = m.entete;
      const hautes = Object.values(cases).filter((v) => v[1] < ey + 30 && v[0] > ex);
      const lim = (hautes.length ? Math.min(...hautes.map((v) => v[0])) : 595.28 - 28) - ex - 6;
      pg.enteteLibre(ex, ey, sujet, Math.max(lim, 80));
    }
    if (m.logo && imgLogo) pg.image(imgLogo, ...m.logo);
    if (m.coord) {
      const [qx, qy] = m.coord;
      const haut = (coord.titre ? 15 : 0) + 13 * (coord.lignes || []).length;
      const voisins = Object.values(cases).filter(([cx, cy, , ch]) => cx > qx && cy < qy + haut && cy + ch > qy - 12).map((v) => v[0]);
      pg.coordLibre(qx, qy, coord, voisins.length ? Math.min(...voisins) - 6 - qx : null);
    }
    for (const tx of m.textes || []) pg.texteLibre(tx);
    if (m.pied && pied) { const [xr, py] = m.pied; pg.texte(xr - pg.largeur(pied, "Sans", 8), py, pied, "Sans", 8); }
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}
function imageProfil(u) { const f = D.profil && D.profil.get(u); return f && f.d && f.d.donnee ? f.d.donnee : ""; }

// PDF minimal : une page A4 portrait contenant l'image JPEG du pedigree
function pdfDepuisJpeg(octets, l, h) {
  const W = 595.28, H = 841.89;
  const enc = new TextEncoder();
  const morceaux = [], decalages = [];
  let taille = 0;
  const ajoute = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; morceaux.push(b); taille += b.length; };
  ajoute("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const objet = (n, corps) => { decalages[n] = taille; ajoute(`${n} 0 obj\n`); corps(); ajoute("\nendobj\n"); };
  const flux = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  objet(1, () => ajoute("<< /Type /Catalog /Pages 2 0 R >>"));
  objet(2, () => ajoute("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"));
  objet(3, () => ajoute(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  objet(4, () => {
    ajoute(`<< /Type /XObject /Subtype /Image /Width ${l} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${octets.length} >>\nstream\n`);
    ajoute(octets); ajoute("\nendstream");
  });
  objet(5, () => ajoute(`<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`));
  const xref = taille;
  let t = "xref\n0 6\n0000000000 65535 f \n";
  for (let n = 1; n <= 5; n++) t += String(decalages[n]).padStart(10, "0") + " 00000 n \n";
  ajoute(t + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(morceaux, { type: "application/pdf" });
}

function enBlob(canvas, type, q) { return new Promise((ok) => canvas.toBlob(ok, type, q)); }

async function fichierPedigree(u, gens, format) {
  const p = D.pigeons.get(u);
  const nom = `Pedigree_${(p.d.bague || "pigeon").replace(/[^A-Za-z0-9-]/g, "")}`;
  const c = await dessinerPedigree(u, gens);
  if (format === "image") {
    const b = await enBlob(c, "image/jpeg", 0.9);
    return new File([b], nom + ".jpg", { type: "image/jpeg" });
  }
  const b = await enBlob(c, "image/jpeg", 0.92);
  const pdf = pdfDepuisJpeg(new Uint8Array(await b.arrayBuffer()), c.width, c.height);
  return new File([pdf], nom + ".pdf", { type: "application/pdf" });
}

function ecranPartage(u) {
  const p = D.pigeons.get(u);
  if (!p) { location.hash = "#/pigeons"; return; }
  const g5 = cinquiemeConnue(u) && (profil() || {}).generations !== 4;
  const fixe = generationsModele(modelePedigree(5));
  vue().innerHTML = titre(`${t("partager")} · ${esc(p.d.bague)}`, true) + `
    <div class="carte"><canvas id="apercu" class="apercu"></canvas></div>
    <form id="f" class="form">
      <div ${fixe ? "hidden" : ""}>${champ(t("generations_n"), selection("gens", [["4", "4"], ["5", "5"]], g5 ? "5" : "4"))}</div>
      ${champ(t("format"), selection("format", [["pdf", "PDF"], ["image", t("image")]], "pdf"))}
      <div class="actions"><button class="bouton" type="submit">📤 ${t("partager")}</button>
      <button class="bouton second" type="button" id="dl">⬇️ ${t("telecharger")}</button></div>
      <p class="aide">${t("partage_aide")}</p></form>
    ${!profil() ? `<p class="aide">ℹ️ ${t("profil_absent")}</p>` : ""}`;
  const apercu = async () => {
    const c = await dessinerPedigree(u, parseInt(v("gens"), 10));
    const a = $("#apercu"); if (!a) return;
    a.width = 780; a.height = Math.round(780 * PED_H / PED_L);
    a.getContext("2d").drawImage(c, 0, 0, a.width, a.height);
  };
  apercu();
  $("#gens").onchange = apercu;
  const telecharger = (f) => {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a"); a.href = url; a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = await fichierPedigree(u, parseInt(v("gens"), 10), v("format"));
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: f.name, text: `Pedigree ${p.d.bague}${p.d.nom ? " " + p.d.nom : ""}` }); }
      catch (e) { if (e && e.name !== "AbortError") telecharger(f); }
    } else {
      telecharger(f);
      message(t("partage_non"));
    }
  };
  $("#dl").onclick = async () => telecharger(await fichierPedigree(u, parseInt(v("gens"), 10), v("format")));
}
