// StamDuif mobile : carte des lâchers à venir (OpenStreetMap), météo et vent du jour du lâcher (Open-Meteo),
// chrono du jour du lâcher (vitesse en m/min qui baisse), arrivées et régularité des pigeons.
"use strict";

// ------------------------------------------------------------------ calculs (comme colombo/vol.py et meteo.py)
function lireCoord(texte, estLon) {
  if (texte === null || texte === undefined) return null;
  const t = String(texte).trim().toUpperCase().replace(/,/g, ".");
  if (!t) return null;
  const neg = t.startsWith("-") || /\b[SOW]\b|[SOW]$|^[SOW]/.test(t.replace(/°/g, " "));
  const n = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!n.length || n.length > 3) return null;
  let d = n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
  if (neg) d = -d;
  const lim = estLon ? 180 : 90;
  return d >= -lim && d <= lim ? d : null;
}
// distance géodésique WGS84 (Vincenty), en mètres
function distanceM(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((x) => x === null || x === undefined)) return null;
  const a = 6378137, f = 1 / 298.257223563, b = (1 - f) * a, rad = Math.PI / 180;
  const L = (lon2 - lon1) * rad;
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * rad)), U2 = Math.atan((1 - f) * Math.tan(lat2 * rad));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L, sinS, cosS, s, cos2a, cos2sm;
  for (let i = 0; i < 200; i++) {
    const sl = Math.sin(lam), cl = Math.cos(lam);
    sinS = Math.hypot(cU2 * sl, cU1 * sU2 - sU1 * cU2 * cl);
    if (sinS === 0) return 0;
    cosS = sU1 * sU2 + cU1 * cU2 * cl;
    s = Math.atan2(sinS, cosS);
    const sinA = cU1 * cU2 * sl / sinS;
    cos2a = 1 - sinA * sinA;
    cos2sm = cos2a ? cosS - 2 * sU1 * sU2 / cos2a : 0;
    const C = f / 16 * cos2a * (4 + f * (4 - 3 * cos2a));
    const prec = lam;
    lam = L + (1 - C) * f * sinA * (s + C * sinS * (cos2sm + C * cosS * (-1 + 2 * cos2sm * cos2sm)));
    if (Math.abs(lam - prec) < 1e-12) break;
  }
  const u2 = cos2a * (a * a - b * b) / (b * b);
  const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const ds = B * sinS * (cos2sm + B / 4 * (cosS * (-1 + 2 * cos2sm * cos2sm) - B / 6 * cos2sm * (-3 + 4 * sinS * sinS) * (-3 + 4 * cos2sm * cos2sm)));
  return b * A * (s - ds);
}
function capDeg(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, p1 = lat1 * r, p2 = lat2 * r, dl = (lon2 - lon1) * r;
  const x = Math.sin(dl) * Math.cos(p2), y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(x, y) / r + 360) % 360;
}
const POINTS_C = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const pointCardinal = (d) => POINTS_C[Math.floor((d % 360) / 45 + 0.5) % 8];
function beaufort(kmh) { const l = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]; for (let b = 0; b < l.length; b++) if (kmh < l[b]) return b; return 12; }
function effetVent(cap, de, kmh) {
  if (kmh == null || de == null || cap == null) return [null, ""];
  const vers = (de + 180) % 360, r = Math.PI / 180;
  const comp = kmh * Math.cos((vers - cap) * r), trav = Math.abs(kmh * Math.sin((vers - cap) * r));
  let lib;
  if (kmh < 6) lib = "vt_faible";
  else if (Math.abs(comp) >= trav * 0.8) lib = comp > 0 ? "vt_arriere" : "vt_face";
  else if (Math.abs(comp) < trav * 0.35) lib = "vt_cote";
  else lib = comp > 0 ? "vt_arriere_cote" : "vt_face_cote";
  return [Math.round(comp), lib];
}
const couleurEffet = (c) => c == null ? "#7d7068" : c > 5 ? "#2f7d5b" : c < -5 ? "#b3412f" : "#7d7068";
function lireHeure(t) {
  if (!t) return null;
  let s = String(t).trim().toLowerCase().replace(/h/g, ":").replace(/\./g, ":").replace(/\s/g, "");
  if (/^\d{4}$|^\d{6}$/.test(s)) s = s.match(/../g).join(":");
  const m = s.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return null;
  const h = +m[1], mn = +m[2], sec = +(m[3] || 0);
  return h > 23 || mn > 59 || sec > 59 ? null : h * 3600 + mn * 60 + sec;
}
const deuxC = (n) => String(n).padStart(2, "0");
function ecrireHeure(sec) { sec = Math.round(sec) % 86400; return `${deuxC(Math.floor(sec / 3600))}:${deuxC(Math.floor(sec % 3600 / 60))}:${deuxC(sec % 60)}`; }
function duree(sec) { const n = sec < 0 ? "-" : ""; sec = Math.floor(Math.abs(sec)); return `${n}${deuxC(Math.floor(sec / 3600))}:${deuxC(Math.floor(sec % 3600 / 60))}:${deuxC(sec % 60)}`; }
function nb(x, dec = 0) { return Number(x).toLocaleString(LANGUE === "ar" ? "fr" : LANGUE, { minimumFractionDigits: dec, maximumFractionDigits: dec }); }
function dateCourte(iso) { if (!iso) return ""; const [a, m, j] = iso.slice(0, 10).split("-"); return `${j}/${m}/${a}`; }
function dateLocale(d) { return `${d.getFullYear()}-${deuxC(d.getMonth() + 1)}-${deuxC(d.getDate())}`; }

function colombierCoord() { const p = profil(); return p && p.colombier ? [p.colombier.lat, p.colombier.lon] : [null, null]; }
function lieuCoord(nom) {
  if (!nom) return [null, null];
  const k = nom.trim().toLowerCase();
  const l = [...D.lieux.values()].find((x) => (x.d.nom || "").trim().toLowerCase() === k);
  return l ? [lireCoord(l.d.latitude), lireCoord(l.d.longitude, true)] : [null, null];
}
function infosConcours(c) {
  const [clat, clon] = colombierCoord();
  const [lat, lon] = lieuCoord(c.d.lieu);
  let d = clat != null && lat != null ? distanceM(clat, clon, lat, lon) : null;
  if (d == null && c.d.distance_km) d = c.d.distance_km * 1000;
  if (c.d.distance_km && d && Math.abs(c.d.distance_km * 1000 - d) > 1) d = c.d.distance_km * 1000;  // distance saisie : prioritaire
  return { u: c.u, c, lat, lon, dist: d, cap: lat != null && clat != null ? capDeg(lat, lon, clat, clon) : null };
}

// ------------------------------------------------------------------ météo (Open-Meteo, gratuit, sans clé)
const CODES_METEO = { 0: ["m_soleil", "☀️"], 1: ["m_peu_nuageux", "🌤"], 2: ["m_nuageux", "⛅"], 3: ["m_couvert", "☁️"], 45: ["m_brouillard", "🌫"], 48: ["m_brouillard", "🌫"],
  51: ["m_bruine", "🌦"], 53: ["m_bruine", "🌦"], 55: ["m_bruine", "🌦"], 56: ["m_bruine", "🌦"], 57: ["m_bruine", "🌦"], 61: ["m_pluie", "🌧"], 63: ["m_pluie", "🌧"], 65: ["m_forte_pluie", "🌧"],
  66: ["m_pluie", "🌧"], 67: ["m_pluie", "🌧"], 71: ["m_neige", "🌨"], 73: ["m_neige", "🌨"], 75: ["m_neige", "🌨"], 77: ["m_neige", "🌨"], 80: ["m_averses", "🌦"], 81: ["m_averses", "🌦"],
  82: ["m_averses", "🌧"], 85: ["m_neige", "🌨"], 86: ["m_neige", "🌨"], 95: ["m_orage", "⛈"], 96: ["m_orage", "⛈"], 99: ["m_orage", "⛈"] };
