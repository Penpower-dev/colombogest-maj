import { autoriser, bloque, ip } from "./limites.js";
// Statistiques de téléchargement (page privée /stats, mot de passe = secret STATS_MDP)
// Chaque téléchargement (GET) est noté dans D1 : jour, plateforme, type (installation / mise à jour / robot),
// pays, et une empreinte de l'adresse IP salée avec le jour (8 caractères) pour compter les personnes
// différentes sans garder l'adresse.
const SQL_TABLE = `CREATE TABLE IF NOT EXISTS stats_dl (
  quand TEXT NOT NULL, jour TEXT NOT NULL, plateforme TEXT NOT NULL, type TEXT NOT NULL, pays TEXT, empreinte TEXT)`;
let tablePrete = false;
async function table(env) {
  if (tablePrete) return;
  await env.CLOUD.prepare(SQL_TABLE).run();
  await env.CLOUD.prepare("CREATE INDEX IF NOT EXISTS stats_dl_jour ON stats_dl(jour)").run();
  tablePrete = true;
}

const ROBOT = /bot|crawl|spider|slurp|curl|wget|python-requests|go-http|headless|preview|monitor|scan/i;

export function typeDe(request) {
  const ua = request.headers.get("user-agent") || "";
  if (/^StamDuif\/\S+ maj/.test(ua)) return "maj";
  if (!ua || ROBOT.test(ua)) return "robot";
  return "installation";
}

