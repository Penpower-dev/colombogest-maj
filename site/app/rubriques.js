// StamDuif mobile : rubriques jeunes & bagues, concours, santé, mouvements (ventes…), carnet d'adresses.
"use strict";

const TYPES_SANTE = ["Vaccin", "Traitement", "Vermifuge", "Cure", "Visite vétérinaire", "Autre"];
const TYPES_MOUV = ["Vente", "Achat", "Don / prêt", "Perte", "Décès", "Retour"];
const MOUV_STATUT = { "Vente": "vendu", "Perte": "perdu", "Décès": "mort", "Don / prêt": "donne", "Achat": "actif", "Retour": "actif" };
const TYPES_CONTACT = ["Acheteur", "Vendeur", "Amateur", "Club", "Vétérinaire", "Autre"];
const tv = (prefixe, val) => { const k = prefixe + String(val || "").normalize("NFD").replace(/[^\w]/g, "").toLowerCase(); return TXT.fr[k] ? t(k) : val; };

function lectureSeuleBloque() {
  if (enLectureSeule()) { message(t("lecture_seule")); return true; }
  return false;
}
function boutonsForm(existe) {
  return `<div class="actions"><button class="bouton" type="submit">${t("enregistrer")}</button>
    ${existe ? `<button class="bouton danger" type="button" id="suppr">${t("supprimer")}</button>` : ""}</div>`;
}
function brancherSuppr(table, u, apres) {
  const b = $("#suppr");
  if (b) b.onclick = async () => {
    if (lectureSeuleBloque() || !confirm(t("confirmer_suppr"))) return;
    await effacer(table, u);
    apres ? apres() : history.back();
  };
}
function choixPigeon(id, uSel, sexe) {
  const p = uSel && D.pigeons.get(uSel);
  return entree(id, p ? p.d.bague : "", "text", `list="lp_${id}" autocapitalize="characters" autocomplete="off" placeholder="${esc(t("tapez_bague"))}"`)
    + `<datalist id="lp_${id}">${listeBagues(sexe)}</datalist>`;
}

// ------------------------------------------------------------------ menu « Plus »
function ecranMenu() {
  const n = (tab, f) => [...D[tab].values()].filter(f || (() => true)).length;
  const an = new Date().getFullYear();
  const entrees = [
    ["#/jeunes", "🐣", t("jeunes_bagues"), `${n("pigeons", (p) => Number(p.d.annee) === an)} ${t("jeunes").toLowerCase()} ${an}`],
    ["#/concours", "🏆", t("concours"), `${n("concours")}`],
    ["#/carte", "🗺", t("carte_lachers"), t("vt_arriere") + " / " + t("vt_face").toLowerCase()],
    ["#/chrono", "⏱", t("chrono"), "m/min"],
    ["#/sante", "💉", t("sante"), `${n("sante")}`],
    ["#/contacts", "📇", t("contacts"), `${n("contacts")}`],
    ["#/mouvements", "🤝", t("mouvements"), `${n("mouvements")}`],
    ["#/reglages", "⚙️", t("reglages"), ""],
  ];
  vue().innerHTML = titre(t("plus")) + `<div class="liste">${entrees.map(([h, ic, l, s]) =>
    `<a class="ligne" href="${h}"><span class="sx">${ic}</span><span class="txt"><b>${esc(l)}</b>${s ? `<small>${esc(s)}</small>` : ""}</span><span class="chev">›</span></a>`).join("")}</div>
    ${enLectureSeule() ? `<p class="aide">🔒 ${t("lecture_seule")}</p>` : ""}`;
}

