import { autoriser, bloque, ip } from "./limites.js";
import { sectionVisites } from "./visites.js";
// Statistiques de téléchargement (page privée /stats, mot de passe = secret STATS_MDP)
// Chaque téléchargement (GET) est noté dans D1 : jour, plateforme, type, pays, une empreinte de l'adresse IP
// salée avec le jour (8 caractères, l'adresse n'est jamais gardée), et depuis le 17/12/2026 :
// navigateur (user-agent), réseau (numéro AS + société, donné par Cloudflare), page d'origine, langue.
// Types notés à l'arrivée : installation / maj (mise à jour 1 clic du logiciel) / robot / moi (appareil de Jibril).
// D'autres robots sont repérés à l'affichage (règles « plusieurs systèmes », « rafale », « vague »), ce qui
// corrige aussi les téléchargements notés avant ces règles.
const SQL_TABLE = `CREATE TABLE IF NOT EXISTS stats_dl (
  quand TEXT NOT NULL, jour TEXT NOT NULL, plateforme TEXT NOT NULL, type TEXT NOT NULL, pays TEXT, empreinte TEXT)`;
const COLONNES = ["ua TEXT", "asn INTEGER", "reseau TEXT", "origine TEXT", "langue TEXT", "raison TEXT"];
let tablePrete = false;
async function table(env) {
  if (tablePrete) return;
  await env.CLOUD.prepare(SQL_TABLE).run();
  await env.CLOUD.prepare("CREATE INDEX IF NOT EXISTS stats_dl_jour ON stats_dl(jour)").run();
  const { results } = await env.CLOUD.prepare("PRAGMA table_info(stats_dl)").all();
  const deja = new Set(results.map(c => c.name));
  for (const c of COLONNES) if (!deja.has(c.split(" ")[0])) await env.CLOUD.prepare(`ALTER TABLE stats_dl ADD COLUMN ${c}`).run();
  tablePrete = true;
}

const ROBOT = /bot|crawl|spider|slurp|curl|wget|python|go-http|java\/|okhttp|axios|node-fetch|libwww|headless|phantom|preview|monitor|scan|check|fetch|http-client|virustotal|defender|safebrowsing/i;
// Sociétés d'hébergement / de serveurs : un vrai colombophile télécharge depuis sa box ou son téléphone, pas depuis un serveur.
// Akamai, Cloudflare et Fastly sont exclus : ils servent aussi au « relais privé » d'Apple (vrais utilisateurs iPhone/Mac).
const SERVEUR = /amazon|aws|google(?! fiber)|microsoft|azure|digitalocean|ovh|hetzner|linode|vultr|choopa|oracle|alibaba|tencent|huawei cloud|leaseweb|contabo|scaleway|online s\.?a\.?s|ionos|1&1|hostinger|godaddy|rackspace|softlayer|ibm|zscaler|cdn77|datacamp|g-core|gcore|m247|hivelocity|quadranet|psychz|colocrossing|servers\.com|equinix|packet|hostwinds|kamatera|netcup|strato|hosting|datacenter|data center|server|anthropic|openai|facebook|meta platforms|yandex|baidu|bytedance|censys|shodan|internet measurement|palo alto|fortinet|trend micro|kaspersky|sophos|bitdefender|eset|avast|mcafee|norton|gen digital|cisco/i;

export function typeDe(request) {
  const ua = request.headers.get("user-agent") || "";
  if (/^StamDuif\/\S+ maj/.test(ua)) return "maj";
  if (!ua || ROBOT.test(ua)) return "robot";
  return "installation";
}

export function raisonArrivee(request) {
  const ua = request.headers.get("user-agent") || "";
  if (!ua || ROBOT.test(ua)) return "nom";
  const org = (request.cf && request.cf.asOrganization) || "";
  if (org && SERVEUR.test(org)) return "serveur";
  if (!request.headers.get("accept-language")) return "sans_langue"; // tous les vrais navigateurs l'envoient
  return "";
}

async function sha(texte, n) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(d).slice(0, n)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const empreinte = (ip, jour) => sha(`stamduif|${jour}|${ip}`, 4);
// Témoin « c'est moi » : posé quand Jibril ouvre /stats avec le bon mot de passe ; ne peut pas être deviné sans le mot de passe.
const jetonMoi = env => sha(`stamduif-moi|${env.STATS_MDP}`, 12);
export async function estMoi(request, env) {
  if (!env.STATS_MDP) return false;
  const m = /(?:^|;\s*)sd_moi=([0-9a-f]{24})/.exec(request.headers.get("cookie") || "");
  return !!m && m[1] === await jetonMoi(env);
}

function origineDe(request) {
  try {
    const u = new URL(request.headers.get("referer") || "");
    return (u.hostname + u.pathname).slice(0, 120);
  } catch (e) { return ""; }
}