async function empreinte(ip, jour) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`stamduif|${jour}|${ip}`));
  return [...new Uint8Array(d).slice(0, 4)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function noter(request, env, plateforme) {
  try {
    if (!env.CLOUD) return;
    await table(env);
    const quand = new Date().toISOString();
    const jour = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date()); // AAAA-MM-JJ, heure de Paris
    const ip = request.headers.get("cf-connecting-ip") || "";
    await env.CLOUD.prepare("INSERT INTO stats_dl (quand, jour, plateforme, type, pays, empreinte) VALUES (?,?,?,?,?,?)")
      .bind(quand, jour, plateforme, typeDe(request), (request.cf && request.cf.country) || "", await empreinte(ip, jour)).run();
  } catch (e) { console.log("stats: ", e && e.message); }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const NOMS = { windows: "Windows", mac: "Mac (puce Apple)", "mac-intel": "Mac Intel" };

function autorise(request, env) {
  const h = request.headers.get("authorization") || "";
  if (!h.startsWith("Basic ")) return false;
  let mdp = "";
  try { mdp = atob(h.slice(6)).split(":").slice(1).join(":"); } catch (e) { return false; }
  const a = new TextEncoder().encode(mdp), b = new TextEncoder().encode(env.STATS_MDP);
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function ancienCompteur(env, fichier) {
  try { const o = await env.TELECHARGEMENTS.get(fichier); return o ? parseInt(await o.text(), 10) || 0 : 0; } catch (e) { return 0; }
}

export async function pageStats(request, env) {
  const page = (corps, status = 200, extra = {}) => new Response(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Statistiques StamDuif</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f3f6fb;color:#122033}main{max-width:900px;margin:auto;padding:20px}
h1{font-size:24px;margin:.2em 0}h2{font-size:18px;margin:1.6em 0 .5em}.cartes{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.c{background:#fff;border-radius:14px;padding:14px 16px;box-shadow:0 2px 8px #0b183012}.c b{display:block;font-size:30px;color:#0b1830}.c span{color:#56657a;font-size:14px}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:14px}th,td{padding:7px 9px;text-align:right;border-bottom:1px solid #e3e9f1}
th:first-child,td:first-child{text-align:left}th{background:#0b1830;color:#fff;font-weight:600}.n{color:#56657a;font-size:14px}.v{color:#1a8f55;font-weight:700}</style></head>
<body><main>${corps}</main></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000", ...extra } });

  if (!env.STATS_MDP) return page(`<h1>Statistiques</h1><p>Page pas encore activée : ajoute le secret <b>STATS_MDP</b> (ton mot de passe) dans Cloudflare, Worker « stamduif » &gt; Paramètres &gt; Variables et secrets.</p>`, 503);
  // 10 essais de mot de passe ratés par heure et par adresse, ensuite blocage 1 heure
  if (await bloque(env, "stats", ip(request), 10)) return page(`<h1>Trop d'essais</h1><p>Réessayez dans une heure.</p>`, 429, { "retry-after": "3600" });
  if (!autorise(request, env)) {
    if (request.headers.get("authorization")) await autoriser(env, "stats", ip(request), 10, 3600000);
    return page(`<h1>Accès réservé</h1><p>Mot de passe nécessaire.</p>`, 401, { "www-authenticate": 'Basic realm="Statistiques StamDuif", charset="UTF-8"' });
  }

  await table(env);
  const db = env.CLOUD;
  const tot = (await db.prepare("SELECT plateforme, type, COUNT(*) n, COUNT(DISTINCT jour||empreinte) p FROM stats_dl GROUP BY plateforme, type").all()).results;
  const jours = (await db.prepare(`SELECT jour,
      SUM(type='installation') inst, COUNT(DISTINCT CASE WHEN type='installation' THEN empreinte END) pers,
      SUM(type='installation' AND plateforme='windows') w, SUM(type='installation' AND plateforme<>'windows') m,
      SUM(type='maj') maj, SUM(type='robot') rob
    FROM stats_dl GROUP BY jour ORDER BY jour DESC LIMIT 60`).all()).results;
  const pays = (await db.prepare("SELECT pays, COUNT(DISTINCT jour||empreinte) p FROM stats_dl WHERE type='installation' GROUP BY pays ORDER BY p DESC LIMIT 15").all()).results;
  const debut = (await db.prepare("SELECT MIN(jour) d FROM stats_dl").first()) || {};
  const personnes = ((await db.prepare("SELECT COUNT(DISTINCT jour||empreinte) p FROM stats_dl WHERE type='installation'").first()) || {}).p || 0;
  const somme = (type, champ = "n") => tot.filter(r => r.type === type).reduce((a, r) => a + r[champ], 0);
  const anciens = {
    windows: await ancienCompteur(env, "compteur_telechargements.txt"),
    mac: await ancienCompteur(env, "compteur_telechargements_dl_mac.txt"),
    "mac-intel": await ancienCompteur(env, "compteur_telechargements_dl_mac_intel.txt"),
  };
  const parPlateforme = Object.keys(NOMS).map(p => {
    const r = tot.find(x => x.plateforme === p && x.type === "installation");
    return `<tr><td>${NOMS[p]}</td><td class="v">${r ? r.p : 0}</td><td>${r ? r.n : 0}</td><td>${anciens[p]}</td></tr>`;
  }).join("");
  const fr = d => d ? d.split("-").reverse().join("/") : "";
  return page(`<h1>Statistiques de téléchargement</h1>
<p class="n">Détail depuis le ${fr(debut.d) || "aujourd'hui"}.</p>
<div class="cartes">
 <div class="c"><b>${personnes}</b><span>personnes ont téléchargé le logiciel</span></div>
 <div class="c"><b>${somme("installation")}</b><span>téléchargements d'installation</span></div>
 <div class="c"><b>${somme("maj")}</b><span>mises à jour faites depuis le logiciel</span></div>
 <div class="c"><b>${somme("robot")}</b><span>robots (non comptés)</span></div>
</div>
<h2>Par système</h2>
<table><tr><th>Système</th><th>Personnes</th><th>Téléchargements</th><th>Ancien compteur*</th></tr>${parPlateforme}</table>
<p class="n">* Ancien compteur depuis le 13/12/2026 : il mélange installations, mises à jour, robots et nos propres tests.</p>
<h2>Jour par jour</h2>
<table><tr><th>Jour</th><th>Personnes</th><th>Installations</th><th>dont Windows</th><th>dont Mac</th><th>Mises à jour</th><th>Robots</th></tr>
${jours.map(j => `<tr><td>${fr(j.jour)}</td><td class="v">${j.pers}</td><td>${j.inst}</td><td>${j.w}</td><td>${j.m}</td><td>${j.maj}</td><td>${j.rob}</td></tr>`).join("") || `<tr><td colspan="7">Aucun téléchargement pour l'instant.</td></tr>`}</table>
<h2>Pays (personnes)</h2>
<table><tr><th>Pays</th><th>Personnes</th></tr>${pays.map(p => `<tr><td>${esc(p.pays || "?")}</td><td>${p.p}</td></tr>`).join("") || `<tr><td colspan="2">—</td></tr>`}</table>
<p class="n">« Personnes » = appareils différents par jour (adresse IP rendue anonyme). Les mises à jour en 1 clic du logiciel sont reconnues et mises à part.</p>`);
}
