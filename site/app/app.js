// StamDuif mobile : application web hors ligne, synchronisée avec le logiciel via StamDuif Cloud.
"use strict";

const API = (localStorage.getItem("sd_api") || (location.origin + "/api")).replace(/\/$/, "");
const TABLES = ["pigeons", "couples", "nichees", "bagues", "concours", "lieux", "resultats", "sante",
  "mouvements", "codes", "journal", "contacts", "profil", "photo"];
const STATUTS = ["actif", "externe", "vendu", "perdu", "mort", "donne"];
const CATEGORIES = [["Entraînement", "c_entrainement"], ["Vaccination", "c_vaccination"], ["Cure", "c_cure"],
  ["Soins", "c_soins"], ["Alimentation", "c_alimentation"], ["Accouplement", "c_accouplement"],
  ["Concours", "c_concours"], ["Achat / vente", "c_achat"], ["Autre", "c_autre"]];

// ------------------------------------------------------------------ langue
let LANGUE = localStorage.getItem("sd_langue") || "";
if (!TXT[LANGUE]) {
  const n = (navigator.language || "fr").slice(0, 2).toLowerCase();
  LANGUE = TXT[n] ? n : "en";
}
function t(k) { return (TXT[LANGUE] && TXT[LANGUE][k]) || TXT.fr[k] || k; }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ------------------------------------------------------------------ stockage local (IndexedDB)
let idb = null;
function ouvrirBase() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open("stamduif", 1);
    r.onupgradeneeded = () => {
      const b = r.result;
      b.createObjectStore("fiches");   // clé "table:uid" -> {t,u,d,m,s}
      b.createObjectStore("attente");  // idem : modifications à envoyer
      b.createObjectStore("meta");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
function tx(stores, mode, f) {
  return new Promise((ok, ko) => {
    const x = idb.transaction(stores, mode);
    let res;
    x.oncomplete = () => ok(res);
    x.onerror = () => ko(x.error);
    x.onabort = () => ko(x.error);
    res = f(x);
  });
}
function tout(store) {
  return new Promise((ok, ko) => {
    const x = idb.transaction(store, "readonly");
    const r = x.objectStore(store).getAll();
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
function lireMeta(k) {
  return new Promise((ok) => {
    const r = idb.transaction("meta", "readonly").objectStore("meta").get(k);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ok(undefined);
  });
}
function ecrireMeta(k, v) { return tx(["meta"], "readwrite", (x) => x.objectStore("meta").put(v, k)); }

// mémoire : table -> Map(uid -> fiche) (fiches supprimées exclues)
const D = {};
const versions = new Map();  // "t:u" -> m (y compris supprimées)
TABLES.forEach((x) => { D[x] = new Map(); });
let nbAttente = 0;

async function chargerTout() {
  const fiches = await tout("fiches");
  TABLES.forEach((x) => D[x].clear());
  versions.clear();
  for (const f of fiches) {
    versions.set(f.t + ":" + f.u, f.m);
    if (!f.s && D[f.t]) D[f.t].set(f.u, f);
  }
  nbAttente = (await tout("attente")).length;
}

function nouvelUid() {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function aujourdHui() { return new Date().toISOString().slice(0, 10); }
function horodatage() { return new Date().toISOString().slice(0, 19).replace("T", " "); }

async function enregistrer(table, u, d) {
  const cle = table + ":" + u;
  const m = Math.max(Date.now(), (versions.get(cle) || 0) + 1);
  const f = { t: table, u, d, m, s: 0 };
  await tx(["fiches", "attente"], "readwrite", (x) => {
    x.objectStore("fiches").put(f, cle);
    x.objectStore("attente").put(f, cle);
  });
  versions.set(cle, m);
  D[table].set(u, f);
  nbAttente = (await tout("attente")).length;
  bientotSynchro();
  return f;
}
async function effacer(table, u) {
  const cle = table + ":" + u;
  const m = Math.max(Date.now(), (versions.get(cle) || 0) + 1);
  const f = { t: table, u, d: null, m, s: 1 };
  await tx(["fiches", "attente"], "readwrite", (x) => {
    x.objectStore("fiches").put(f, cle);
    x.objectStore("attente").put(f, cle);
  });
  versions.set(cle, m);
  D[table].delete(u);
  nbAttente = (await tout("attente")).length;
  bientotSynchro();
}

// ------------------------------------------------------------------ clé et synchronisation
function cleSync() { return localStorage.getItem("sd_cle") || ""; }

async function lireCleDansLien(texte) {
  const m = /cle=([A-Za-z0-9_-]{8,40}\.[A-Za-z0-9_-]{20,100})/.exec(texte || "");
  if (!m) return false;
  const nouvelle = m[1], ancienne = cleSync();
  if (ancienne === nouvelle) return true;
  if (ancienne && ancienne.split(".")[0] !== nouvelle.split(".")[0]) {
    // Lien vers un AUTRE colombier (peut venir d'un inconnu) : jamais sans accord.
    // On envoie d'abord ce qui est en attente, pour ne rien perdre.
    try { await synchroniser(); } catch (e) {}
    const reste = (await tout("attente")).length;
    if (!confirm(t("changer_colombier") + (reste ? "\n\n" + t("changer_perte").replace("{n}", reste) : ""))) return false;
    await toutEffacer();
  }
  localStorage.setItem("sd_cle", nouvelle);
  return true;
}

async function toutEffacer() {
  await tx(["fiches", "attente", "meta"], "readwrite", (x) => {
    x.objectStore("fiches").clear(); x.objectStore("attente").clear(); x.objectStore("meta").clear();
  });
  localStorage.removeItem("sd_cle");
  await chargerTout();
}

let etatSync = "";  // "", "encours", "ok", "reseau", "cle"
let synchroEnCours = null;
let minuterie = null;
function bientotSynchro(delai = 1500) {
  clearTimeout(minuterie);
  minuterie = setTimeout(() => synchroniser(), delai);
}

async function synchroniser() {
  if (!cleSync()) return;
  if (synchroEnCours) return synchroEnCours;
  synchroEnCours = (async () => {
    etatSync = "encours"; majBandeau();
    let recu = 0;
    try {
      let curseur = (await lireMeta("curseur")) || 0;
      for (let tour = 0; tour < 200; tour++) {
        const attente = (await tout("attente")).slice(0, 500);
        const rep = await fetch(API + "/sync", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + cleSync() },
          body: JSON.stringify({ curseur, changements: attente }),
        });
        if (rep.status === 401) { etatSync = "cle"; return; }
        if (!rep.ok) throw new Error("http " + rep.status);
        const r = await rep.json();
        const changes = r.changements || [];
        await tx(["fiches", "attente", "meta"], "readwrite", (x) => {
          const fs = x.objectStore("fiches"), at = x.objectStore("attente");
          for (const c of changes) {
            if (!D[c.t]) continue;
            const cle = c.t + ":" + c.u;
            if ((versions.get(cle) || 0) >= c.m) continue;  // la version d'ici est plus récente (ou identique)
            const f = { t: c.t, u: c.u, d: c.d, m: c.m, s: c.s ? 1 : 0 };
            fs.put(f, cle);
            at.delete(cle);
            versions.set(cle, c.m);
            if (f.s) D[c.t].delete(c.u); else D[c.t].set(c.u, f);
            recu++;
          }
          // envoyés avec succès : retirés de l'attente s'ils n'ont pas été modifiés entre-temps
          for (const e of attente) {
            const cle = e.t + ":" + e.u;
            if (versions.get(cle) === e.m) at.delete(cle);
          }
          curseur = r.curseur ?? curseur;
          x.objectStore("meta").put(curseur, "curseur");
          x.objectStore("meta").put(Date.now(), "derniere");
        });
        nbAttente = (await tout("attente")).length;
        if (r.fini !== false && nbAttente === 0) break;
        if (r.fini !== false && attente.length === 0) break;
      }
      etatSync = "ok";
    } catch (e) {
      etatSync = "reseau";
      bientotSynchro(30000);
    } finally {
      synchroEnCours = null;
      majBandeau();
      if (recu) rafraichir();
    }
  })();
  return synchroEnCours;
}

// ------------------------------------------------------------------ bagues
// Même règle que le logiciel pour les pays à format « année + numéro » ; sinon gardée telle quelle.
const PAYS_AN = new Set(["FR", "BE", "NL", "DE", "PL", "PT", "ES", "IT", "CZ", "SK", "HU", "RO", "AT", "CH",
  "LU", "DK", "SE", "NO", "FI", "SI", "HR", "BG", "LT", "LV", "EE", "UA", "RU", "BY", "IE", "US", "CN", "TW", "ZA",
  "GR", "TR", "RS", "BA", "MK", "AL", "ME", "MT", "CY", "IL", "AU", "NZ", "CA", "BR", "AR", "MX", "JP", "KR", "TH",
  "PH", "VN", "IN", "PK", "MA", "DZ", "TN", "EG", "IR", "IQ", "SA", "AE", "KW", "QA",
  "LY", "BH", "OM", "YE", "JO", "LB", "SY", "MD", "CL", "CO", "CU", "AUS", "SN", "CI", "NG", "HK", "MO", "MY", "SG", "ID", "KH", "MM", "BD", "LK", "NP", "AF", "KZ", "UZ", "KG", "TJ", "TM", "AZ", "GE", "AM", "MN"]);
function normaliserBague(s) {
  let x = String(s || "").trim().toUpperCase();
  const m = /^([A-Z]{1,3})[\s.\-/]*(\d{2}|\d{4})[\s.\-/]+0*(\d+)$/.exec(x)
    || /^([A-Z]{2})[\s.\-/]*(\d{2})(\d{5,8})$/.exec(x);
  if (m && PAYS_AN.has(m[1])) {
    const an = m[2].length === 4 ? m[2].slice(2) : m[2];
    return `${m[1]}${an}-${m[3].replace(/^0+(?=\d)/, "")}`;
  }
  return x.replace(/\s+/g, " ");
}
function cleBague(s) { return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function pigeonParBague(b) {
  const k = cleBague(normaliserBague(b));
  if (!k) return null;
  for (const p of D.pigeons.values()) if (cleBague(p.d.bague) === k) return p;
  return null;
}
function anneeDeBague(b) {
  const m = /^[A-Z]{1,3}(\d{2})-/.exec(b || "");
  return m ? 2000 + parseInt(m[1], 10) : null;
}

// ------------------------------------------------------------------ outils d'affichage
const $ = (sel) => document.querySelector(sel);
const vue = () => $("#vue");
function nomPigeon(p) {
  if (!p) return "";
  return esc(p.d.bague || "?") + (p.d.nom ? ` <span class="nom">${esc(p.d.nom)}</span>` : "");
}
function sexeIcone(s) { return s === "M" ? '<span class="sx m">♂</span>' : s === "F" ? '<span class="sx f">♀</span>' : '<span class="sx">·</span>'; }
function lienPigeon(u) {
  const p = D.pigeons.get(u);
  return p ? `<a href="#/pigeon/${p.u}">${nomPigeon(p)}</a>` : `<span class="gris">${t("vide")}</span>`;
}
function champ(lbl, html) { return `<label class="champ"><span>${esc(lbl)}</span>${html}</label>`; }
function entree(id, val, type = "text", extra = "") {
  return `<input id="${id}" type="${type}" value="${esc(val ?? "")}" ${extra}>`;
}
function selection(id, options, val) {
  return `<select id="${id}">${options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(val ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
}
function v(id) { const e = document.getElementById(id); return e ? e.value.trim() : ""; }
function nombre(id) { const x = parseInt(v(id), 10); return Number.isFinite(x) ? x : null; }
function titre(txt, retour) {
  return `<header class="haut">${retour ? `<button class="retour" type="button" aria-label="${t("retour")}">‹</button>` : ""}<h1>${txt}</h1></header>`;
}
function message(txt) {
  const m = $("#toast"); m.textContent = txt; m.classList.add("vu");
  clearTimeout(message.h); message.h = setTimeout(() => m.classList.remove("vu"), 2600);
}
function trierBagues(a, b) { return (a.d.bague || "").localeCompare(b.d.bague || "", undefined, { numeric: true }); }
function listeBagues(sexe) {
  return [...D.pigeons.values()].filter((p) => !sexe || p.d.sexe === sexe || !p.d.sexe).sort(trierBagues)
    .map((p) => `<option value="${esc(p.d.bague)}">${esc(p.d.nom || "")}</option>`).join("");
}

// ------------------------------------------------------------------ écrans
let filtreTous = sessionStorage.getItem("sd_tous") === "1";
let recherche = sessionStorage.getItem("sd_recherche") || "";

function ecranPigeons() {
  const q = recherche.toLowerCase();
  let liste = [...D.pigeons.values()];
  if (!filtreTous) liste = liste.filter((p) => (p.d.statut || "actif") === "actif");
  if (q) {
    const qb = cleBague(q);
    liste = liste.filter((p) => [p.d.nom, p.d.couleur, p.d.souche, p.d.eleveur].some((x) => (x || "").toLowerCase().includes(q))
      || (qb && cleBague(p.d.bague).includes(qb)));
  }
  liste.sort(trierBagues);
  const lignes = liste.slice(0, 400).map((p) => `<a class="ligne" href="#/pigeon/${p.u}">${sexeIcone(p.d.sexe)}
    <span class="txt"><b>${esc(p.d.bague || "?")}</b>${p.d.nom ? ` · ${esc(p.d.nom)}` : ""}<small>${esc([p.d.couleur, p.d.statut && p.d.statut !== "actif" ? t("st_" + p.d.statut) : ""].filter(Boolean).join(" · "))}</small></span>
    <span class="chev">›</span></a>`).join("");
  vue().innerHTML = titre(t("pigeons")) + `
    <div class="outils"><input id="q" type="search" placeholder="${esc(t("chercher"))}" value="${esc(recherche)}">
    <div class="bascule"><button id="fa" class="${filtreTous ? "" : "on"}">${t("au_colombier")}</button><button id="ft" class="${filtreTous ? "on" : ""}">${t("tous")}</button></div></div>
    <div class="compte">${liste.length}</div>
    <div class="liste">${lignes || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/pigeon-nouveau" aria-label="${esc(t("nouveau_pigeon"))}">+</a>`;
  const qi = $("#q");
  qi.oninput = () => { recherche = qi.value; sessionStorage.setItem("sd_recherche", recherche); const pos = qi.selectionStart; ecranPigeons(); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos); };
  $("#fa").onclick = () => { filtreTous = false; sessionStorage.setItem("sd_tous", "0"); ecranPigeons(); };
  $("#ft").onclick = () => { filtreTous = true; sessionStorage.setItem("sd_tous", "1"); ecranPigeons(); };
}

function ligneConsang(m, f, cle = "consang") {
  if (!m || !f || typeof CONSANG === "undefined") return "";
  const c = CONSANG.calcul(D.pigeons), taux = c.couple(m, f), niv = CONSANG.niveau(taux);
  const anc = c.ancetresCommuns(m, f).slice(0, 6);
  const det = anc.length ? `<small class="cs-det">${t("cs_communs")} ${anc.map(([a, v]) => `<bdi dir="ltr" style="white-space:nowrap">${esc(D.pigeons.get(a)?.d.bague || "?")} (${CONSANG.texte(v, LANGUE)})</bdi>`).join(", ")}</small>` : "";
  return `<div class="kv"><span>${t(cle)}</span><b style="color:${CONSANG.COULEURS[niv]}">${CONSANG.texte(taux, LANGUE)} · ${t("cs_" + niv)}</b></div>${det}`;
}

// ------------------------------------------------------------------ photo du pigeon
// Fiche « photo » (uid = celui du pigeon) : {donnee: "data:image/jpeg;base64,…"} ; donnee vide = pas de photo.
function photoDe(u) {
  const f = D.photo.get(u);
  const x = f && f.d && f.d.donnee;
  return typeof x === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(x) ? x : "";
}
function blocPhoto(u) {
  const ph = photoDe(u);
  return `${ph ? `<div class="carte photo-p"><img src="${ph}" alt="${esc(t("photo"))}"></div>` : ""}
    <div class="actions"><label class="bouton second">📷 ${t(ph ? "photo_changer" : "photo_ajouter")}<input id="photo-choix" type="file" accept="image/*" hidden></label>${ph ? `<button class="bouton second" id="photo-retirer" type="button">🗑️ ${t("photo_retirer")}</button>` : ""}</div>`;
}
// réduit la photo (côté le plus long 1000 px, JPEG) pour rester sous la taille maximale d'une fiche du cloud
async function photoReduite(fichier) {
  const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(fichier); });
  let cote = 1000, q = 0.82, sortie = "";
  for (let essai = 0; essai < 12; essai++) {
    const k = Math.min(1, cote / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    sortie = c.toDataURL("image/jpeg", q);
    if (sortie.length <= 90000) break;
    if (q > 0.55) q -= 0.1; else cote = Math.round(cote * 0.8);
  }
  URL.revokeObjectURL(img.src);
  return sortie.length <= 90000 ? sortie : "";
}
function brancherPhoto(u) {
  const ch = $("#photo-choix");
  if (ch) ch.onchange = async () => {
    const f = ch.files && ch.files[0];
    if (!f) return;
    if (lectureSeuleBloque()) return;
    let d = "";
    try { d = await photoReduite(f); } catch (e) { d = ""; }
    if (!d) { message(t("photo_erreur")); return; }
    await enregistrer("photo", u, { donnee: d });
    ecranPigeon(u);
  };
  const r = $("#photo-retirer");
  if (r) r.onclick = async () => {
    if (lectureSeuleBloque()) return;
    if (!confirm(t("photo_confirmer"))) return;
    await enregistrer("photo", u, { donnee: "" });
    ecranPigeon(u);
  };
}

function ecranPigeon(u) {
  const p = D.pigeons.get(u);
  if (!p) { location.hash = "#/pigeons"; return; }
  const d = p.d;
  const enfants = [...D.pigeons.values()].filter((x) => x.d.pere_id === u || x.d.mere_id === u).sort(trierBagues);
  const concours = D.concours;
  const res = [...D.resultats.values()].filter((r) => r.d.pigeon_id === u)
    .map((r) => ({ r, c: concours.get(r.d.concours_id) })).sort((a, b) => ((b.c?.d.date) || "").localeCompare((a.c?.d.date) || ""));
  const sante = [...D.sante.values()].filter((s) => s.d.pigeon_id === u).sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  const mouv = [...D.mouvements.values()].filter((m) => m.d.pigeon_id === u).sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  const info = [[t("sexe"), d.sexe === "M" ? t("male") : d.sexe === "F" ? t("femelle") : t("inconnu")],
    [t("couleur"), d.couleur], [t("annee"), d.annee], [t("eclosion"), d.date_eclosion], [t("souche"), d.souche],
    [t("eleveur"), d.eleveur], [t("statut"), t("st_" + (d.statut || "actif"))]].filter((x) => x[1]);
  vue().innerHTML = titre(nomPigeon(p), true) + `
    <div class="carte">${info.map(([a, b]) => `<div class="kv"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join("")}
      <div class="kv"><span>${t("pere")}</span><b>${lienPigeon(d.pere_id)}</b></div>
      <div class="kv"><span>${t("mere")}</span><b>${lienPigeon(d.mere_id)}</b></div>${ligneConsang(d.pere_id, d.mere_id)}</div>
    ${blocPhoto(u)}
    <div class="actions"><a class="bouton" href="#/pedigree/${u}">🌳 ${t("pedigree")}</a><a class="bouton" href="#/partage/${u}">📤 ${t("partager")}</a></div>
    <div class="actions trois"><a class="bouton second" href="#/pigeon-modif/${u}">✏️ ${t("modifier")}</a><a class="bouton second" href="#/soin-nouveau?pigeon=${u}">💉 ${t("sante")}</a><a class="bouton second" href="#/mouvement-nouveau?pigeon=${u}">🤝 ${t("vente")}</a></div>
    ${d.texte_pedigree ? `<h2>${t("texte_pedigree")}</h2><div class="carte pre">${esc(d.texte_pedigree)}</div>` : ""}
    ${d.notes ? `<h2>${t("notes")}</h2><div class="carte pre">${esc(d.notes)}</div>` : ""}
    ${enfants.length ? `<h2>${t("enfants")} (${enfants.length})</h2><div class="liste">${enfants.map((e) => `<a class="ligne" href="#/pigeon/${e.u}">${sexeIcone(e.d.sexe)}<span class="txt">${nomPigeon(e)}</span><span class="chev">›</span></a>`).join("")}</div>` : ""}
    ${res.length ? `<h2>${t("resultats")} (${res.length})</h2>${(() => { const g = typeof regularite === "function" ? regularite(u) : null; return g && g.constates ? `<p class="aide">${esc(t("regularite"))} : ${esc(t("fois_premier").replace("{p}", g.premiers).replace("{n}", g.constates))} · ${esc(t("vitesse_moy"))} ${Math.round(g.moy)} m/min</p>` : ""; })()}<div class="liste">${res.map(({ r, c }) => `<a class="ligne" href="#/resultat/${r.u}"><span class="txt"><b>${esc(c ? c.d.lieu || "" : "")}</b><small>${esc(c ? c.d.date || "" : "")}</small></span><b>${r.d.place ? `${esc(r.d.place)}${r.d.nb_pigeons ? ` ${t("sur")} ${esc(r.d.nb_pigeons)}` : ""}` : ""}</b></a>`).join("")}</div>` : ""}
    ${sante.length ? `<h2>${t("sante")}</h2><div class="liste">${sante.map((s) => `<a class="ligne" href="#/soin/${s.u}"><span class="txt"><b>${esc(tv("ts_", s.d.type))}${s.d.produit ? " · " + esc(s.d.produit) : ""}</b><small>${esc(s.d.date)}${s.d.rappel ? ` · ${t("rappel")} ${esc(s.d.rappel)}` : ""}</small></span><span class="chev">›</span></a>`).join("")}</div>` : ""}
    ${mouv.length ? `<h2>${t("mouvements")}</h2><div class="liste">${mouv.map((m) => `<a class="ligne" href="#/mouvement/${m.u}"><span class="txt"><b>${esc(tv("tm_", m.d.type))}</b><small>${esc([m.d.date, m.d.tiers, m.d.prix != null ? m.d.prix + " €" : ""].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`).join("")}</div>` : ""}`;
  brancherPhoto(u);
}

function formPigeon(u) {
  const p = u ? D.pigeons.get(u) : null;
  if (u && !p) { location.hash = "#/pigeons"; return; }
  const d = p ? p.d : { statut: "actif" };
  const bp = d.pere_id && D.pigeons.get(d.pere_id), bm = d.mere_id && D.pigeons.get(d.mere_id);
  vue().innerHTML = titre(p ? esc(d.bague) : t("nouveau_pigeon"), true) + `<form id="f" class="form">
    ${champ(t("bague"), entree("bague", d.bague, "text", 'autocapitalize="characters" autocomplete="off" required placeholder="FR26-123456"'))}
    ${champ(t("nom"), entree("nom", d.nom))}
    ${champ(t("sexe"), selection("sexe", [["", t("inconnu")], ["M", t("male")], ["F", t("femelle")]], d.sexe))}
    ${champ(t("couleur"), entree("couleur", d.couleur))}
    ${champ(t("eclosion"), entree("date_eclosion", d.date_eclosion, "date"))}
    ${champ(t("statut"), selection("statut", STATUTS.map((s) => [s, t("st_" + s)]), d.statut || "actif"))}
    ${champ(t("pere"), entree("pere", bp ? bp.d.bague : "", "text", `list="lm" autocapitalize="characters" autocomplete="off" placeholder="${esc(t("tapez_bague"))}"`))}
    ${champ(t("mere"), entree("mere", bm ? bm.d.bague : "", "text", `list="lf" autocapitalize="characters" autocomplete="off" placeholder="${esc(t("tapez_bague"))}"`))}
    <datalist id="lm">${listeBagues("M")}</datalist><datalist id="lf">${listeBagues("F")}</datalist>
    ${champ(t("souche"), entree("souche", d.souche))}
    ${champ(t("eleveur"), entree("eleveur", d.eleveur))}
    ${champ(t("texte_pedigree"), `<textarea id="texte_pedigree" rows="4">${esc(d.texte_pedigree || "")}</textarea>`)}
    ${champ(t("notes"), `<textarea id="notes" rows="3">${esc(d.notes || "")}</textarea>`)}
    <div class="actions"><button class="bouton" type="submit">${t("enregistrer")}</button>
    ${p ? `<button class="bouton danger" type="button" id="suppr">${t("supprimer")}</button>` : ""}</div></form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const bague = normaliserBague(v("bague"));
    if (!bague) { message(t("bague_requise")); return; }
    const autre = pigeonParBague(bague);
    if (autre && autre.u !== u) { message(t("bague_existe")); return; }
    const parent = async (txt, sexe) => {
      if (!txt) return null;
      const x = pigeonParBague(txt);
      if (x) return x.u;
      const nu = nouvelUid();
      const b = normaliserBague(txt);
      await enregistrer("pigeons", nu, { bague: b, nom: "", sexe, couleur: "", statut: "externe", annee: anneeDeBague(b), cree: horodatage(), modifie: horodatage() });
      return nu;
    };
    const nd = Object.assign({}, d, {
      bague, nom: v("nom"), sexe: v("sexe"), couleur: v("couleur"), date_eclosion: v("date_eclosion"),
      statut: v("statut") || "actif", souche: v("souche"), eleveur: v("eleveur"),
      texte_pedigree: $("#texte_pedigree").value, notes: $("#notes").value, modifie: horodatage(),
    });
    nd.annee = anneeDeBague(bague) || d.annee || null;
    nd.pere_id = await parent(v("pere"), "M");
    nd.mere_id = await parent(v("mere"), "F");
    if (!p) nd.cree = horodatage();
    const nu = u || nouvelUid();
    await enregistrer("pigeons", nu, nd);
    location.replace("#/pigeon/" + nu);
  };
  if (p) $("#suppr").onclick = async () => {
    if (!confirm(t("confirmer_suppr"))) return;
    await effacer("pigeons", u);
    history.go(-2);
  };
}

function ecranPedigree(u) {
  const p = D.pigeons.get(u);
  if (!p) { location.hash = "#/pigeons"; return; }
  // 4 générations : sujet, parents, grands-parents, arrière-grands-parents
  const gens = [[u]];
  for (let g = 1; g < 4; g++) {
    const prec = gens[g - 1], cur = [];
    for (const x of prec) {
      const f = x && D.pigeons.get(x);
      cur.push(f ? f.d.pere_id || null : null, f ? f.d.mere_id || null : null);
    }
    gens.push(cur);
  }
  const boite = (x, g) => {
    const f = x && D.pigeons.get(x);
    if (!f) return `<div class="boite vide g${g}"></div>`;
    const texte = (f.d.texte_pedigree || "").split("\n").slice(0, g >= 2 ? 2 : 4).join("\n");
    return `<a class="boite g${g} ${f.d.sexe === "F" ? "f" : "m"}" href="#/pedigree/${f.u}"><b>${esc(f.d.bague || "?")}</b>${f.d.nom ? `<i>${esc(f.d.nom)}</i>` : ""}${f.d.couleur ? `<small>${esc(f.d.couleur)}</small>` : ""}${texte ? `<span>${esc(texte)}</span>` : ""}</a>`;
  };
  vue().innerHTML = titre(`${t("pedigree")} · ${esc(p.d.bague)}`, true) + `
    <div class="actions"><a class="bouton" href="#/partage/${u}">📤 ${t("partager")}</a></div>
    <p class="aide">${t("generations")} <a href="#/pigeon/${u}">${t("retour")} : ${esc(p.d.bague)}</a></p>
    <div class="arbre">${gens.map((col, g) => `<div class="col">${col.map((x) => boite(x, g)).join("")}</div>`).join("")}</div>`;
}

function ecranCouples() {
  const liste = [...D.couples.values()].sort((a, b) => (b.d.saison || 0) - (a.d.saison || 0) || (a.d.case_nid || "").localeCompare(b.d.case_nid || "", undefined, { numeric: true }));
  let saison = null, html = "";
  for (const c of liste) {
    if (c.d.saison !== saison) { saison = c.d.saison; html += `<h2>${esc(saison || "")}</h2>`; }
    const m = D.pigeons.get(c.d.male_id), f = D.pigeons.get(c.d.femelle_id);
    const n = [...D.nichees.values()].filter((x) => x.d.couple_id === c.u).length;
    html += `<a class="ligne" href="#/couple/${c.u}"><span class="sx">${esc(c.d.case_nid || "")}</span><span class="txt"><b>${esc(m ? m.d.bague : "?")}</b> × <b>${esc(f ? f.d.bague : "?")}</b><small>${esc([m?.d.nom, f?.d.nom].filter(Boolean).join(" × "))}${n ? ` · ${n} ${t("nichees").toLowerCase()}` : ""}</small></span><span class="chev">›</span></a>`;
  }
  vue().innerHTML = titre(t("couples")) + `<div class="liste">${html || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/couple-nouveau" aria-label="${esc(t("nouveau_couple"))}">+</a>`;
}

function ecranCouple(u) {
  const c = D.couples.get(u);
  if (!c) { location.hash = "#/couples"; return; }
  const n = [...D.nichees.values()].filter((x) => x.d.couple_id === u).sort((a, b) => (b.d.date_ponte || "").localeCompare(a.d.date_ponte || ""));
  const jeunes = [...D.pigeons.values()].filter((p) => p.d.pere_id === c.d.male_id && p.d.mere_id === c.d.femelle_id && c.d.male_id).sort(trierBagues);
  vue().innerHTML = titre(`${t("couples")} ${esc(c.d.saison || "")}`, true) + `
    <div class="carte"><div class="kv"><span>${t("male")}</span><b>${lienPigeon(c.d.male_id)}</b></div>
      <div class="kv"><span>${t("femelle")}</span><b>${lienPigeon(c.d.femelle_id)}</b></div>
      ${ligneConsang(c.d.male_id, c.d.femelle_id, "consang_j")}
      ${[[t("case_nid"), c.d.case_nid], [t("debut"), c.d.date_debut], [t("fin"), c.d.date_fin]].filter((x) => x[1]).map(([a, b]) => `<div class="kv"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join("")}
      ${c.d.notes ? `<div class="pre">${esc(c.d.notes)}</div>` : ""}</div>
    <div class="actions"><a class="bouton second" href="#/couple-modif/${u}">✏️ ${t("modifier")}</a><a class="bouton" href="#/nichee-nouvelle/${u}">+ ${t("nouvelle_nichee")}</a></div>
    <div class="actions"><a class="bouton second" href="#/jeune-nouveau?couple=${u}">🐣 ${t("nouveau_jeune")}</a></div>
    <h2>${t("nichees")}</h2><div class="liste">${n.map((x) => `<a class="ligne" href="#/nichee/${x.u}"><span class="sx">🥚</span><span class="txt"><b>${esc(x.d.date_ponte || "?")}</b><small>${t("oeufs")} ${esc(x.d.nb_oeufs ?? "–")} · ${t("eclos")} ${esc(x.d.nb_eclos ?? "–")}${x.d.date_eclosion ? ` (${esc(x.d.date_eclosion)})` : ""}</small></span><span class="chev">›</span></a>`).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    ${jeunes.length ? `<h2>${t("enfants")} (${jeunes.length})</h2><div class="liste">${jeunes.map((e) => `<a class="ligne" href="#/pigeon/${e.u}">${sexeIcone(e.d.sexe)}<span class="txt">${nomPigeon(e)}</span><span class="chev">›</span></a>`).join("")}</div>` : ""}`;
}

function formCouple(u) {
  const c = u ? D.couples.get(u) : null;
  if (u && !c) { location.hash = "#/couples"; return; }
  const d = c ? c.d : { saison: new Date().getFullYear(), date_debut: aujourdHui() };
  const m = D.pigeons.get(d.male_id), f = D.pigeons.get(d.femelle_id);
  vue().innerHTML = titre(c ? t("modifier") : t("nouveau_couple"), true) + `<form id="f" class="form">
    ${champ(t("male"), entree("male", m ? m.d.bague : "", "text", 'list="lm" autocapitalize="characters" autocomplete="off" required'))}
    ${champ(t("femelle"), entree("femelle", f ? f.d.bague : "", "text", 'list="lf" autocapitalize="characters" autocomplete="off" required'))}
    <datalist id="lm">${listeBagues("M")}</datalist><datalist id="lf">${listeBagues("F")}</datalist>
    ${champ(t("saison"), entree("saison", d.saison, "number", 'inputmode="numeric"'))}
    ${champ(t("case_nid"), entree("case_nid", d.case_nid))}
    ${champ(t("debut"), entree("date_debut", d.date_debut, "date"))}
    ${champ(t("fin"), entree("date_fin", d.date_fin, "date"))}
    ${champ(t("notes"), `<textarea id="notes" rows="3">${esc(d.notes || "")}</textarea>`)}
    <div class="actions"><button class="bouton" type="submit">${t("enregistrer")}</button>
    ${c ? `<button class="bouton danger" type="button" id="suppr">${t("supprimer")}</button>` : ""}</div></form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const pm = pigeonParBague(v("male")), pf = pigeonParBague(v("femelle"));
    if (!pm || !pf) { message(t("couple_incomplet")); return; }
    const nd = Object.assign({}, d, { male_id: pm.u, femelle_id: pf.u, saison: nombre("saison"), case_nid: v("case_nid"),
      date_debut: v("date_debut"), date_fin: v("date_fin"), notes: $("#notes").value });
    const nu = u || nouvelUid();
    await enregistrer("couples", nu, nd);
    location.replace("#/couple/" + nu);
  };
  if (c) $("#suppr").onclick = async () => {
    if (!confirm(t("confirmer_suppr"))) return;
    for (const n of [...D.nichees.values()].filter((x) => x.d.couple_id === u)) await effacer("nichees", n.u);
    await effacer("couples", u);
    history.go(-2);
  };
}

function formNichee(u, coupleUid) {
  const n = u ? D.nichees.get(u) : null;
  if (u && !n) { location.hash = "#/couples"; return; }
  const d = n ? n.d : { couple_id: coupleUid, date_ponte: aujourdHui() };
  vue().innerHTML = titre(n ? t("nichees") : t("nouvelle_nichee"), true) + `<form id="f" class="form">
    ${champ(t("ponte"), entree("date_ponte", d.date_ponte, "date"))}
    ${champ(t("oeufs"), entree("nb_oeufs", d.nb_oeufs, "number", 'inputmode="numeric" min="0" max="3"'))}
    ${champ(t("eclosion"), entree("date_eclosion", d.date_eclosion, "date"))}
    ${champ(t("eclos"), entree("nb_eclos", d.nb_eclos, "number", 'inputmode="numeric" min="0" max="3"'))}
    ${champ(t("notes"), `<textarea id="notes" rows="3">${esc(d.notes || "")}</textarea>`)}
    <div class="actions"><button class="bouton" type="submit">${t("enregistrer")}</button>
    ${n ? `<button class="bouton danger" type="button" id="suppr">${t("supprimer")}</button>` : ""}</div></form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const nd = Object.assign({}, d, { date_ponte: v("date_ponte"), nb_oeufs: nombre("nb_oeufs"), date_eclosion: v("date_eclosion"),
      nb_eclos: nombre("nb_eclos"), notes: $("#notes").value });
    await enregistrer("nichees", u || nouvelUid(), nd);
    history.back();
  };
  if (n) $("#suppr").onclick = async () => {
    if (!confirm(t("confirmer_suppr"))) return;
    await effacer("nichees", u);
    history.back();
  };
}

function libelleCategorie(c) { const x = CATEGORIES.find(([v]) => v === c); return x ? t(x[1]) : c; }

function ecranCarnet() {
  const liste = [...D.journal.values()].sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  vue().innerHTML = titre(t("carnet")) + `<div class="liste">${liste.slice(0, 500).map((j) => `<div class="ligne note ${j.d.fait ? "faite" : ""}">
      <button class="coche" data-u="${j.u}" aria-label="${esc(j.d.fait ? t("fait") : t("a_faire"))}">${j.d.fait ? "✓" : ""}</button>
      <a class="txt" href="#/note/${j.u}"><b>${esc(j.d.titre || libelleCategorie(j.d.categorie))}</b><small>${esc([j.d.date, libelleCategorie(j.d.categorie), j.d.pigeons].filter(Boolean).join(" · "))}</small></a></div>`).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/note-nouvelle" aria-label="${esc(t("nouvelle_note"))}">+</a>`;
  document.querySelectorAll(".coche").forEach((b) => {
    b.onclick = async () => {
      if (lectureSeuleBloque()) return;
      const j = D.journal.get(b.dataset.u);
      await enregistrer("journal", j.u, Object.assign({}, j.d, { fait: j.d.fait ? 0 : 1 }));
      ecranCarnet();
    };
  });
}

function formNote(u) {
  const j = u ? D.journal.get(u) : null;
  if (u && !j) { location.hash = "#/carnet"; return; }
  const d = j ? j.d : { date: aujourdHui(), categorie: "Entraînement", fait: 0 };
  const cats = CATEGORIES.map(([v, k]) => [v, t(k)]);
  if (d.categorie && !CATEGORIES.some(([v]) => v === d.categorie)) cats.push([d.categorie, d.categorie]);
  vue().innerHTML = titre(j ? esc(d.titre || t("carnet")) : t("nouvelle_note"), true) + `<form id="f" class="form">
    ${champ(t("date"), entree("date", d.date, "date"))}
    ${champ(t("categorie"), selection("categorie", cats, d.categorie))}
    ${champ(t("titre"), entree("titre", d.titre))}
    ${champ(t("pigeons_concernes"), entree("pigeons", d.pigeons))}
    ${champ(t("details"), `<textarea id="details" rows="4">${esc(d.details || "")}</textarea>`)}
    <label class="case"><input type="checkbox" id="fait" ${d.fait ? "checked" : ""}> ${t("fait")}</label>
    <div class="actions"><button class="bouton" type="submit">${t("enregistrer")}</button>
    ${j ? `<button class="bouton danger" type="button" id="suppr">${t("supprimer")}</button>` : ""}</div></form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const nd = Object.assign({}, d, { date: v("date"), categorie: v("categorie"), titre: v("titre"), pigeons: v("pigeons"),
      details: $("#details").value, fait: $("#fait").checked ? 1 : 0 });
    await enregistrer("journal", u || nouvelUid(), nd);
    history.back();
  };
  if (j) $("#suppr").onclick = async () => {
    if (!confirm(t("confirmer_suppr"))) return;
    await effacer("journal", u);
    history.back();
  };
}

async function ecranPlus() {
  const derniere = await lireMeta("derniere");
  const nb = TABLES.reduce((s, x) => s + D[x].size, 0);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  vue().innerHTML = titre(t("reglages"), true) + `
    <h2>${t("synchro")}</h2><div class="carte">
      <div class="kv"><span>${t("derniere")}</span><b>${derniere ? new Date(derniere).toLocaleString(LANGUE) : t("jamais")}</b></div>
      <div class="kv"><span>${t("en_attente")}</span><b>${nbAttente}</b></div>
      <div class="kv"><span>${t("fiches")}</span><b>${nb}</b></div>
      <p class="aide">${t("lie_ordi")}</p>
      <button class="bouton" id="sync">🔄 ${t("synchroniser")}</button></div>
    <h2>${t("langue")}</h2><div class="carte">${selection("langue", Object.entries(LANGUES), LANGUE)}</div>
    <h2>${t("installer")}</h2><div class="carte"><p class="aide">${ios ? t("installer_ios") : t("installer_android")}</p>
      ${installation ? `<button class="bouton second" id="inst">📲 ${t("installer")}</button>` : ""}</div>
    <div class="actions"><button class="bouton danger" id="deco">${t("deconnecter")}</button></div>
    <p class="pied">StamDuif · <a href="https://stamduif.com" target="_blank" rel="noopener">stamduif.com</a></p>`;
  $("#sync").onclick = async () => { await synchroniser(); ecranPlus(); };
  $("#langue").onchange = () => { LANGUE = $("#langue").value; localStorage.setItem("sd_langue", LANGUE); document.documentElement.lang = LANGUE; document.documentElement.dir = LANGUE === "ar" ? "rtl" : "ltr"; dessinerOnglets(); ecranPlus(); majBandeau(); };
  if (installation) $("#inst").onclick = () => { installation.prompt(); installation = null; };
  $("#deco").onclick = async () => {
    if (!confirm(t("confirmer_deco"))) return;
    await toutEffacer();
    location.hash = "#/";
    rafraichir();
  };
}

function ecranAccueil() {
  vue().innerHTML = `<div class="accueil"><img src="icone-192.png" alt="" width="96" height="96">
    <h1>${t("bienvenue")}</h1><p>${t("code_aide")}</p>
    <form id="fc" class="form"><label class="champ"><span>${t("code_titre")}</span>
      <input id="code" class="code" type="text" inputmode="text" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" maxlength="12" placeholder="ABCD-EFGH"></label>
      <button class="bouton" type="submit">${t("valider")}</button></form>
    <p class="aide">${t("relier")}</p>
    <details class="carte"><summary>${t("coller")}</summary>
      <form id="f" class="form"><input id="lien" type="url" autocomplete="off" placeholder="https://stamduif.com/app/#cle=…">
      <button class="bouton second" type="submit">${t("valider")}</button></form></details>
    <div class="carte" style="margin-top:12px">${selection("langue", Object.entries(LANGUES), LANGUE)}</div></div>`;
  const relie = () => { location.hash = "#/pigeons"; rafraichir(); demarrerSync(); };
  $("#code").oninput = (e) => {
    let x = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    e.target.value = x.length > 4 ? x.slice(0, 4) + "-" + x.slice(4) : x;
  };
  $("#fc").onsubmit = async (ev) => {
    ev.preventDefault();
    const code = v("code");
    if (code.replace(/[^A-Z0-9]/gi, "").length !== 8) { message(t("code_invalide")); return; }
    const b = ev.target.querySelector("button"); b.disabled = true;
    try {
      const rep = await fetch(API + "/code/utiliser", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const r = await rep.json().catch(() => ({}));
      if (r.ok && r.cle && await lireCleDansLien("cle=" + r.cle)) relie();
      else message(t("code_invalide"));
    } catch (e) { message(t("erreur_reseau")); }
    b.disabled = false;
  };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (await lireCleDansLien(v("lien"))) relie();
    else message(t("lien_invalide"));
  };
  $("#langue").onchange = () => { LANGUE = $("#langue").value; localStorage.setItem("sd_langue", LANGUE); document.documentElement.dir = LANGUE === "ar" ? "rtl" : "ltr"; ecranAccueil(); };
}

// ------------------------------------------------------------------ navigation
const ONGLETS = [["pigeons", "🕊️"], ["couples", "💞"], ["scanner", "📷"], ["carnet", "📒"], ["plus", "☰"]];
function dessinerOnglets() {
  const actif = (location.hash.split("?")[0].split("/")[1] || "pigeons").replace(/-.*/, "");
  const groupe = { pigeon: "pigeons", pedigree: "pigeons", partage: "pigeons", couple: "couples", nichee: "couples", note: "carnet",
    jeunes: "plus", jeune: "plus", bagues: "plus", concours: "plus", resultat: "plus", sante: "plus", soin: "plus",
    contacts: "plus", contact: "plus", mouvements: "plus", mouvement: "plus", reglages: "plus" }[actif] || actif;
  $("#onglets").innerHTML = ONGLETS.map(([k, ic]) => `<a href="#/${k}" class="${groupe === k ? "on" : ""}"><span>${ic}</span>${t(k)}</a>`).join("");
  $("#onglets").hidden = !cleSync();
}

function majBandeau() {
  const b = $("#bandeau");
  const txt = etatSync === "cle" ? t("cle_invalide") : etatSync === "reseau" ? (navigator.onLine ? t("erreur_reseau") : t("hors_ligne")) : "";
  b.textContent = txt;
  b.hidden = !txt;
  const p = $("#pastille");
  p.className = etatSync === "encours" ? "tourne" : etatSync === "ok" ? "ok" : etatSync ? "ko" : "";
  p.title = etatSync === "encours" ? t("synchro_encours") : etatSync === "ok" ? t("synchro_ok") : txt;
}

function rafraichir() {
  document.documentElement.lang = LANGUE;
  document.documentElement.dir = LANGUE === "ar" ? "rtl" : "ltr";
  dessinerOnglets();
  if (!cleSync()) { ecranAccueil(); return; }
  const [, ecran, arg] = location.hash.split("?")[0].split("/");
  window.scrollTo(0, 0);
  switch (ecran) {
    case "pigeon": return ecranPigeon(arg);
    case "pigeon-nouveau": return formPigeon(null);
    case "pigeon-modif": return formPigeon(arg);
    case "pedigree": return ecranPedigree(arg);
    case "couples": return ecranCouples();
    case "couple": return ecranCouple(arg);
    case "couple-nouveau": return formCouple(null);
    case "couple-modif": return formCouple(arg);
    case "nichee": return formNichee(arg, null);
    case "nichee-nouvelle": return formNichee(null, arg);
    case "carnet": return ecranCarnet();
    case "note": return formNote(arg);
    case "note-nouvelle": return formNote(null);
    case "plus": return ecranMenu();
    case "reglages": return ecranPlus();
    case "partage": return ecranPartage(arg);
    case "scanner": return ecranScanner();
    case "jeunes": return ecranJeunes();
    case "jeune-nouveau": return formJeune();
    case "bagues-ajout": return formBagues();
    case "concours": return ecranConcours();
    case "carte": return ecranCarte();
    case "chrono": return ecranChrono(arg);
    case "concours-fiche": return ecranUnConcours(arg);
    case "concours-nouveau": return formConcours(null);
    case "concours-modif": return formConcours(arg);
    case "resultat": return formResultat(arg, null);
    case "resultat-nouveau": return formResultat(null, arg);
    case "sante": return ecranSante();
    case "soin": return formSoin(arg);
    case "soin-nouveau": return formSoin(null);
    case "mouvements": return ecranMouvements();
    case "mouvement": return formMouvement(arg);
    case "mouvement-nouveau": return formMouvement(null);
    case "contacts": return ecranContacts();
    case "contact": return formContact(arg);
    case "contact-nouveau": return formContact(null);
    default: return ecranPigeons();
  }
}

let installation = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installation = e; });

let intervalle = null;
function demarrerSync() {
  synchroniser();
  clearInterval(intervalle);
  intervalle = setInterval(() => { if (document.visibilityState === "visible") synchroniser(); }, 60000);
}

async function demarrer() {
  idb = await ouvrirBase();
  await chargerTout();
  if (location.hash.includes("cle=")) {
    const lien = location.hash;
    history.replaceState(null, "", location.pathname + "#/pigeons");  // la clé ne reste pas dans l'adresse
    await lireCleDansLien(lien);
  }
  window.addEventListener("hashchange", rafraichir);
  window.addEventListener("online", () => synchroniser());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") synchroniser(); });
  rafraichir();
  majBandeau();
  if (cleSync()) demarrerSync();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
// bouton « retour » des en-têtes (sans code dans le HTML : compatible avec la protection CSP)
document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("button.retour")) history.back(); });
window.addEventListener("load", demarrer);