export async function noter(request, env, plateforme) {
  try {
    if (!env.CLOUD) return;
    await table(env);
    const quand = new Date().toISOString();
    const jour = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date()); // AAAA-MM-JJ, heure de Paris
    const adresse = request.headers.get("cf-connecting-ip") || "";
    let type = typeDe(request), raison = "";
    if (type === "installation") {
      if (await estMoi(request, env)) type = "moi";
      else { raison = raisonArrivee(request); if (raison) type = "robot"; }
    } else if (type === "robot") raison = "nom";
    const cf = request.cf || {};
    await env.CLOUD.prepare(`INSERT INTO stats_dl (quand, jour, plateforme, type, pays, empreinte, ua, asn, reseau, origine, langue, raison)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(quand, jour, plateforme, type, cf.country || "", await empreinte(adresse, jour),
        (request.headers.get("user-agent") || "").slice(0, 300), cf.asn || null, String(cf.asOrganization || "").slice(0, 120),
        origineDe(request), (request.headers.get("accept-language") || "").slice(0, 40), raison).run();
  } catch (e) { console.log("stats: ", e && e.message); }
}

// Règles appliquées à l'affichage, sur tout l'historique. lignes = triées par heure.
// Chaque ligne reçoit cat (installation / maj / robot / moi) et raison.
export function classer(lignes) {
  for (const l of lignes) {
    l.t = Date.parse(l.quand);
    l.cle = l.jour + "|" + l.empreinte;
    l.cat = l.type;
    l.raison = l.raison || (l.type === "robot" ? "nom" : "");
  }
  const inst = lignes.filter(l => l.cat === "installation");
  const robot = (l, r) => { if (l.cat === "installation") { l.cat = "robot"; l.raison = r; } };
  for (let i = 0; i < inst.length; i++) {
    const a = inst[i];
    const memes = [], autres = new Set([a.cle]), proches = [a];
    for (let j = 0; j < inst.length; j++) {
      const b = inst[j];
      if (i === j || Math.abs(b.t - a.t) > 120000) continue;
      if (b.cle === a.cle && Math.abs(b.t - a.t) <= 60000) memes.push(b);
      if (b.cle !== a.cle) { autres.add(b.cle); proches.push(b); }
    }
    // même appareil, plusieurs systèmes en moins d'une minute : un humain n'en choisit qu'un
    if (memes.some(b => b.plateforme !== a.plateforme)) a.raisonTmp = "tous_liens";
    // même appareil, 3 téléchargements ou plus en une minute
    else if (memes.length >= 2) a.raisonTmp = "rafale";
    // 4 appareils différents ou plus en 2 minutes, ou 2 appareils à moins de 5 secondes : analyse automatique répartie
    else if (autres.size >= 4 || proches.some(b => b !== a && Math.abs(b.t - a.t) <= 5000)) a.raisonTmp = "vague";
  }
  for (const l of inst) if (l.raisonTmp) { robot(l, l.raisonTmp); delete l.raisonTmp; }
  return lignes;
}

export const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const NOMS = { windows: "Windows", mac: "Mac (puce Apple)", "mac-intel": "Mac Intel" };
const RAISONS = {
  nom: "Se présente comme un robot",
  serveur: "Vient d'un serveur (hébergeur, antivirus…)",
  sans_langue: "Pas de langue de navigateur",
  tous_liens: "A pris plusieurs systèmes en quelques secondes",
  rafale: "Rafale de téléchargements du même appareil",
  vague: "Vague d'appareils en même temps (analyse automatique)",
};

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
th:first-child,td:first-child{text-align:left}th{background:#0b1830;color:#fff;font-weight:600}.n{color:#56657a;font-size:14px}.v{color:#1a8f55;font-weight:700}
.ok{background:#e6f6ee;color:#14663d;border-radius:10px;padding:8px 12px;font-size:14px}</style></head>
<body><main>${corps}</main></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000", ...extra } });

  if (!env.STATS_MDP) return page(`<h1>Statistiques</h1><p>Page pas encore activée : ajoute le secret <b>STATS_MDP</b> (ton mot de passe) dans Cloudflare, Worker « stamduif » &gt; Paramètres &gt; Variables et secrets.</p>`, 503);
  // 10 essais de mot de passe ratés par heure et par adresse, ensuite blocage 1 heure
  if (await bloque(env, "stats", ip(request), 10)) return page(`<h1>Trop d'essais</h1><p>Réessayez dans une heure.</p>`, 429, { "retry-after": "3600" });
  if (!autorise(request, env)) {
    if (request.headers.get("authorization")) await autoriser(env, "stats", ip(request), 10, 3600000);
    return page(`<h1>Accès réservé</h1><p>Mot de passe nécessaire.</p>`, 401, { "www-authenticate": 'Basic realm="Statistiques StamDuif", charset="UTF-8"' });
  }

  await table(env);
  const lignes = classer((await env.CLOUD.prepare(
    "SELECT quand, jour, plateforme, type, pays, empreinte, raison FROM stats_dl ORDER BY quand DESC LIMIT 20000").all()).results.reverse());
  const pers = ls => new Set(ls.map(l => l.cle)).size;
  const de = cat => lignes.filter(l => l.cat === cat);
  const inst = de("installation"), robots = de("robot"), maj = de("maj"), moi = de("moi");

  const anciens = {
    windows: await ancienCompteur(env, "compteur_telechargements.txt"),
    mac: await ancienCompteur(env, "compteur_telechargements_dl_mac.txt"),
    "mac-intel": await ancienCompteur(env, "compteur_telechargements_dl_mac_intel.txt"),
  };
  const parPlateforme = Object.keys(NOMS).map(p => {
    const r = inst.filter(l => l.plateforme === p);
    return `<tr><td>${NOMS[p]}</td><td class="v">${pers(r)}</td><td>${r.length}</td><td>${anciens[p]}</td></tr>`;
  }).join("");

  const jours = [...new Set(lignes.map(l => l.jour))].sort().reverse().slice(0, 60).map(j => {
    const d = lignes.filter(l => l.jour === j), i = d.filter(l => l.cat === "installation");
    return { jour: j, pers: pers(i), inst: i.length, w: i.filter(l => l.plateforme === "windows").length,
      m: i.filter(l => l.plateforme !== "windows").length, maj: d.filter(l => l.cat === "maj").length,
      rob: d.filter(l => l.cat === "robot").length, moi: d.filter(l => l.cat === "moi").length };
  });
  const comptePays = {};
  for (const l of inst) (comptePays[l.pays || "?"] ||= new Set()).add(l.cle);
  const pays = Object.entries(comptePays).map(([p, s]) => [p, s.size]).sort((a, b) => b[1] - a[1]).slice(0, 15);
  const parRaison = Object.keys(RAISONS).map(r => [r, robots.filter(l => l.raison === r).length]).filter(x => x[1]);

  const fr = d => d ? d.split("-").reverse().join("/") : "";
  const debut = lignes.length ? lignes[0].jour : "";
  const jeton = await jetonMoi(env);
  const dejaMoi = await estMoi(request, env);
  const visites = await sectionVisites(env, inst);
  return page(`<h1>Statistiques de téléchargement</h1>
<p class="n">Détail depuis le ${fr(debut) || "aujourd'hui"}.</p>
<p class="ok">${dejaMoi ? "Cet appareil est reconnu comme le tien : tes téléchargements ne sont pas comptés." : "Cet appareil est maintenant reconnu comme le tien : tes téléchargements ne seront plus comptés."}</p>
<div class="cartes">
 <div class="c"><b>${pers(inst)}</b><span>personnes réelles ont téléchargé le logiciel</span></div>
 <div class="c"><b>${inst.length}</b><span>téléchargements d'installation</span></div>
 <div class="c"><b>${maj.length}</b><span>mises à jour faites depuis le logiciel</span></div>
 <div class="c"><b>${robots.length}</b><span>robots écartés</span></div>
 <div class="c"><b>${moi.length}</b><span>tes propres téléchargements (non comptés)</span></div>
</div>
<h2>Par système</h2>
<table><tr><th>Système</th><th>Personnes</th><th>Téléchargements</th><th>Ancien compteur*</th></tr>${parPlateforme}</table>
<p class="n">* Ancien compteur depuis le 13/12/2026 : il mélange installations, mises à jour, robots et nos propres tests.</p>
<h2>Jour par jour</h2>
<table><tr><th>Jour</th><th>Personnes</th><th>Installations</th><th>dont Windows</th><th>dont Mac</th><th>Mises à jour</th><th>Robots</th><th>Toi</th></tr>
${jours.map(j => `<tr><td>${fr(j.jour)}</td><td class="v">${j.pers}</td><td>${j.inst}</td><td>${j.w}</td><td>${j.m}</td><td>${j.maj}</td><td>${j.rob}</td><td>${j.moi}</td></tr>`).join("") || `<tr><td colspan="8">Aucun téléchargement pour l'instant.</td></tr>`}</table>
<h2>Pays (personnes réelles)</h2>
<table><tr><th>Pays</th><th>Personnes</th></tr>${pays.map(([p, n]) => `<tr><td>${esc(p)}</td><td>${n}</td></tr>`).join("") || `<tr><td colspan="2">—</td></tr>`}</table>
<h2>Robots écartés : pourquoi</h2>
<table><tr><th>Raison</th><th>Téléchargements</th></tr>${parRaison.map(([r, n]) => `<tr><td>${RAISONS[r]}</td><td>${n}</td></tr>`).join("") || `<tr><td colspan="2">—</td></tr>`}</table>
${visites}
<p class="n">« Personnes » = appareils différents par jour (adresse IP rendue anonyme). Les mises à jour en 1 clic du logiciel sont reconnues et mises à part.
Ouvre cette page une fois sur chacun de tes appareils (téléphone, PC) pour que tes propres téléchargements ne soient pas comptés.</p>`,
    200, { "set-cookie": `sd_moi=${jeton}; Path=/; Max-Age=63072000; Secure; HttpOnly; SameSite=Lax` });
}