// ------------------------------------------------------------------ jeunes & bagues
let anneeJeunes = new Date().getFullYear();
function ecranJeunes() {
  const jeunes = [...D.pigeons.values()].filter((p) => Number(p.d.annee) === anneeJeunes).sort(trierBagues);
  const bagues = [...D.bagues.values()].filter((b) => Number(b.d.annee) === anneeJeunes).sort(trierBagues);
  const libres = bagues.filter((b) => !b.d.pigeon_id && !pigeonParBague(b.d.bague));
  const annees = new Set([new Date().getFullYear(), ...[...D.pigeons.values()].map((p) => Number(p.d.annee)).filter(Boolean)]);
  vue().innerHTML = titre(t("jeunes_bagues"), true) + `
    <div class="carte">${selection("annee_j", [...annees].sort((a, b) => b - a).map((a) => [a, a]), anneeJeunes)}</div>
    <div class="actions"><a class="bouton" href="#/jeune-nouveau">+ ${t("nouveau_jeune")}</a><a class="bouton second" href="#/bagues-ajout">+ ${t("ajouter_bagues")}</a></div>
    <h2>${t("jeunes")} (${jeunes.length})</h2>
    <div class="liste">${jeunes.map((e) => `<a class="ligne" href="#/pigeon/${e.u}">${sexeIcone(e.d.sexe)}<span class="txt">${nomPigeon(e)}<small>${esc([e.d.couleur, e.d.date_eclosion].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <h2>${t("bagues_libres")} (${libres.length} / ${bagues.length})</h2>
    <div class="carte puces">${libres.slice(0, 300).map((b) => `<span class="puce">${esc(b.d.bague)}</span>`).join("") || `<span class="gris">${t("aucun")}</span>`}</div>`;
  $("#annee_j").onchange = () => { anneeJeunes = Number(v("annee_j")); ecranJeunes(); };
}

function formJeune() {
  const an = new Date().getFullYear();
  const couples = [...D.couples.values()].filter((c) => !c.d.saison || Number(c.d.saison) >= an - 1)
    .sort((a, b) => (b.d.saison || 0) - (a.d.saison || 0));
  const nomCouple = (c) => { const m = D.pigeons.get(c.d.male_id), f = D.pigeons.get(c.d.femelle_id); return `${c.d.case_nid ? c.d.case_nid + " · " : ""}${m ? m.d.bague : "?"} × ${f ? f.d.bague : "?"}`; };
  const libre = [...D.bagues.values()].filter((b) => Number(b.d.annee) === an && !b.d.pigeon_id && !pigeonParBague(b.d.bague)).sort(trierBagues)[0];
  const coupleParam = new URLSearchParams(location.hash.split("?")[1] || "").get("couple");
  vue().innerHTML = titre(t("nouveau_jeune"), true) + `<form id="f" class="form">
    ${champ(t("couples"), selection("couple", [["", t("choisir")], ...couples.map((c) => [c.u, nomCouple(c)])], coupleParam || ""))}
    ${champ(t("bague"), entree("bague", libre ? libre.d.bague : "", "text", 'autocapitalize="characters" autocomplete="off" required placeholder="FR26-123456"'))}
    ${champ(t("sexe"), selection("sexe", [["", t("inconnu")], ["M", t("male")], ["F", t("femelle")]], ""))}
    ${champ(t("couleur"), entree("couleur", ""))}
    ${champ(t("eclosion"), entree("date_eclosion", aujourdHui(), "date"))}
    ${boutonsForm(false)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const bague = normaliserBague(v("bague"));
    if (!bague) { message(t("bague_requise")); return; }
    if (pigeonParBague(bague)) { message(t("bague_existe")); return; }
    const c = D.couples.get(v("couple"));
    const nu = nouvelUid();
    await enregistrer("pigeons", nu, { bague, nom: "", sexe: v("sexe"), couleur: v("couleur"), date_eclosion: v("date_eclosion"),
      statut: "actif", annee: anneeDeBague(bague) || an, pere_id: c ? c.d.male_id : null, mere_id: c ? c.d.femelle_id : null,
      cree: horodatage(), modifie: horodatage() });
    const b = [...D.bagues.values()].find((x) => cleBague(x.d.bague) === cleBague(bague));
    if (b) await enregistrer("bagues", b.u, Object.assign({}, b.d, { pigeon_id: nu }));
    message("✓ " + bague);
    v("couple") ? history.back() : location.replace("#/pigeon/" + nu);
  };
}

function formBagues() {
  const an = new Date().getFullYear();
  vue().innerHTML = titre(t("ajouter_bagues"), true) + `<form id="f" class="form">
    ${champ(t("pays"), entree("pays", "FR", "text", 'autocapitalize="characters" maxlength="3"'))}
    ${champ(t("annee"), entree("annee", an, "number", 'inputmode="numeric"'))}
    ${champ(t("premier_numero"), entree("de", "", "number", 'inputmode="numeric" required'))}
    ${champ(t("dernier_numero"), entree("a", "", "number", 'inputmode="numeric"'))}
    <p class="aide">${t("serie_aide")}</p>${boutonsForm(false)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const de = parseInt(v("de"), 10), a = parseInt(v("a"), 10) || de, annee = parseInt(v("annee"), 10) || an;
    if (!de || a < de || a - de > 500) { message(t("serie_invalide")); return; }
    const pays = v("pays").toUpperCase() || "FR";
    let n = 0;
    for (let k = de; k <= a; k++) {
      const bague = normaliserBague(`${pays}${String(annee).slice(2)}-${k}`);
      if ([...D.bagues.values()].some((x) => cleBague(x.d.bague) === cleBague(bague))) continue;
      await enregistrer("bagues", nouvelUid(), { bague, annee, pigeon_id: null, notes: "" });
      n++;
    }
    message(`✓ ${n}`);
    history.back();
  };
}

// ------------------------------------------------------------------ concours
function ecranConcours() {
  const liste = [...D.concours.values()].sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  const nbRes = (u) => [...D.resultats.values()].filter((r) => r.d.concours_id === u).length;
  vue().innerHTML = titre(t("concours"), true) + `<div class="actions"><a class="bouton second" href="#/carte">🗺 ${t("carte_lachers")}</a><a class="bouton" href="#/chrono">⏱ ${t("chrono")}</a></div><div class="liste">${liste.map((c) => `<a class="ligne" href="#/concours-fiche/${c.u}"><span class="sx">🏁</span>
    <span class="txt"><b>${esc(c.d.lieu || "?")}</b><small>${esc([c.d.date, c.d.distance_km ? c.d.distance_km + " km" : "", c.d.categorie, `${nbRes(c.u)} ${t("resultats").toLowerCase()}`].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/concours-nouveau" aria-label="${esc(t("nouveau_concours"))}">+</a>`;
}

function ecranUnConcours(u) {
  const c = D.concours.get(u);
  if (!c) { location.hash = "#/concours"; return; }
  const res = [...D.resultats.values()].filter((r) => r.d.concours_id === u).sort((a, b) => (a.d.place || 1e9) - (b.d.place || 1e9));
  vue().innerHTML = titre(esc(c.d.lieu || t("concours")), true) + `
    <div class="carte">${[[t("date"), c.d.date], [t("distance"), c.d.distance_km ? c.d.distance_km + " km" : ""], [t("categorie"), c.d.categorie],
      [t("engages"), c.d.nb_engages], [t("lacher"), c.d.heure_lacher], [t("meteo"), [c.d.meteo, c.d.vent].filter(Boolean).join(" · ")]]
      .filter((x) => x[1]).map(([a, b]) => `<div class="kv"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join("")}</div>
    <div class="actions"><a class="bouton second" href="#/concours-modif/${u}">✏️ ${t("modifier")}</a><a class="bouton" href="#/resultat-nouveau/${u}">+ ${t("ajouter_resultat")}</a></div>
    <div class="actions"><a class="bouton" href="#/chrono/${u}">⏱ ${t("chrono")}</a></div>
    <h2>${t("resultats")} (${res.length})</h2>
    <div class="liste">${res.map((r) => { const p = D.pigeons.get(r.d.pigeon_id); return `<a class="ligne" href="#/resultat/${r.u}"><span class="sx">${esc(r.d.place ?? "–")}</span>
      <span class="txt">${p ? nomPigeon(p) : "?"}<small>${esc([r.d.heure_constat, r.d.vitesse ? Math.round(r.d.vitesse) + " m/min" : ""].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`; }).join("") || `<p class="vide">${t("aucun")}</p>`}</div>`;
}

function formConcours(u) {
  const c = u ? D.concours.get(u) : null;
  if (u && !c) { location.hash = "#/concours"; return; }
  const d = c ? c.d : { date: aujourdHui() };
  vue().innerHTML = titre(c ? t("modifier") : t("nouveau_concours"), true) + `<form id="f" class="form">
    ${champ(t("date"), entree("date", d.date, "date"))}
    ${champ(t("lieu"), entree("lieu", d.lieu, "text", "required"))}
    ${champ(t("distance") + " (km)", entree("distance_km", d.distance_km, "text", 'inputmode="decimal"'))}
    ${champ(t("categorie"), entree("categorie", d.categorie, "text", 'list="cats"'))}<datalist id="cats"><option>Vitesse</option><option>Petit demi-fond</option><option>Demi-fond</option><option>Fond</option><option>Grand fond</option></datalist>
    ${champ(t("engages"), entree("nb_engages", d.nb_engages, "number", 'inputmode="numeric"'))}
    ${champ(t("lacher"), entree("heure_lacher", d.heure_lacher, "time"))}
    ${champ(t("meteo"), entree("meteo", d.meteo))}
    ${champ(t("notes"), `<textarea id="notes" rows="3">${esc(d.notes || "")}</textarea>`)}
    ${boutonsForm(!!c)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const km = parseFloat(v("distance_km").replace(",", "."));
    const nu = u || nouvelUid();
    await enregistrer("concours", nu, Object.assign({}, d, { date: v("date"), lieu: v("lieu"), distance_km: Number.isFinite(km) ? km : null,
      categorie: v("categorie"), nb_engages: nombre("nb_engages"), heure_lacher: v("heure_lacher"), meteo: v("meteo"), notes: $("#notes").value }));
    location.replace("#/concours-fiche/" + nu);
  };
  brancherSuppr("concours", u, async () => {
    for (const r of [...D.resultats.values()].filter((x) => x.d.concours_id === u)) await effacer("resultats", r.u);
    location.replace("#/concours");
  });
}

function formResultat(u, concoursU) {
  const r = u ? D.resultats.get(u) : null;
  if (u && !r) { history.back(); return; }
  const d = r ? r.d : { concours_id: concoursU };
  const c = D.concours.get(d.concours_id);
  vue().innerHTML = titre(esc(c ? `${c.d.lieu} ${c.d.date || ""}` : t("resultats")), true) + `<form id="f" class="form">
    ${champ(t("bague"), choixPigeon("pigeon", d.pigeon_id))}
    ${champ(t("place"), entree("place", d.place, "number", 'inputmode="numeric"'))}
    ${champ(t("engages"), entree("nb_pigeons", d.nb_pigeons ?? (c && c.d.nb_engages), "number", 'inputmode="numeric"'))}
    ${champ(t("constat"), entree("heure_constat", d.heure_constat, "time", 'step="1"'))}
    ${champ(t("notes"), entree("notes", d.notes))}
    ${boutonsForm(!!r)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const p = pigeonParBague(v("pigeon"));
    if (!p) { message(t("pigeon_inconnu")); return; }
    await enregistrer("resultats", u || nouvelUid(), Object.assign({}, d, { pigeon_id: p.u, place: nombre("place"), nb_pigeons: nombre("nb_pigeons"),
      heure_constat: v("heure_constat"), notes: v("notes") }));
    history.back();
  };
  brancherSuppr("resultats", u);
}

// ------------------------------------------------------------------ santé
function ecranSante() {
  const liste = [...D.sante.values()].sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  const auj = aujourdHui();
  const rappels = liste.filter((s) => s.d.rappel && s.d.rappel >= auj).sort((a, b) => a.d.rappel.localeCompare(b.d.rappel));
  const ligne = (s) => { const p = D.pigeons.get(s.d.pigeon_id); return `<a class="ligne" href="#/soin/${s.u}"><span class="sx">💉</span>
    <span class="txt"><b>${esc(tv("ts_", s.d.type))}${s.d.produit ? " · " + esc(s.d.produit) : ""}</b><small>${esc([s.d.date, p ? p.d.bague : "", s.d.rappel ? `${t("rappel")} ${s.d.rappel}` : ""].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`; };
  vue().innerHTML = titre(t("sante"), true) + `
    ${rappels.length ? `<h2>${t("rappels")}</h2><div class="liste">${rappels.slice(0, 30).map(ligne).join("")}</div>` : ""}
    <h2>${t("historique")}</h2><div class="liste">${liste.slice(0, 400).map(ligne).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/soin-nouveau" aria-label="${esc(t("nouveau_soin"))}">+</a>`;
}

function formSoin(u) {
  const s = u ? D.sante.get(u) : null;
  if (u && !s) { history.back(); return; }
  const pDefaut = new URLSearchParams(location.hash.split("?")[1] || "").get("pigeon");
  const d = s ? s.d : { date: aujourdHui(), type: "Vaccin", pigeon_id: pDefaut };
  vue().innerHTML = titre(s ? t("sante") : t("nouveau_soin"), true) + `<form id="f" class="form">
    ${champ(t("pigeons_concernes"), choixPigeon("pigeon", d.pigeon_id))}
    ${!s ? `<label class="case"><input type="checkbox" id="tous"> ${t("tous_colombier")}</label>` : ""}
    ${champ(t("date"), entree("date", d.date, "date"))}
    ${champ(t("type"), selection("type", TYPES_SANTE.map((x) => [x, tv("ts_", x)]), d.type))}
    ${champ(t("produit"), entree("produit", d.produit))}
    ${champ(t("dose"), entree("dose", d.dose))}
    ${champ(t("rappel"), entree("rappel", d.rappel, "date"))}
    ${champ(t("notes"), entree("notes", d.notes))}
    ${boutonsForm(!!s)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const base = { date: v("date"), type: v("type"), produit: v("produit"), dose: v("dose"), rappel: v("rappel"), notes: v("notes") };
    const tous = $("#tous") && $("#tous").checked;
    const cibles = tous ? [...D.pigeons.values()].filter((p) => (p.d.statut || "actif") === "actif").map((p) => p.u) : [pigeonParBague(v("pigeon"))?.u];
    if (!cibles[0]) { message(t("pigeon_inconnu")); return; }
    if (s) await enregistrer("sante", u, Object.assign({}, d, base, { pigeon_id: cibles[0] }));
    else for (const pu of cibles) await enregistrer("sante", nouvelUid(), Object.assign({}, base, { pigeon_id: pu }));
    message(`✓ ${cibles.length}`);
    history.back();
  };
  brancherSuppr("sante", u);
}

// ------------------------------------------------------------------ mouvements (ventes, achats…)
function ecranMouvements() {
  const liste = [...D.mouvements.values()].sort((a, b) => (b.d.date || "").localeCompare(a.d.date || ""));
  vue().innerHTML = titre(t("mouvements"), true) + `<div class="liste">${liste.map((m) => { const p = D.pigeons.get(m.d.pigeon_id); return `<a class="ligne" href="#/mouvement/${m.u}"><span class="sx">🤝</span>
    <span class="txt"><b>${esc(tv("tm_", m.d.type))} · ${esc(p ? p.d.bague : "?")}</b><small>${esc([m.d.date, m.d.tiers, m.d.prix != null ? m.d.prix + " €" : ""].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`; }).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/mouvement-nouveau" aria-label="${esc(t("nouveau_mouvement"))}">+</a>`;
}

function formMouvement(u) {
  const m = u ? D.mouvements.get(u) : null;
  if (u && !m) { history.back(); return; }
  const pDefaut = new URLSearchParams(location.hash.split("?")[1] || "").get("pigeon");
  const d = m ? m.d : { date: aujourdHui(), type: "Vente", pigeon_id: pDefaut };
  const contacts = [...D.contacts.values()].map((c) => `<option value="${esc(c.d.nom)}"></option>`).join("");
  vue().innerHTML = titre(m ? t("mouvements") : t("nouveau_mouvement"), true) + `<form id="f" class="form">
    ${champ(t("bague"), choixPigeon("pigeon", d.pigeon_id))}
    ${champ(t("type"), selection("type", TYPES_MOUV.map((x) => [x, tv("tm_", x)]), d.type))}
    ${champ(t("date"), entree("date", d.date, "date"))}
    ${champ(t("tiers"), entree("tiers", d.tiers, "text", 'list="lc"'))}<datalist id="lc">${contacts}</datalist>
    ${champ(t("prix") + " (€)", entree("prix", d.prix, "text", 'inputmode="decimal"'))}
    ${champ(t("notes"), entree("notes", d.notes))}
    <p class="aide">${t("mouvement_aide")}</p>
    ${boutonsForm(!!m)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    const p = pigeonParBague(v("pigeon"));
    if (!p) { message(t("pigeon_inconnu")); return; }
    const prix = parseFloat(v("prix").replace(",", "."));
    await enregistrer("mouvements", u || nouvelUid(), Object.assign({}, d, { pigeon_id: p.u, type: v("type"), date: v("date"), tiers: v("tiers"),
      prix: Number.isFinite(prix) ? prix : null, notes: v("notes") }));
    const st = MOUV_STATUT[v("type")];
    if (st && (p.d.statut || "actif") !== st) await enregistrer("pigeons", p.u, Object.assign({}, p.d, { statut: st, modifie: horodatage() }));
    history.back();
  };
  brancherSuppr("mouvements", u);
}

// ------------------------------------------------------------------ carnet d'adresses
let rechercheContacts = "";
function ecranContacts() {
  const q = rechercheContacts.toLowerCase();
  const liste = [...D.contacts.values()].filter((c) => !q || [c.d.nom, c.d.type, c.d.adresse, c.d.telephone, c.d.email].some((x) => (x || "").toLowerCase().includes(q)))
    .sort((a, b) => (a.d.nom || "").localeCompare(b.d.nom || ""));
  vue().innerHTML = titre(t("contacts"), true) + `<div class="outils"><input id="qc" type="search" placeholder="${esc(t("chercher_contact"))}" value="${esc(rechercheContacts)}"></div>
    <div class="liste" style="margin-top:10px">${liste.map((c) => `<a class="ligne" href="#/contact/${c.u}"><span class="sx">${esc((c.d.nom || "?").slice(0, 1).toUpperCase())}</span>
    <span class="txt"><b>${esc(c.d.nom || "?")}</b><small>${esc([tv("tc_", c.d.type), c.d.telephone].filter(Boolean).join(" · "))}</small></span><span class="chev">›</span></a>`).join("") || `<p class="vide">${t("aucun")}</p>`}</div>
    <a class="fab" href="#/contact-nouveau" aria-label="${esc(t("nouveau_contact"))}">+</a>`;
  const qi = $("#qc");
  qi.oninput = () => { rechercheContacts = qi.value; const pos = qi.selectionStart; ecranContacts(); const n = $("#qc"); n.focus(); n.setSelectionRange(pos, pos); };
}

function formContact(u) {
  const c = u ? D.contacts.get(u) : null;
  if (u && !c) { history.back(); return; }
  const d = c ? c.d : { type: "Amateur" };
  const tel = (d.telephone || "").replace(/[^\d+]/g, "");
  vue().innerHTML = titre(c ? esc(d.nom) : t("nouveau_contact"), true) + `
    ${c && (tel || d.email) ? `<div class="actions">${tel ? `<a class="bouton second" href="tel:${esc(tel)}">📞 ${t("appeler")}</a><a class="bouton second" href="sms:${esc(tel)}">💬 SMS</a>` : ""}${d.email ? `<a class="bouton second" href="mailto:${esc(d.email)}">✉️ E-mail</a>` : ""}</div>` : ""}
    <form id="f" class="form">
    ${champ(t("nom"), entree("nom", d.nom, "text", "required"))}
    ${champ(t("type"), selection("type", TYPES_CONTACT.map((x) => [x, tv("tc_", x)]), d.type))}
    ${champ(t("telephone"), entree("telephone", d.telephone, "tel"))}
    ${champ("E-mail", entree("email", d.email, "email"))}
    ${champ(t("adresse"), `<textarea id="adresse" rows="2">${esc(d.adresse || "")}</textarea>`)}
    ${champ(t("notes"), `<textarea id="notes" rows="2">${esc(d.notes || "")}</textarea>`)}
    ${boutonsForm(!!c)}</form>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    if (lectureSeuleBloque()) return;
    await enregistrer("contacts", u || nouvelUid(), Object.assign({}, d, { nom: v("nom"), type: v("type"), telephone: v("telephone"),
      email: v("email"), adresse: $("#adresse").value, notes: $("#notes").value }));
    history.back();
  };
  brancherSuppr("contacts", u);
}