const cacheMeteo = new Map();
function dispoMeteo(iso) {
  const auj = dateLocale(new Date());
  if (!iso || iso < auj) return "passe";
  const jours = (new Date(iso + "T12:00:00") - new Date(auj + "T12:00:00")) / 864e5;
  return jours >= 15 ? "bientot" : "ok";
}
async function meteoLacher(info) {
  const c = info.c.d;
  if (info.lat == null || dispoMeteo(c.date) !== "ok") return null;
  const hs = lireHeure(c.heure_lacher);
  const h = hs == null ? 8 : Math.min(23, Math.round(hs / 3600));
  const cle = `${info.lat.toFixed(3)},${info.lon.toFixed(3)},${c.date},${h}`;
  if (cacheMeteo.has(cle)) return cacheMeteo.get(cle);
  const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({ latitude: info.lat.toFixed(4), longitude: info.lon.toFixed(4), timezone: "auto",
    start_date: c.date, end_date: c.date, wind_speed_unit: "kmh",
    hourly: "temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability" });
  const p = fetch(url).then((r) => r.ok ? r.json() : null).then((j) => {
    const hr = j && j.hourly; if (!hr || !hr.time || !hr.time.length) return null;
    let i = 0; hr.time.forEach((tm, k) => { if (Math.abs(+tm.slice(11, 13) - h) < Math.abs(+hr.time[i].slice(11, 13) - h)) i = k; });
    const code = hr.weather_code[i], [txt, sym] = CODES_METEO[code] || ["", ""];
    const vent = hr.wind_speed_10m[i], de = hr.wind_direction_10m[i];
    return { temp: hr.temperature_2m[i], txt, sym, vent, de, point: de != null ? pointCardinal(de) : "", bf: vent != null ? beaufort(vent) : null,
      rafales: hr.wind_gusts_10m[i], pluie: hr.precipitation_probability[i] };
  }).catch(() => { cacheMeteo.delete(cle); return undefined; });
  cacheMeteo.set(cle, p);
  return p;
}
function texteMeteo(m) {
  if (!m) return "";
  return [m.txt ? `${m.sym} ${t(m.txt)}` : "", m.temp != null ? `${Math.round(m.temp)} °C` : "",
    m.vent != null ? `${t("vent")} ${t("pc_" + m.point)} ${Math.round(m.vent)} km/h (${m.bf} Bf)` : "",
    m.pluie ? `${t("pluie")} ${Math.round(m.pluie)} %` : ""].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------------ carte (tuiles OpenStreetMap + dessin SVG)
const TUILE = 256;
function monde(lat, lon, z) {
  const n = TUILE * 2 ** z, s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}
let etatCarte = null;
function ecranCarte() {
  const auj = dateLocale(new Date());
  const infos = [...D.concours.values()].filter((c) => (c.d.date || "") >= auj).sort((a, b) => (a.d.date || "").localeCompare(b.d.date || "")).map(infosConcours);
  const [clat, clon] = colombierCoord();
  const sans = [...new Set(infos.filter((i) => i.lat == null && i.c.d.lieu).map((i) => i.c.d.lieu))];
  const avert = [];
  if (clat == null) avert.push(profil() ? t("carte_sans_colombier") : t("carte_maj_logiciel"));
  if (sans.length) avert.push(t("carte_sans_gps") + " " + sans.map(esc).join(", "));
  vue().innerHTML = titre(t("carte_lachers"), true) + `
    <div id="carte" class="carte-osm"><div class="tuiles"></div><svg class="dessin"></svg>
      <div class="zoom"><button type="button" data-z="1">+</button><button type="button" data-z="-1">−</button></div>
      <small class="osm">© OpenStreetMap</small></div>
    ${avert.length ? `<p class="aide alerte">${avert.join("<br>")}</p>` : ""}
    <p class="aide">${t("carte_aide")}</p>
    <div class="liste" id="lst_lachers">${infos.map((i) => ligneLacher(i, undefined)).join("") || `<p class="vide">${t("carte_aucun")}</p>`}</div>`;
  etatCarte = { infos, col: clat != null ? [clat, clon] : null, z: 6, cx: 0, cy: 0, sel: null, meteo: new Map() };
  cadrerCarte();
  brancherCarte();
  for (const i of infos) {
    meteoLacher(i).then((m) => {
      if (!etatCarte || etatCarte.infos !== infos) return;
      etatCarte.meteo.set(i.u, m === undefined ? "erreur" : m);
      const el = document.getElementById("lc_" + i.u);
      if (el) el.outerHTML = ligneLacher(i, m === undefined ? "erreur" : m);
      dessinerCarte();
    });
  }
}
function ligneLacher(i, m) {
  const c = i.c.d, dispo = dispoMeteo(c.date);
  let met = "";
  if (i.lat == null) met = t("carte_lieu_sans_gps");
  else if (dispo === "bientot") met = t("meteo_bientot");
  else if (m === "erreur") met = t("meteo_indispo");
  else if (m === undefined) met = t("meteo_charge");
  else if (m) met = texteMeteo(m);
  const [comp, lib] = m && m !== "erreur" ? effetVent(i.cap, m.de, m.vent) : [null, ""];
  return `<a class="ligne lacher" id="lc_${i.u}" href="#/chrono/${i.u}"><span class="sx">🏁</span><span class="txt"><b>${esc(dateCourte(c.date))} · ${esc(c.lieu || "?")}</b>
    <small>${esc([i.dist ? nb(i.dist / 1000, 1) + " km" : t("distance_inconnue"), c.heure_lacher ? t("lacher") + " " + c.heure_lacher : ""].filter(Boolean).join(" · "))}</small>
    ${met ? `<small>${esc(met)}</small>` : ""}${lib ? `<small style="color:${couleurEffet(comp)};font-weight:700">${esc(t(lib))}${comp ? ` (${comp > 0 ? "+" : ""}${comp} km/h)` : ""}</small>` : ""}</span><span class="chev">⏱</span></a>`;
}
function cadrerCarte() {
  const e = etatCarte, box = document.getElementById("carte");
  const pts = e.infos.filter((i) => i.lat != null).map((i) => [i.lat, i.lon]);
  if (e.col) pts.push(e.col);
  const w = box.clientWidth || 360, h = box.clientHeight || 320;
  if (!pts.length) { e.z = 5; [e.cx, e.cy] = monde(47, 3, 5); dessinerCarte(); return; }
  let z = 13, xs, ys;
  for (; z >= 3; z--) {
    xs = pts.map((p) => monde(p[0], p[1], z)[0]); ys = pts.map((p) => monde(p[0], p[1], z)[1]);
    if (Math.max(...xs) - Math.min(...xs) < w - 70 && Math.max(...ys) - Math.min(...ys) < h - 70) break;
  }
  e.z = Math.max(3, z);
  e.cx = (Math.max(...xs) + Math.min(...xs)) / 2; e.cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  dessinerCarte();
}
function zoomerCarte(pas) {
  const e = etatCarte, nz = Math.max(3, Math.min(17, e.z + pas));
  if (nz === e.z) return;
  const f = 2 ** (nz - e.z); e.cx *= f; e.cy *= f; e.z = nz; dessinerCarte();
}
function brancherCarte() {
  const box = document.getElementById("carte");
  box.querySelectorAll(".zoom button").forEach((b) => { b.onclick = () => zoomerCarte(+b.dataset.z); });
  const touches = new Map();
  let dep = null, pinch = null;
  box.addEventListener("pointerdown", (ev) => {
    if (ev.target.closest(".zoom")) return;
    box.setPointerCapture(ev.pointerId);
    touches.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (touches.size === 1) dep = { x: ev.clientX, y: ev.clientY, cx: etatCarte.cx, cy: etatCarte.cy, bouge: false };
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
  });
  box.addEventListener("pointermove", (ev) => {
    if (!touches.has(ev.pointerId)) return;
    touches.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (touches.size === 2 && pinch) {
      const [a, b] = [...touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (d / pinch > 1.6) { zoomerCarte(1); pinch = d; } else if (pinch / d > 1.6) { zoomerCarte(-1); pinch = d; }
      return;
    }
    if (dep) {
      const dx = ev.clientX - dep.x, dy = ev.clientY - dep.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) dep.bouge = true;
      etatCarte.cx = dep.cx - dx; etatCarte.cy = dep.cy - dy; dessinerCarte();
    }
  });
  const fin = (ev) => {
    touches.delete(ev.pointerId);
    if (touches.size < 2) pinch = null;
    if (dep && !dep.bouge && touches.size === 0) {
      const r = box.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      let proche = null, dmin = 24;
      for (const i of etatCarte.infos) {
        if (i.lat == null) continue;
        const [px, py] = ecranCarte_(i.lat, i.lon);
        const d = Math.hypot(px - x, py - y);
        if (d < dmin) { proche = i.u; dmin = d; }
      }
      if (proche) {
        etatCarte.sel = proche; dessinerCarte();
        const el = document.getElementById("lc_" + proche);
        if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("eclaire"); setTimeout(() => el.classList.remove("eclaire"), 1500); }
      }
    }
    if (touches.size === 0) dep = null;
  };
  box.addEventListener("pointerup", fin);
  box.addEventListener("pointercancel", fin);
  box.addEventListener("wheel", (ev) => { ev.preventDefault(); zoomerCarte(ev.deltaY < 0 ? 1 : -1); }, { passive: false });
}
function ecranCarte_(lat, lon) {
  const e = etatCarte, box = document.getElementById("carte");
  const [x, y] = monde(lat, lon, e.z);
  return [x - e.cx + box.clientWidth / 2, y - e.cy + box.clientHeight / 2];
}
function dessinerCarte() {
  const e = etatCarte, box = document.getElementById("carte");
  if (!e || !box) return;
  const w = box.clientWidth, h = box.clientHeight, n = 2 ** e.z;
  const x0 = e.cx - w / 2, y0 = e.cy - h / 2;
  let html = "";
  for (let tx = Math.floor(x0 / TUILE); tx <= Math.floor((x0 + w) / TUILE); tx++) {
    for (let ty = Math.max(0, Math.floor(y0 / TUILE)); ty <= Math.min(n - 1, Math.floor((y0 + h) / TUILE)); ty++) {
      const xx = ((tx % n) + n) % n;
      html += `<img crossorigin="anonymous" alt="" draggable="false" src="https://tile.openstreetmap.org/${e.z}/${xx}/${ty}.png" style="left:${Math.round(tx * TUILE - x0)}px;top:${Math.round(ty * TUILE - y0)}px">`;
    }
  }
  box.querySelector(".tuiles").innerHTML = html;
  const svg = box.querySelector(".dessin");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  let s = "";
  const pts = e.infos.filter((i) => i.lat != null).sort((a, b) => (a.u === e.sel) - (b.u === e.sel));
  const occupe = [];
  const etiquette = (x, y, lignes, gras, ecart) => {
    const lw = Math.max(...lignes.map((l) => l.length)) * 6.3 + 12, lh = lignes.length * 14 + 6;
    const cands = [[x + ecart, y - lh / 2], [x - ecart - lw, y - lh / 2], [x - lw / 2, y - ecart - lh], [x - lw / 2, y + ecart]];
    const chev = (r) => occupe.reduce((t0, o) => t0 + Math.max(0, Math.min(r[0] + lw, o[0] + o[2]) - Math.max(r[0], o[0])) * Math.max(0, Math.min(r[1] + lh, o[1] + o[3]) - Math.max(r[1], o[1])), 0);
    let best = cands[0], bc = Infinity;
    for (const c of cands) { const v0 = chev(c); if (v0 < bc) { bc = v0; best = c; } }
    if (bc > 0 && !gras) return "";
    occupe.push([best[0], best[1], lw, lh]);
    return `<g><rect x="${best[0]}" y="${best[1]}" width="${lw}" height="${lh}" rx="5" fill="#fff" fill-opacity=".94" stroke="#0002"/>` +
      lignes.map((l, k) => `<text x="${best[0] + lw / 2}" y="${best[1] + 15 + k * 14}" text-anchor="middle" font-size="11.5" ${gras ? 'font-weight="700"' : ""} fill="#1d2433">${esc(l)}</text>`).join("") + "</g>";
  };
  let col = null;
  if (e.col) {
    col = ecranCarte_(e.col[0], e.col[1]);
    for (const i of pts) {
      const [px, py] = ecranCarte_(i.lat, i.lon), sel = i.u === e.sel;
      s += `<line x1="${col[0]}" y1="${col[1]}" x2="${px}" y2="${py}" stroke="#fff" stroke-width="${sel ? 6 : 4.5}" stroke-linecap="round"/>` +
        `<line x1="${col[0]}" y1="${col[1]}" x2="${px}" y2="${py}" stroke="#0b1830" stroke-width="${sel ? 3.2 : 2}" stroke-linecap="round"/>`;
    }
    const [x, y] = col;
    s += `<path d="M${x} ${y - 15}L${x + 12} ${y - 4}H${x + 9}V${y + 9}H${x - 9}V${y - 4}H${x - 12}Z" fill="#c9a25a" stroke="#0b1830" stroke-width="2"/>`;
    s += etiquette(x, y, [t("mon_colombier")], false, 14);
  }
  for (const i of pts) {
    const [px, py] = ecranCarte_(i.lat, i.lon), sel = i.u === e.sel, m = e.meteo.get(i.u);
    s += `<circle cx="${px}" cy="${py}" r="${sel ? 8 : 6.5}" fill="#b3412f" stroke="#fff" stroke-width="2.2"/>`;
    if (m && m !== "erreur" && m.de != null && m.vent) {
      const [comp] = effetVent(i.cap, m.de, m.vent), coul = couleurEffet(comp);
      const ang = ((m.de + 180) % 360) * Math.PI / 180, lg = 16 + Math.min(m.vent, 50) * 0.8;
      const dx = Math.sin(ang), dy = -Math.cos(ang), ax = px - dx * lg / 2 + 13, ay = py - dy * lg / 2 + 13, bx = ax + dx * lg, by = ay + dy * lg;
      const a1 = Math.atan2(dy, dx);
      s += `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#fff" stroke-width="6" stroke-linecap="round"/><line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${coul}" stroke-width="3" stroke-linecap="round"/>` +
        `<polygon points="${bx},${by} ${bx - 9 * Math.cos(a1 - 0.5)},${by - 9 * Math.sin(a1 - 0.5)} ${bx - 9 * Math.cos(a1 + 0.5)},${by - 9 * Math.sin(a1 + 0.5)}" fill="${coul}"/>`;
    }
    const lg = [i.c.d.lieu || "?", [dateCourte(i.c.d.date), i.dist ? nb(i.dist / 1000, 1) + " km" : ""].filter(Boolean).join(" · ")];
    s += etiquette(px, py, lg, sel, 12);
  }
  svg.innerHTML = s;
}

