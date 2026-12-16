import { autoriser, ip, tropDeDemandes } from "./limites.js";
// StamDuif Cloud : synchronisation entre le logiciel (PC/Mac) et l'application mobile.
// Base D1 "stamduif-cloud" (binding CLOUD), tables comptes + enreg (voir cloud/schema.sql).
// Un compte = un colombier. Accès par « clé » : Authorization: Bearer <compte>.<secret>
// (le secret n'est jamais stocké, seulement son empreinte SHA-256).

const TABLES = new Set(["pigeons", "couples", "nichees", "bagues", "concours", "lieux", "resultats",
  "sante", "mouvements", "codes", "journal", "contacts", "profil", "photo"]);
const MAX_ENVOI = 500;      // changements reçus par requête
const MAX_RETOUR = 1000;    // changements renvoyés par requête
const MAX_TAILLE = 100000;  // octets par fiche
const MAX_FICHES = 100000;     // fiches par compte (un très grand colombier en a quelques milliers)
const MAX_OCTETS = 200000000;  // 200 Mo par compte

function json(o, status = 200) {
  return new Response(JSON.stringify(o), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function aleatoire(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function empreinte(texte) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function egal(a, b) {  // comparaison à temps constant
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function authentifier(request, env) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer ([A-Za-z0-9_-]{8,40})\.([A-Za-z0-9_-]{20,100})$/.exec(h);
  if (!m) return null;
  const c = await env.CLOUD.prepare("SELECT id, secret_hash FROM comptes WHERE id = ?").bind(m[1]).first();
  if (!c || !egal(c.secret_hash, await empreinte(m[2]))) return null;
  return c.id;
}

async function creerCompte(env) {
  const id = aleatoire(12), secret = aleatoire(32);
  await env.CLOUD.prepare("INSERT INTO comptes(id, secret_hash, cree) VALUES(?, ?, ?)")
    .bind(id, await empreinte(secret), Date.now()).run();
  return json({ ok: true, compte: id, secret, cle: `${id}.${secret}` });
}

async function synchroniser(request, env, compte) {
  let corps;
  try { corps = await request.json(); } catch (e) { return json({ ok: false, erreur: "json" }, 400); }
  const curseur = Math.max(0, parseInt(corps.curseur, 10) || 0);
  const recus = Array.isArray(corps.changements) ? corps.changements : [];
  if (recus.length > MAX_ENVOI) return json({ ok: false, erreur: "trop" }, 413);
  const valides = [];
  for (const c of recus) {
    if (!c || !TABLES.has(c.t) || typeof c.u !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(c.u)) continue;
    const m = Number(c.m);
    if (!Number.isFinite(m) || m <= 0) continue;
    const d = c.s ? null : JSON.stringify(c.d ?? {});
    if (d && d.length > MAX_TAILLE) continue;
    valides.push({ t: c.t, u: c.u, d, m: Math.floor(m), s: c.s ? 1 : 0 });
  }
  // quota par compte (protège la base contre un remplissage abusif ; les mises à jour restent possibles)
  if (valides.length) {
    const q = await env.CLOUD.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(d)), 0) AS o FROM enreg WHERE compte = ?").bind(compte).first();
    if (q && (q.n + valides.length > MAX_FICHES || q.o > MAX_OCTETS)) return json({ ok: false, erreur: "quota" }, 413);
  }
  // 1) ce qui a changé ailleurs depuis la dernière synchronisation de cet appareil
  const { results } = await env.CLOUD.prepare(
    "SELECT t, u, d, m, s, seq FROM enreg WHERE compte = ? AND seq > ? ORDER BY seq LIMIT ?")
    .bind(compte, curseur, MAX_RETOUR).all();
  // 2) enregistrer les changements reçus (la modification la plus récente gagne)
  let haut = 0;
  if (valides.length) {
    const r = await env.CLOUD.prepare("UPDATE comptes SET seq = seq + ?, vu = ? WHERE id = ? RETURNING seq")
      .bind(valides.length, Date.now(), compte).first();
    haut = r.seq;
    let seq = haut - valides.length;
    const ordre = env.CLOUD.prepare(
      `INSERT INTO enreg(compte, t, u, d, m, s, seq) VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(compte, t, u) DO UPDATE SET d = excluded.d, m = excluded.m, s = excluded.s, seq = excluded.seq
       WHERE excluded.m > enreg.m`);
    const lot = valides.map((c) => ordre.bind(compte, c.t, c.u, c.d, c.m, c.s, ++seq));
    for (let i = 0; i < lot.length; i += 100) await env.CLOUD.batch(lot.slice(i, i + 100));
  } else {
    await env.CLOUD.prepare("UPDATE comptes SET vu = ? WHERE id = ?").bind(Date.now(), compte).run();
  }
  const fini = results.length < MAX_RETOUR;
  // Le curseur n'avance que sur ce qui a été réellement lu : rien n'est sauté si un autre appareil
  // écrit en même temps. Les propres envois de l'appareil lui reviennent une fois (même date m :
  // ignorés de son côté).
  const nouveau = results.length ? results[results.length - 1].seq : curseur;
  return json({
    ok: true, curseur: nouveau, fini,
    changements: results.map((r) => ({ t: r.t, u: r.u, d: r.s ? null : JSON.parse(r.d || "{}"), m: r.m, s: r.s })),
  });
}

// ---- Code court pour relier un téléphone sans taper le long lien (valable 10 minutes, usage unique)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";  // sans 0/O, 1/I/L
const DUREE_CODE = 10 * 60 * 1000;

async function tableCodes(env) {
  await env.CLOUD.prepare(
    "CREATE TABLE IF NOT EXISTS codes_appairage(code TEXT PRIMARY KEY, compte TEXT NOT NULL, cle TEXT NOT NULL, expire INTEGER NOT NULL)").run();
}

async function creerCode(request, env, compte) {
  await tableCodes(env);
  const cle = (request.headers.get("authorization") || "").slice(7);
  const maintenant = Date.now();
  await env.CLOUD.batch([
    env.CLOUD.prepare("DELETE FROM codes_appairage WHERE expire < ? OR compte = ?").bind(maintenant, compte),
  ]);
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  const code = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join("");
  await env.CLOUD.prepare("INSERT INTO codes_appairage(code, compte, cle, expire) VALUES(?, ?, ?, ?)")
    .bind(code, compte, cle, maintenant + DUREE_CODE).run();
  return json({ ok: true, code: code.slice(0, 4) + "-" + code.slice(4), expire: maintenant + DUREE_CODE });
}

async function utiliserCode(request, env) {
  let corps;
  try { corps = await request.json(); } catch (e) { return json({ ok: false, erreur: "json" }, 400); }
  const code = String(corps.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 8) return json({ ok: false, erreur: "code" }, 400);
  await tableCodes(env);
  const r = await env.CLOUD.prepare("DELETE FROM codes_appairage WHERE code = ? AND expire >= ? RETURNING cle")
    .bind(code, Date.now()).first();
  if (!r) return json({ ok: false, erreur: "code" }, 404);
  return json({ ok: true, cle: r.cle });
}

export async function api(request, env, url) {
  if (!env.CLOUD) return json({ ok: false, erreur: "cloud indisponible" }, 503);
  if (request.method !== "POST" && request.method !== "DELETE") return json({ ok: false }, 405);
  const route = url.pathname.replace(/\/$/, "");
  try {
    if (route === "/api/compte" && request.method === "POST") {
      if (!(await autoriser(env, "compte", ip(request), 10, 3600000))) return tropDeDemandes(60);  // 10 comptes par heure et par adresse
      return await creerCompte(env);
    }
    if (route === "/api/code/utiliser") {
      if (!(await autoriser(env, "code", ip(request), 20, 600000))) return tropDeDemandes(10);  // 20 essais de code par 10 minutes
      return await utiliserCode(request, env);
    }
    const compte = await authentifier(request, env);
    if (!compte) return json({ ok: false, erreur: "cle" }, 401);
    if (route === "/api/sync") return await synchroniser(request, env, compte);
    if (route === "/api/code") return await creerCode(request, env, compte);
    if (route === "/api/etat") {
      const r = await env.CLOUD.prepare("SELECT COUNT(*) AS n FROM enreg WHERE compte = ? AND s = 0").bind(compte).first();
      return json({ ok: true, compte, fiches: r ? r.n : 0 });
    }
    if (route === "/api/cle") {  // nouvelle clé : les anciens appareils sont déconnectés
      const secret = aleatoire(32);
      await env.CLOUD.prepare("UPDATE comptes SET secret_hash = ? WHERE id = ?").bind(await empreinte(secret), compte).run();
      await tableCodes(env);
      await env.CLOUD.prepare("DELETE FROM codes_appairage WHERE compte = ?").bind(compte).run();
      return json({ ok: true, compte, secret, cle: `${compte}.${secret}` });
    }
    if (route === "/api/compte" && request.method === "DELETE") {  // effacement complet (RGPD)
      await env.CLOUD.batch([
        env.CLOUD.prepare("DELETE FROM enreg WHERE compte = ?").bind(compte),
        env.CLOUD.prepare("DELETE FROM comptes WHERE id = ?").bind(compte),
        env.CLOUD.prepare("CREATE TABLE IF NOT EXISTS codes_appairage(code TEXT PRIMARY KEY, compte TEXT NOT NULL, cle TEXT NOT NULL, expire INTEGER NOT NULL)"),
        env.CLOUD.prepare("DELETE FROM codes_appairage WHERE compte = ?").bind(compte),
      ]);
      return json({ ok: true });
    }
  } catch (e) {
    console.log("api", e && e.message);
    return json({ ok: false, erreur: "serveur" }, 500);
  }
  return json({ ok: false }, 404);
}
