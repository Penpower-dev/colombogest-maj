// StamDuif mobile : dessin du pedigree (A4 paysage) et partage en PDF ou en image.
"use strict";

const PED_L = 2339, PED_H = 1654;  // A4 paysage à 200 points par pouce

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

function couleurSombre(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return false;
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

function coupeLignes(ctx, texte, largeur) {
  const res = [];
  for (const brut of String(texte || "").split("\n")) {
    let ligne = "";
    for (const mot of brut.split(/\s+/)) {
      if (!mot) continue;
      const essai = ligne ? ligne + " " + mot : mot;
      if (ctx.measureText(essai).width <= largeur || !ligne) ligne = essai;
      else { res.push(ligne); ligne = mot; }
    }
    res.push(ligne);
  }
  return res;
}

let IMG_FILIGRANE = null;
function chargerFiligrane() {
  if (IMG_FILIGRANE) return Promise.resolve(IMG_FILIGRANE);
  return new Promise((ok) => {
    const i = new Image();
    i.onload = () => { IMG_FILIGRANE = i; ok(i); };
    i.onerror = () => ok(null);
    i.src = "filigrane.png";
  });
}

async function dessinerPedigree(u, gens) {
  const c = document.createElement("canvas");
  c.width = PED_L; c.height = PED_H;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, PED_L, PED_H);
  const prof = profil() || {};
  if (prof.filigrane !== false) {
    const f = await chargerFiligrane();
    if (f) {
      x.globalAlpha = 0.1;
      const h = PED_H * 0.62, l = f.width * h / f.height;
      x.drawImage(f, (PED_L - l) / 2 + PED_L * 0.08, (PED_H - h) / 2, l, h);
      x.globalAlpha = 1;
    }
  }
  const ids = idsArbre(u, gens);
  const marques = marquesRepetees(ids);
  const M = 60, haut = 70, bas = 70;
  const largeurs = gens === 5 ? [0.2, 0.2, 0.2, 0.2, 0.2] : [0.25, 0.25, 0.25, 0.25];
  const zoneL = PED_L - 2 * M, gap = 26;
  const colX = []; let cx = M;
  largeurs.forEach((w) => { colX.push(cx); cx += w * zoneL; });
  const colW = largeurs.map((w) => w * zoneL - gap);
  const zoneH = PED_H - haut - bas;
  const police = (taille, gras) => `${gras ? "700" : "400"} ${taille}px Helvetica, Arial, sans-serif`;
  const boites = [];
  for (let g = 0; g < gens; g++) {
    const n = Math.pow(2, g), debut = n - 1;
    const pas = zoneH / n;
    for (let k = 0; k < n; k++) {
      const i = debut + k;
      let hBoite = pas - (g >= 3 ? 10 : 18), y = haut + k * pas + (pas - hBoite) / 2;
      if (g === 0) { hBoite = zoneH * 0.42; y = haut + zoneH * 0.12; }
      boites[i] = { x: colX[g], y, l: colW[g], h: hBoite, g };
    }
  }
  // traits entre les générations
  x.strokeStyle = "#555"; x.lineWidth = 2;
  for (let i = 0; 2 * i + 2 < boites.length; i++) {
    const a = boites[i], p = boites[2 * i + 1], m = boites[2 * i + 2];
    const xa = a.x + a.l, xm = p.x - gap / 2, ya = a.y + a.h / 2;
    x.beginPath(); x.moveTo(xa, ya); x.lineTo(xm, ya);
    x.moveTo(xm, p.y + p.h / 2); x.lineTo(xm, m.y + m.h / 2);
    x.moveTo(xm, p.y + p.h / 2); x.lineTo(p.x, p.y + p.h / 2);
    x.moveTo(xm, m.y + m.h / 2); x.lineTo(m.x, m.y + m.h / 2);
    x.stroke();
  }
  boites.forEach((b, i) => {
    const f = ids[i] && D.pigeons.get(ids[i]);
    const vedette = !!(f && (f.d.vedette || marques.has(i)));
    const fond = (f && /^#[0-9a-f]{6}$/i.test(f.d.couleur_case || "")) ? f.d.couleur_case : vedette ? "#e6e6e6" : "#ffffff";
    const sombre = couleurSombre(fond);
    x.fillStyle = fond; x.fillRect(b.x, b.y, b.l, b.h);
    x.strokeStyle = vedette ? "#000" : "#9a9a9a"; x.lineWidth = vedette ? 6 : 2;
    x.strokeRect(b.x, b.y, b.l, b.h);
    if (!f) return;
    const encre = sombre ? "#fff" : "#111";
    const t1 = b.g === 0 ? 40 : b.g === 1 ? 32 : b.g === 2 ? 27 : b.g === 3 ? 22 : 17;
    const pad = b.g >= 4 ? 6 : 12;
    x.save(); x.beginPath(); x.rect(b.x + 2, b.y + 2, b.l - 4, b.h - 4); x.clip();
    let y = b.y + pad + t1;
    x.fillStyle = encre; x.font = police(t1, true);
    const sexe = f.d.sexe === "M" ? " ♂" : f.d.sexe === "F" ? " ♀" : "";
    x.fillText((f.d.bague || "?") + sexe, b.x + pad, y);
    const t2 = Math.round(t1 * 0.82);
    if (f.d.nom) { y += t2 * 1.25; x.font = police(t2, true); x.fillStyle = sombre ? "#fff" : "#16294a"; x.fillText(f.d.nom, b.x + pad, y); }
    x.font = police(t2, false); x.fillStyle = sombre ? "#eee" : "#444";
    if (f.d.couleur && b.g < 4) { y += t2 * 1.25; x.fillText(f.d.couleur, b.x + pad, y); }
    const t3 = Math.max(14, Math.round(t1 * 0.7));
    x.font = police(t3, false); x.fillStyle = encre;
    const lignes = coupeLignes(x, f.d.texte_pedigree || "", b.l - 2 * pad);
    for (const l of lignes) {
      y += t3 * 1.22;
      if (y > b.y + b.h - 4) break;
      x.fillText(l, b.x + pad, y);
    }
    x.restore();
  });
  // en-tête
  x.fillStyle = "#0b1830"; x.font = police(40, true);
  x.fillText("PEDIGREE", M, 52);
  // coordonnées de l'éleveur sous le sujet
  const s = boites[0];
  let y = s.y + s.h + 70;
  if (prof.titre) { x.font = police(34, true); x.fillStyle = "#111"; x.fillText(prof.titre, s.x, y); y += 44; }
  x.font = police(26, false); x.fillStyle = "#333";
  for (const l of prof.lignes || []) { x.fillText(l, s.x, y); y += 34; if (y > PED_H - bas - 10) break; }
  // pied de page
  let pied = prof.pied || "";
  if (prof.etat !== "licence") pied = (pied ? pied + "   —   " : "") + t("version_essai");
  x.font = police(20, false); x.fillStyle = "#666";
  x.fillText(pied, M, PED_H - 28);
  x.textAlign = "right"; x.fillText("StamDuif", PED_L - M, PED_H - 28); x.textAlign = "left";
  return c;
}

// PDF minimal : une page A4 paysage contenant l'image JPEG du pedigree
function pdfDepuisJpeg(octets, l, h) {
  const W = 841.89, H = 595.28;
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
  const g5 = idsArbre(u, 5).slice(15).some(Boolean);
  vue().innerHTML = titre(`${t("partager")} · ${esc(p.d.bague)}`, true) + `
    <div class="carte"><canvas id="apercu" class="apercu"></canvas></div>
    <form id="f" class="form">
      ${champ(t("generations_n"), selection("gens", [["4", "4"], ["5", "5"]], g5 ? "5" : "4"))}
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