// ------------------------------------------------------------------ chrono du jour du lâcher
let minuteur = null;
function arreterChrono() { clearInterval(minuteur); minuteur = null; }
window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/chrono")) arreterChrono(); });

function regularite(pu) {
  const lignes = [...D.resultats.values()].filter((r) => r.d.pigeon_id === pu && r.d.vitesse > 0);
  let premiers = 0;
  for (const r of lignes) {
    const meilleur = [...D.resultats.values()].filter((x) => x.d.concours_id === r.d.concours_id && x.d.vitesse > 0).sort((a, b) => b.d.vitesse - a.d.vitesse)[0];
    if (meilleur && meilleur.d.pigeon_id === pu) premiers++;
  }
  return { premiers, constates: lignes.length, moy: lignes.length ? lignes.reduce((s, r) => s + r.d.vitesse, 0) / lignes.length : null };
}

function ecranChrono(u) {
  arreterChrono();
  const auj = dateLocale(new Date());
  const debut = dateLocale(new Date(Date.now() - 7 * 864e5));
  const liste = [...D.concours.values()].filter((c) => (c.d.date || "") >= debut || c.u === u).sort((a, b) => (a.d.date || "").localeCompare(b.d.date || ""));
  if (!u) { const c = liste.find((x) => (x.d.date || "") >= auj) || liste[0]; if (c) { location.replace("#/chrono/" + c.u); return; } }
  const c = D.concours.get(u);
  if (!c) { vue().innerHTML = titre(t("chrono"), true) + `<p class="vide">${t("carte_aucun")}</p>`; return; }
  const info = infosConcours(c);
  const attendue = +(localStorage.getItem("sd_vitesse_attendue") || 1200);
  vue().innerHTML = titre(t("chrono"), true) + `
    <div class="carte form">
      ${champ(t("concours"), selection("ch_c", liste.map((x) => [x.u, `${dateCourte(x.d.date)} · ${x.d.lieu || "?"}`]), u))}
      <div class="kv"><span>${t("distance")}</span><b>${info.dist ? `${nb(info.dist)} m` : esc(t("distance_inconnue"))}</b></div>
      <div class="deux">${champ(t("heure_lacher_exacte"), entree("ch_h", c.d.heure_lacher, "time", 'step="1"'))}
        <button class="bouton second" type="button" id="ch_maint">${t("laches_maintenant")}</button></div>
      ${champ(t("vitesse_attendue") + " (m/min)", entree("ch_va", attendue, "number", 'inputmode="numeric" step="25"'))}
    </div>
    <div class="actions"><button class="bouton" type="button" id="ch_start">▶ Start</button></div>
    <div class="chrono-grand"><small>${t("vitesse_maintenant")}</small><b id="ch_v">–</b><small>${t("vitesse_baisse")}</small></div>
    <div class="chrono-trois">
      <div><small>${t("temps_vol")}</small><b id="ch_t">–</b></div>
      <div><small>${t("arrivee_estimee")}</small><b id="ch_a">–</b><small id="ch_a2"></small></div>
      <div><small>${t("distance_restante")}</small><b id="ch_r">–</b></div>
    </div>
    <h2>${t("arrivees")}</h2>
    <div class="carte form">
      ${champ(t("bague"), choixPigeon("ch_p", null))}
      <div class="deux">${champ(t("constat"), entree("ch_hc", "", "time", `step="1" placeholder="${esc(t("maintenant"))}"`))}
        <button class="bouton" type="button" id="ch_arr">🕊 ${t("arrive")}</button></div>
      <p class="aide">${t("arrivee_aide")}</p>
    </div>
    <div class="liste" id="ch_liste"></div>`;
  const jourLacher = () => new Date((c.d.date || auj) + "T00:00:00");
  const ecoule = (quand) => { const hl = lireHeure(v("ch_h")); return hl == null ? null : ((quand || new Date()) - jourLacher()) / 1000 - hl; };
  const tic = () => {
    const ec = ecoule(), va = +v("ch_va") || 0, neutr = (c.d.neutralisation || 0) * 60;
    if (ec == null) { ["ch_v", "ch_t", "ch_a", "ch_r"].forEach((k) => { $("#" + k).textContent = "–"; }); $("#ch_a2").textContent = ""; return; }
    $("#ch_t").textContent = duree(ec);
    $("#ch_v").textContent = ec > 0 && info.dist ? `${nb(info.dist / (Math.max(1, ec - (ec > neutr ? neutr : 0)) / 60), 3)} m/min` : "–";
    if (info.dist && va) {
      const dur = info.dist / va * 60, vol = Math.max(0, ec - neutr);
      $("#ch_a").textContent = ecrireHeure(lireHeure(v("ch_h")) + dur + neutr);
      const reste = ec > 0 ? dur - vol : dur;
      $("#ch_a2").textContent = reste > 0 ? `${t("dans")} ${duree(reste)}` : t("premiers_arrivent");
      const parcouru = ec > 0 ? Math.min(info.dist, va * vol / 60) : 0;
      $("#ch_r").textContent = `${nb(info.dist - parcouru)} m`;
    }
  };
  const listeArrivees = () => {
    const hl = lireHeure(D.concours.get(u).d.heure_lacher);
    const rs = [...D.resultats.values()].filter((r) => r.d.concours_id === u && r.d.heure_constat).sort((a, b) => (b.d.vitesse || 0) - (a.d.vitesse || 0));
    $("#ch_liste").innerHTML = rs.map((r, k) => {
      const p = D.pigeons.get(r.d.pigeon_id), reg = regularite(r.d.pigeon_id), s = lireHeure(r.d.heure_constat);
      const dv = s != null && hl != null ? duree(s + 86400 * (r.d.jour || 0) - hl) : "";
      return `<a class="ligne" href="#/resultat/${r.u}"><span class="sx">${k + 1}</span><span class="txt">${p ? nomPigeon(p) : "?"}<small>${esc([r.d.heure_constat + (r.d.jour ? ` (+${r.d.jour} j)` : ""), dv, r.d.vitesse ? nb(r.d.vitesse, 3) + " m/min" : ""].filter(Boolean).join(" · "))}</small>
        <small>${esc(t("fois_premier").replace("{p}", reg.premiers).replace("{n}", reg.constates))}</small></span><span class="chev">›</span></a>`;
    }).join("") || `<p class="vide">${t("aucune_arrivee")}</p>`;
  };
  const enregistrerHeure = async () => {
    const h = v("ch_h"), s = lireHeure(h);
    if (h && s == null) { message(t("heure_illisible")); return false; }
    if (lectureSeuleBloque()) return false;
    const cc = D.concours.get(u);
    const nouvelle = h ? ecrireHeure(s) : "";
    if (nouvelle !== (cc.d.heure_lacher || "")) {
      await enregistrer("concours", u, Object.assign({}, cc.d, { heure_lacher: nouvelle }));
      // heure du lâcher corrigée : vitesses des arrivées déjà notées recalculées
      for (const r of [...D.resultats.values()].filter((x) => x.d.concours_id === u && x.d.heure_constat)) {
        const vit = vitesseMm(info.dist, s, lireHeure(r.d.heure_constat), r.d.jour || 0, cc.d.neutralisation || 0);
        if (vit) await enregistrer("resultats", r.u, Object.assign({}, r.d, { vitesse: vit }));
      }
      listeArrivees();
    }
    return true;
  };
  $("#ch_c").onchange = () => location.replace("#/chrono/" + v("ch_c"));
  $("#ch_h").onchange = () => { enregistrerHeure(); tic(); };
  $("#ch_va").oninput = () => { localStorage.setItem("sd_vitesse_attendue", v("ch_va")); tic(); };
  const demarrer = () => { arreterChrono(); minuteur = setInterval(tic, 250); $("#ch_start").textContent = "■ Stop"; tic(); };
  $("#ch_maint").onclick = async () => {
    const n = new Date(); $("#ch_h").value = `${deuxC(n.getHours())}:${deuxC(n.getMinutes())}:${deuxC(n.getSeconds())}`;
    if (await enregistrerHeure()) demarrer();
  };
  $("#ch_start").onclick = () => {
    if (minuteur) { arreterChrono(); $("#ch_start").textContent = "▶ Start"; return; }
    if (lireHeure(v("ch_h")) == null) { message(t("tapez_heure_lacher")); return; }
    demarrer();
  };
  $("#ch_arr").onclick = async () => {
    if (lectureSeuleBloque()) return;
    const hl = lireHeure(v("ch_h"));
    if (hl == null) { message(t("tapez_heure_lacher")); return; }
    const p = pigeonParBague(v("ch_p"));
    if (!p) { message(t("pigeon_inconnu")); return; }
    const maint = new Date();
    let moment;
    if (v("ch_hc")) {
      const s = lireHeure(v("ch_hc")); if (s == null) { message(t("heure_illisible")); return; }
      const base = maint > new Date(jourLacher().getTime() + 864e5) ? new Date(dateLocale(maint) + "T00:00:00") : jourLacher();
      moment = new Date(base.getTime() + s * 1000);
      if (ecoule(moment) <= 0) moment = new Date(moment.getTime() + 864e5);
    } else moment = new Date(Math.floor(maint.getTime() / 1000) * 1000);
    const jour = Math.round((new Date(dateLocale(moment) + "T00:00:00") - jourLacher()) / 864e5);
    const hc = `${deuxC(moment.getHours())}:${deuxC(moment.getMinutes())}:${deuxC(moment.getSeconds())}`;
    const cc = D.concours.get(u);
    const vit = vitesseMm(info.dist, hl, lireHeure(hc), jour, cc.d.neutralisation || 0);
    if (!vit) { message(t("vitesse_impossible")); return; }
    await enregistrerHeure();
    const exist = [...D.resultats.values()].find((r) => r.d.concours_id === u && r.d.pigeon_id === p.u);
    if (exist) await enregistrer("resultats", exist.u, Object.assign({}, exist.d, { heure_constat: hc, jour, vitesse: vit }));
    else await enregistrer("resultats", nouvelUid(), { concours_id: u, pigeon_id: p.u, heure_constat: hc, jour, vitesse: vit, nb_pigeons: cc.d.nb_engages ?? null, place: null, notes: "" });
    if (!cc.d.distance_km && info.dist) await enregistrer("concours", u, Object.assign({}, D.concours.get(u).d, { distance_km: Math.round(info.dist) / 1000 }));
    $("#ch_p").value = ""; $("#ch_hc").value = "";
    listeArrivees();
  };
  listeArrivees();
  tic();
  if (lireHeure(c.d.heure_lacher) != null && ecoule() > 0 && ecoule() < 86400 * 2) demarrer();
}
function vitesseMm(distM, hl, hc, jour, neutrMin) {
  if (!distM || hl == null || hc == null) return null;
  const min = (hc + 86400 * (jour || 0) - hl) / 60 - (neutrMin || 0);
  return min > 0 ? Math.round(distM / min * 1000) / 1000 : null;
}

// ------------------------------------------------------------------ textes
const TXT_CARTE = {
  fr: { carte_lachers: "Carte des lâchers", chrono: "Chrono du lâcher", carte_aide: "Vos prochains lâchers reliés à votre colombier. Météo et vent du jour du lâcher environ 15 jours avant. Flèche verte : vent arrière, rouge : vent de face. Touchez un lâcher pour lancer le chrono.", carte_aucun: "Aucun concours à venir. Ajoutez vos concours ou importez votre liste dans le logiciel.", carte_sans_colombier: "Les coordonnées de votre colombier ne sont pas renseignées dans le logiciel (Concours > Lieux de lâcher).", carte_maj_logiciel: "Mettez à jour le logiciel sur l'ordinateur pour afficher votre colombier sur la carte.", carte_sans_gps: "Lieux sans coordonnées GPS :", carte_lieu_sans_gps: "Pas de coordonnées GPS pour ce lieu", meteo_bientot: "Prévision bientôt disponible (environ 15 jours avant)", meteo_indispo: "Météo indisponible (pas de connexion ?)", meteo_charge: "Météo en cours de chargement…", distance_inconnue: "distance inconnue", mon_colombier: "Mon colombier", vent: "vent", pluie: "pluie",
    vt_faible: "Vent faible", vt_arriere: "Vent arrière", vt_face: "Vent de face", vt_cote: "Vent de côté", vt_arriere_cote: "Vent arrière de côté", vt_face_cote: "Vent de face de côté",
    m_soleil: "Ensoleillé", m_peu_nuageux: "Peu nuageux", m_nuageux: "Nuageux", m_couvert: "Couvert", m_brouillard: "Brouillard", m_bruine: "Bruine", m_pluie: "Pluie", m_forte_pluie: "Forte pluie", m_neige: "Neige", m_averses: "Averses", m_orage: "Orageux",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SO", pc_O: "O", pc_NO: "NO",
    heure_lacher_exacte: "Heure exacte du lâcher", laches_maintenant: "Lâchés maintenant", vitesse_attendue: "Vitesse attendue", vitesse_maintenant: "Vitesse si un pigeon arrive maintenant", vitesse_baisse: "Elle baisse à chaque seconde : un pigeon qui arrive plus tard vole moins vite.", temps_vol: "Temps de vol", arrivee_estimee: "Arrivée estimée", distance_restante: "Distance restante", dans: "dans", premiers_arrivent: "Les premiers peuvent arriver", arrivees: "Arrivées au colombier", maintenant: "maintenant", arrive: "Arrivé !", arrivee_aide: "Choisissez le pigeon et touchez « Arrivé ! » (heure vide = maintenant). Sa vitesse est gardée dans ses résultats.", fois_premier: "1er au colombier {p} fois sur {n}", aucune_arrivee: "Aucune arrivée pour l'instant.", heure_illisible: "Heure illisible. Exemple : 07:15:00", tapez_heure_lacher: "Tapez d'abord l'heure exacte du lâcher, ou touchez « Lâchés maintenant ».", vitesse_impossible: "Vitesse impossible à calculer : vérifiez la distance et les heures.", regularite: "Régularité", vitesse_moy: "vitesse moyenne" },
  en: { carte_lachers: "Release map", chrono: "Race timer", carte_aide: "Your next releases linked to your loft. Weather and wind on release day about 15 days ahead. Green arrow: tailwind, red: headwind. Tap a release to start the timer.", carte_aucun: "No upcoming races. Add your races or import your list in the software.", carte_sans_colombier: "Your loft coordinates are not set in the software (Races > Release points).", carte_maj_logiciel: "Update the software on your computer to show your loft on the map.", carte_sans_gps: "Release points without GPS coordinates:", carte_lieu_sans_gps: "No GPS coordinates for this release point", meteo_bientot: "Forecast available soon (about 15 days ahead)", meteo_indispo: "Weather unavailable (no connection?)", meteo_charge: "Loading weather…", distance_inconnue: "unknown distance", mon_colombier: "My loft", vent: "wind", pluie: "rain",
    vt_faible: "Light wind", vt_arriere: "Tailwind", vt_face: "Headwind", vt_cote: "Crosswind", vt_arriere_cote: "Tail-crosswind", vt_face_cote: "Head-crosswind",
    m_soleil: "Sunny", m_peu_nuageux: "Mostly sunny", m_nuageux: "Cloudy", m_couvert: "Overcast", m_brouillard: "Fog", m_bruine: "Drizzle", m_pluie: "Rain", m_forte_pluie: "Heavy rain", m_neige: "Snow", m_averses: "Showers", m_orage: "Thunderstorms",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SW", pc_O: "W", pc_NO: "NW",
    heure_lacher_exacte: "Exact release time", laches_maintenant: "Released now", vitesse_attendue: "Expected speed", vitesse_maintenant: "Speed if a pigeon arrives now", vitesse_baisse: "It drops every second: a pigeon arriving later flies slower.", temps_vol: "Flying time", arrivee_estimee: "Estimated arrival", distance_restante: "Distance left", dans: "in", premiers_arrivent: "The first ones may arrive", arrivees: "Arrivals at the loft", maintenant: "now", arrive: "Arrived!", arrivee_aide: "Pick the pigeon and tap “Arrived!” (empty time = now). Its speed is kept in its results.", fois_premier: "1st at the loft {p} times out of {n}", aucune_arrivee: "No arrivals yet.", heure_illisible: "Unreadable time. Example: 07:15:00", tapez_heure_lacher: "First type the exact release time, or tap “Released now”.", vitesse_impossible: "Speed can't be calculated: check the distance and times.", regularite: "Consistency", vitesse_moy: "average speed" },
  nl: { carte_lachers: "Kaart van de lossingen", chrono: "Lossingschrono", carte_aide: "Uw volgende lossingen verbonden met uw hok. Weer en wind op de dag van de lossing ongeveer 15 dagen vooraf. Groene pijl: rugwind, rood: tegenwind. Tik op een lossing om de chrono te starten.", carte_aucun: "Geen komende vluchten. Voeg uw vluchten toe of importeer uw lijst in het programma.", carte_sans_colombier: "De coördinaten van uw hok zijn niet ingevuld in het programma (Vluchten > Losplaatsen).", carte_maj_logiciel: "Werk het programma op de computer bij om uw hok op de kaart te tonen.", carte_sans_gps: "Losplaatsen zonder GPS-coördinaten:", carte_lieu_sans_gps: "Geen GPS-coördinaten voor deze losplaats", meteo_bientot: "Weersverwachting binnenkort beschikbaar (ongeveer 15 dagen vooraf)", meteo_indispo: "Weer niet beschikbaar (geen verbinding?)", meteo_charge: "Weer wordt geladen…", distance_inconnue: "afstand onbekend", mon_colombier: "Mijn hok", vent: "wind", pluie: "regen",
    vt_faible: "Zwakke wind", vt_arriere: "Rugwind", vt_face: "Tegenwind", vt_cote: "Zijwind", vt_arriere_cote: "Schuine rugwind", vt_face_cote: "Schuine tegenwind",
    m_soleil: "Zonnig", m_peu_nuageux: "Licht bewolkt", m_nuageux: "Bewolkt", m_couvert: "Zwaar bewolkt", m_brouillard: "Mist", m_bruine: "Motregen", m_pluie: "Regen", m_forte_pluie: "Zware regen", m_neige: "Sneeuw", m_averses: "Buien", m_orage: "Onweer",
    pc_N: "N", pc_NE: "NO", pc_E: "O", pc_SE: "ZO", pc_S: "Z", pc_SO: "ZW", pc_O: "W", pc_NO: "NW",
    heure_lacher_exacte: "Exact lossingsuur", laches_maintenant: "Nu gelost", vitesse_attendue: "Verwachte snelheid", vitesse_maintenant: "Snelheid als er nu een duif aankomt", vitesse_baisse: "Ze daalt elke seconde: een duif die later aankomt vliegt trager.", temps_vol: "Vliegtijd", arrivee_estimee: "Verwachte aankomst", distance_restante: "Resterende afstand", dans: "over", premiers_arrivent: "De eersten kunnen aankomen", arrivees: "Aankomsten op het hok", maintenant: "nu", arrive: "Aangekomen!", arrivee_aide: "Kies de duif en tik op „Aangekomen!” (leeg uur = nu). De snelheid wordt bij haar uitslagen bewaard.", fois_premier: "{p} keer 1ste op het hok van {n}", aucune_arrivee: "Nog geen aankomsten.", heure_illisible: "Onleesbaar uur. Voorbeeld: 07:15:00", tapez_heure_lacher: "Typ eerst het exacte lossingsuur, of tik op „Nu gelost”.", vitesse_impossible: "Snelheid niet te berekenen: controleer afstand en uren.", regularite: "Regelmaat", vitesse_moy: "gemiddelde snelheid" },
  de: { carte_lachers: "Karte der Auflassungen", chrono: "Auflass-Chrono", carte_aide: "Ihre nächsten Auflassungen, verbunden mit Ihrem Schlag. Wetter und Wind am Auflasstag etwa 15 Tage vorher. Grüner Pfeil: Rückenwind, rot: Gegenwind. Tippen Sie auf eine Auflassung, um den Chrono zu starten.", carte_aucun: "Keine kommenden Flüge. Fügen Sie Ihre Flüge hinzu oder importieren Sie Ihre Liste im Programm.", carte_sans_colombier: "Die Koordinaten Ihres Schlags sind im Programm nicht eingetragen (Flüge > Auflassorte).", carte_maj_logiciel: "Aktualisieren Sie das Programm am Computer, um Ihren Schlag auf der Karte zu zeigen.", carte_sans_gps: "Auflassorte ohne GPS-Koordinaten:", carte_lieu_sans_gps: "Keine GPS-Koordinaten für diesen Auflassort", meteo_bientot: "Vorhersage bald verfügbar (etwa 15 Tage vorher)", meteo_indispo: "Wetter nicht verfügbar (keine Verbindung?)", meteo_charge: "Wetter wird geladen…", distance_inconnue: "Entfernung unbekannt", mon_colombier: "Mein Schlag", vent: "Wind", pluie: "Regen",
    vt_faible: "Schwacher Wind", vt_arriere: "Rückenwind", vt_face: "Gegenwind", vt_cote: "Seitenwind", vt_arriere_cote: "Schräger Rückenwind", vt_face_cote: "Schräger Gegenwind",
    m_soleil: "Sonnig", m_peu_nuageux: "Leicht bewölkt", m_nuageux: "Bewölkt", m_couvert: "Bedeckt", m_brouillard: "Nebel", m_bruine: "Nieselregen", m_pluie: "Regen", m_forte_pluie: "Starkregen", m_neige: "Schnee", m_averses: "Schauer", m_orage: "Gewitter",
    pc_N: "N", pc_NE: "NO", pc_E: "O", pc_SE: "SO", pc_S: "S", pc_SO: "SW", pc_O: "W", pc_NO: "NW",
    heure_lacher_exacte: "Genaue Auflasszeit", laches_maintenant: "Jetzt aufgelassen", vitesse_attendue: "Erwartete Geschwindigkeit", vitesse_maintenant: "Geschwindigkeit, wenn jetzt eine Taube ankommt", vitesse_baisse: "Sie sinkt jede Sekunde: eine später ankommende Taube fliegt langsamer.", temps_vol: "Flugzeit", arrivee_estimee: "Geschätzte Ankunft", distance_restante: "Restliche Strecke", dans: "in", premiers_arrivent: "Die ersten können ankommen", arrivees: "Ankünfte am Schlag", maintenant: "jetzt", arrive: "Angekommen!", arrivee_aide: "Taube wählen und „Angekommen!” tippen (leere Zeit = jetzt). Die Geschwindigkeit wird in ihren Ergebnissen gespeichert.", fois_premier: "{p}-mal Erste am Schlag von {n}", aucune_arrivee: "Noch keine Ankünfte.", heure_illisible: "Unlesbare Zeit. Beispiel: 07:15:00", tapez_heure_lacher: "Geben Sie zuerst die genaue Auflasszeit ein oder tippen Sie auf „Jetzt aufgelassen”.", vitesse_impossible: "Geschwindigkeit nicht berechenbar: Entfernung und Zeiten prüfen.", regularite: "Beständigkeit", vitesse_moy: "Durchschnittsgeschwindigkeit" },
  es: { carte_lachers: "Mapa de sueltas", chrono: "Crono de la suelta", carte_aide: "Sus próximas sueltas unidas a su palomar. Tiempo y viento del día de la suelta unos 15 días antes. Flecha verde: viento de cola, roja: viento de cara. Toque una suelta para iniciar el crono.", carte_aucun: "No hay concursos próximos. Añada sus concursos o importe su lista en el programa.", carte_sans_colombier: "Las coordenadas de su palomar no están en el programa (Concursos > Puntos de suelta).", carte_maj_logiciel: "Actualice el programa en el ordenador para mostrar su palomar en el mapa.", carte_sans_gps: "Puntos de suelta sin coordenadas GPS:", carte_lieu_sans_gps: "Sin coordenadas GPS para este punto", meteo_bientot: "Previsión disponible pronto (unos 15 días antes)", meteo_indispo: "Tiempo no disponible (¿sin conexión?)", meteo_charge: "Cargando el tiempo…", distance_inconnue: "distancia desconocida", mon_colombier: "Mi palomar", vent: "viento", pluie: "lluvia",
    vt_faible: "Viento flojo", vt_arriere: "Viento de cola", vt_face: "Viento de cara", vt_cote: "Viento lateral", vt_arriere_cote: "Viento de cola lateral", vt_face_cote: "Viento de cara lateral",
    m_soleil: "Soleado", m_peu_nuageux: "Poco nuboso", m_nuageux: "Nuboso", m_couvert: "Cubierto", m_brouillard: "Niebla", m_bruine: "Llovizna", m_pluie: "Lluvia", m_forte_pluie: "Lluvia fuerte", m_neige: "Nieve", m_averses: "Chubascos", m_orage: "Tormenta",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SO", pc_O: "O", pc_NO: "NO",
    heure_lacher_exacte: "Hora exacta de la suelta", laches_maintenant: "Soltadas ahora", vitesse_attendue: "Velocidad prevista", vitesse_maintenant: "Velocidad si una paloma llega ahora", vitesse_baisse: "Baja cada segundo: una paloma que llega más tarde vuela más despacio.", temps_vol: "Tiempo de vuelo", arrivee_estimee: "Llegada estimada", distance_restante: "Distancia restante", dans: "en", premiers_arrivent: "Pueden llegar las primeras", arrivees: "Llegadas al palomar", maintenant: "ahora", arrive: "¡Llegó!", arrivee_aide: "Elija la paloma y toque «¡Llegó!» (hora vacía = ahora). Su velocidad se guarda en sus resultados.", fois_premier: "1.ª en el palomar {p} veces de {n}", aucune_arrivee: "Todavía no hay llegadas.", heure_illisible: "Hora ilegible. Ejemplo: 07:15:00", tapez_heure_lacher: "Escriba primero la hora exacta de la suelta, o toque «Soltadas ahora».", vitesse_impossible: "No se puede calcular la velocidad: revise la distancia y las horas.", regularite: "Regularidad", vitesse_moy: "velocidad media" },
  pt: { carte_lachers: "Mapa das soltas", chrono: "Cronómetro da solta", carte_aide: "As suas próximas soltas ligadas ao seu pombal. Tempo e vento do dia da solta cerca de 15 dias antes. Seta verde: vento de cauda, vermelha: vento de frente. Toque numa solta para iniciar o cronómetro.", carte_aucun: "Sem concursos próximos. Adicione os seus concursos ou importe a sua lista no programa.", carte_sans_colombier: "As coordenadas do seu pombal não estão no programa (Concursos > Locais de solta).", carte_maj_logiciel: "Atualize o programa no computador para mostrar o seu pombal no mapa.", carte_sans_gps: "Locais de solta sem coordenadas GPS:", carte_lieu_sans_gps: "Sem coordenadas GPS para este local", meteo_bientot: "Previsão disponível em breve (cerca de 15 dias antes)", meteo_indispo: "Tempo indisponível (sem ligação?)", meteo_charge: "A carregar o tempo…", distance_inconnue: "distância desconhecida", mon_colombier: "O meu pombal", vent: "vento", pluie: "chuva",
    vt_faible: "Vento fraco", vt_arriere: "Vento de cauda", vt_face: "Vento de frente", vt_cote: "Vento lateral", vt_arriere_cote: "Vento de cauda lateral", vt_face_cote: "Vento de frente lateral",
    m_soleil: "Sol", m_peu_nuageux: "Pouco nublado", m_nuageux: "Nublado", m_couvert: "Encoberto", m_brouillard: "Nevoeiro", m_bruine: "Chuvisco", m_pluie: "Chuva", m_forte_pluie: "Chuva forte", m_neige: "Neve", m_averses: "Aguaceiros", m_orage: "Trovoada",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SO", pc_O: "O", pc_NO: "NO",
    heure_lacher_exacte: "Hora exata da solta", laches_maintenant: "Soltos agora", vitesse_attendue: "Velocidade prevista", vitesse_maintenant: "Velocidade se um pombo chegar agora", vitesse_baisse: "Baixa a cada segundo: um pombo que chega mais tarde voa mais devagar.", temps_vol: "Tempo de voo", arrivee_estimee: "Chegada estimada", distance_restante: "Distância restante", dans: "em", premiers_arrivent: "Os primeiros podem chegar", arrivees: "Chegadas ao pombal", maintenant: "agora", arrive: "Chegou!", arrivee_aide: "Escolha o pombo e toque em «Chegou!» (hora vazia = agora). A velocidade fica guardada nos resultados.", fois_premier: "1.º no pombal {p} vezes em {n}", aucune_arrivee: "Ainda sem chegadas.", heure_illisible: "Hora ilegível. Exemplo: 07:15:00", tapez_heure_lacher: "Escreva primeiro a hora exata da solta, ou toque em «Soltos agora».", vitesse_impossible: "Impossível calcular a velocidade: verifique a distância e as horas.", regularite: "Regularidade", vitesse_moy: "velocidade média" },
  it: { carte_lachers: "Mappa dei lanci", chrono: "Crono del lancio", carte_aide: "I tuoi prossimi lanci collegati alla tua colombaia. Meteo e vento del giorno del lancio circa 15 giorni prima. Freccia verde: vento a favore, rossa: vento contrario. Tocca un lancio per avviare il crono.", carte_aucun: "Nessuna gara in arrivo. Aggiungi le tue gare o importa la tua lista nel programma.", carte_sans_colombier: "Le coordinate della tua colombaia non sono inserite nel programma (Gare > Luoghi di lancio).", carte_maj_logiciel: "Aggiorna il programma sul computer per vedere la tua colombaia sulla mappa.", carte_sans_gps: "Luoghi di lancio senza coordinate GPS:", carte_lieu_sans_gps: "Nessuna coordinata GPS per questo luogo", meteo_bientot: "Previsione disponibile presto (circa 15 giorni prima)", meteo_indispo: "Meteo non disponibile (nessuna connessione?)", meteo_charge: "Caricamento meteo…", distance_inconnue: "distanza sconosciuta", mon_colombier: "La mia colombaia", vent: "vento", pluie: "pioggia",
    vt_faible: "Vento debole", vt_arriere: "Vento a favore", vt_face: "Vento contrario", vt_cote: "Vento laterale", vt_arriere_cote: "Vento a favore laterale", vt_face_cote: "Vento contrario laterale",
    m_soleil: "Soleggiato", m_peu_nuageux: "Poco nuvoloso", m_nuageux: "Nuvoloso", m_couvert: "Coperto", m_brouillard: "Nebbia", m_bruine: "Pioviggine", m_pluie: "Pioggia", m_forte_pluie: "Pioggia forte", m_neige: "Neve", m_averses: "Rovesci", m_orage: "Temporale",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SO", pc_O: "O", pc_NO: "NO",
    heure_lacher_exacte: "Ora esatta del lancio", laches_maintenant: "Lanciati ora", vitesse_attendue: "Velocità prevista", vitesse_maintenant: "Velocità se un colombo arriva ora", vitesse_baisse: "Scende ogni secondo: un colombo che arriva più tardi vola più piano.", temps_vol: "Tempo di volo", arrivee_estimee: "Arrivo stimato", distance_restante: "Distanza restante", dans: "tra", premiers_arrivent: "I primi possono arrivare", arrivees: "Arrivi in colombaia", maintenant: "ora", arrive: "Arrivato!", arrivee_aide: "Scegli il colombo e tocca «Arrivato!» (ora vuota = adesso). La velocità resta nei suoi risultati.", fois_premier: "1° in colombaia {p} volte su {n}", aucune_arrivee: "Ancora nessun arrivo.", heure_illisible: "Ora illeggibile. Esempio: 07:15:00", tapez_heure_lacher: "Scrivi prima l'ora esatta del lancio, o tocca «Lanciati ora».", vitesse_impossible: "Impossibile calcolare la velocità: controlla distanza e orari.", regularite: "Regolarità", vitesse_moy: "velocità media" },
  pl: { carte_lachers: "Mapa wypuszczeń", chrono: "Stoper lotu", carte_aide: "Twoje najbliższe wypuszczenia połączone z gołębnikiem. Pogoda i wiatr w dniu wypuszczenia około 15 dni wcześniej. Zielona strzałka: wiatr w plecy, czerwona: wiatr w twarz. Dotknij wypuszczenia, aby włączyć stoper.", carte_aucun: "Brak nadchodzących lotów. Dodaj loty lub zaimportuj listę w programie.", carte_sans_colombier: "Współrzędne gołębnika nie są wpisane w programie (Loty > Miejsca wypuszczeń).", carte_maj_logiciel: "Zaktualizuj program na komputerze, aby zobaczyć gołębnik na mapie.", carte_sans_gps: "Miejsca bez współrzędnych GPS:", carte_lieu_sans_gps: "Brak współrzędnych GPS dla tego miejsca", meteo_bientot: "Prognoza wkrótce (około 15 dni wcześniej)", meteo_indispo: "Pogoda niedostępna (brak połączenia?)", meteo_charge: "Wczytywanie pogody…", distance_inconnue: "odległość nieznana", mon_colombier: "Mój gołębnik", vent: "wiatr", pluie: "deszcz",
    vt_faible: "Słaby wiatr", vt_arriere: "Wiatr w plecy", vt_face: "Wiatr w twarz", vt_cote: "Wiatr boczny", vt_arriere_cote: "Wiatr skośny w plecy", vt_face_cote: "Wiatr skośny w twarz",
    m_soleil: "Słonecznie", m_peu_nuageux: "Małe zachmurzenie", m_nuageux: "Pochmurno", m_couvert: "Zachmurzenie całkowite", m_brouillard: "Mgła", m_bruine: "Mżawka", m_pluie: "Deszcz", m_forte_pluie: "Ulewa", m_neige: "Śnieg", m_averses: "Przelotne opady", m_orage: "Burza",
    pc_N: "N", pc_NE: "NE", pc_E: "E", pc_SE: "SE", pc_S: "S", pc_SO: "SW", pc_O: "W", pc_NO: "NW",
    heure_lacher_exacte: "Dokładna godzina wypuszczenia", laches_maintenant: "Wypuszczone teraz", vitesse_attendue: "Oczekiwana prędkość", vitesse_maintenant: "Prędkość, gdyby gołąb przyleciał teraz", vitesse_baisse: "Spada z każdą sekundą: gołąb, który przylatuje później, leci wolniej.", temps_vol: "Czas lotu", arrivee_estimee: "Szacowany przylot", distance_restante: "Pozostała odległość", dans: "za", premiers_arrivent: "Pierwsze mogą przylatywać", arrivees: "Przyloty do gołębnika", maintenant: "teraz", arrive: "Przyleciał!", arrivee_aide: "Wybierz gołębia i dotknij „Przyleciał!” (pusta godzina = teraz). Prędkość zostaje w jego wynikach.", fois_premier: "1. w gołębniku {p} razy na {n}", aucune_arrivee: "Jeszcze brak przylotów.", heure_illisible: "Nieczytelna godzina. Przykład: 07:15:00", tapez_heure_lacher: "Najpierw wpisz dokładną godzinę wypuszczenia lub dotknij „Wypuszczone teraz”.", vitesse_impossible: "Nie można obliczyć prędkości: sprawdź odległość i godziny.", regularite: "Regularność", vitesse_moy: "średnia prędkość" },
  zh: { carte_lachers: "放飞地图", chrono: "放飞计时器", carte_aide: "您即将进行的放飞与鸽舍相连。放飞当天的天气和风向约提前 15 天显示。绿色箭头：顺风，红色：逆风。点击放飞地点即可开始计时。", carte_aucun: "没有即将进行的比赛。请在软件中添加比赛或导入比赛列表。", carte_sans_colombier: "软件中尚未填写鸽舍坐标（比赛 > 放飞地点）。", carte_maj_logiciel: "请在电脑上更新软件，以便在地图上显示您的鸽舍。", carte_sans_gps: "没有 GPS 坐标的放飞地点：", carte_lieu_sans_gps: "该地点没有 GPS 坐标", meteo_bientot: "预报即将提供（约提前 15 天）", meteo_indispo: "无法获取天气（没有网络？）", meteo_charge: "正在加载天气…", distance_inconnue: "距离未知", mon_colombier: "我的鸽舍", vent: "风", pluie: "降雨",
    vt_faible: "微风", vt_arriere: "顺风", vt_face: "逆风", vt_cote: "侧风", vt_arriere_cote: "侧顺风", vt_face_cote: "侧逆风",
    m_soleil: "晴", m_peu_nuageux: "少云", m_nuageux: "多云", m_couvert: "阴", m_brouillard: "雾", m_bruine: "毛毛雨", m_pluie: "雨", m_forte_pluie: "大雨", m_neige: "雪", m_averses: "阵雨", m_orage: "雷暴",
    pc_N: "北", pc_NE: "东北", pc_E: "东", pc_SE: "东南", pc_S: "南", pc_SO: "西南", pc_O: "西", pc_NO: "西北",
    heure_lacher_exacte: "准确放飞时间", laches_maintenant: "现在放飞", vitesse_attendue: "预计速度", vitesse_maintenant: "如果现在有鸽子归巢的速度", vitesse_baisse: "它每秒都在下降：越晚归巢的鸽子速度越慢。", temps_vol: "飞行时间", arrivee_estimee: "预计归巢", distance_restante: "剩余距离", dans: "还有", premiers_arrivent: "第一批鸽子可能归巢", arrivees: "归巢记录", maintenant: "现在", arrive: "已归巢！", arrivee_aide: "选择鸽子并点击“已归巢！”（时间留空 = 现在）。速度会保存在它的成绩中。", fois_premier: "{n} 次中 {p} 次第一个归巢", aucune_arrivee: "暂无归巢记录。", heure_illisible: "时间无法识别。例如：07:15:00", tapez_heure_lacher: "请先输入准确的放飞时间，或点击“现在放飞”。", vitesse_impossible: "无法计算速度：请检查距离和时间。", regularite: "稳定性", vitesse_moy: "平均速度" },
  ar: { carte_lachers: "خريطة الإطلاقات", chrono: "مؤقت الإطلاق", carte_aide: "إطلاقاتك القادمة مرتبطة بحمامك. يظهر الطقس والرياح يوم الإطلاق قبل نحو 15 يوماً. السهم الأخضر: رياح خلفية، الأحمر: رياح أمامية. المس إطلاقاً لتشغيل المؤقت.", carte_aucun: "لا توجد سباقات قادمة. أضف سباقاتك أو استورد قائمتك في البرنامج.", carte_sans_colombier: "إحداثيات الحمام غير مسجلة في البرنامج (السباقات > أماكن الإطلاق).", carte_maj_logiciel: "حدّث البرنامج على الحاسوب لإظهار حمامك على الخريطة.", carte_sans_gps: "أماكن إطلاق بدون إحداثيات GPS:", carte_lieu_sans_gps: "لا توجد إحداثيات GPS لهذا المكان", meteo_bientot: "التوقعات متاحة قريباً (قبل نحو 15 يوماً)", meteo_indispo: "الطقس غير متاح (لا يوجد اتصال؟)", meteo_charge: "جارٍ تحميل الطقس…", distance_inconnue: "المسافة غير معروفة", mon_colombier: "حمامي", vent: "رياح", pluie: "مطر",
    vt_faible: "رياح خفيفة", vt_arriere: "رياح خلفية", vt_face: "رياح أمامية", vt_cote: "رياح جانبية", vt_arriere_cote: "رياح خلفية جانبية", vt_face_cote: "رياح أمامية جانبية",
    m_soleil: "مشمس", m_peu_nuageux: "غائم جزئياً", m_nuageux: "غائم", m_couvert: "ملبد بالغيوم", m_brouillard: "ضباب", m_bruine: "رذاذ", m_pluie: "مطر", m_forte_pluie: "مطر غزير", m_neige: "ثلج", m_averses: "زخات", m_orage: "عاصفة رعدية",
    pc_N: "ش", pc_NE: "ش.ق", pc_E: "ق", pc_SE: "ج.ق", pc_S: "ج", pc_SO: "ج.غ", pc_O: "غ", pc_NO: "ش.غ",
    heure_lacher_exacte: "الوقت الدقيق للإطلاق", laches_maintenant: "أُطلقت الآن", vitesse_attendue: "السرعة المتوقعة", vitesse_maintenant: "السرعة لو وصلت حمامة الآن", vitesse_baisse: "تنخفض كل ثانية: الحمامة التي تصل لاحقاً تطير أبطأ.", temps_vol: "مدة الطيران", arrivee_estimee: "الوصول المتوقع", distance_restante: "المسافة المتبقية", dans: "بعد", premiers_arrivent: "قد تصل الأوائل", arrivees: "الوصول إلى الحمام", maintenant: "الآن", arrive: "وصلت!", arrivee_aide: "اختر الحمامة والمس «وصلت!» (وقت فارغ = الآن). تُحفظ سرعتها في نتائجها.", fois_premier: "الأولى في الحمام {p} مرة من {n}", aucune_arrivee: "لا يوجد وصول حتى الآن.", heure_illisible: "وقت غير مقروء. مثال: 07:15:00", tapez_heure_lacher: "اكتب أولاً الوقت الدقيق للإطلاق، أو المس «أُطلقت الآن».", vitesse_impossible: "تعذر حساب السرعة: تحقق من المسافة والأوقات.", regularite: "الانتظام", vitesse_moy: "متوسط السرعة" },
};
for (const [lg, tx0] of Object.entries(TXT_CARTE)) if (TXT[lg]) Object.assign(TXT[lg], tx0);
