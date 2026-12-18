import { autoriser, ip } from "./limites.js";
import { raisonArrivee, empreinte, estMoi, esc } from "./stats.js";
// Compteur de visites du site (anonyme, sans cookie pour les visiteurs).
// 1. Le worker ajoute un petit script aux pages HTML (ajouterSignal) : 1 seconde après l'ouverture, la page envoie
//    POST /api/vu {p: page, r: site d'origine, l: langue de la page}. La plupart des robots n'exécutent pas ce script.
// 2. visite() note le signal dans D1 (table stats_vu) avec les mêmes règles de tri que les téléchargements
//    (nom de robot, réseau de serveur, pas de langue) ; les visites de Jibril (témoin sd_moi) sont notées « moi ».
// 3. sectionVisites() affiche la partie « Visites du site » de la page /stats.

const SQL = `CREATE TABLE IF NOT EXISTS stats_vu (quand TEXT NOT NULL, jour TEXT NOT NULL, page TEXT, langue_site TEXT, source TEXT,
  pays TEXT, empreinte TEXT, type TEXT NOT NULL, raison TEXT, ua TEXT, asn INTEGER, reseau TEXT, langue TEXT)`;
let prete = false;
async function table(env) {
  if (prete) return;
  await env.CLOUD.prepare(SQL).run();
  await env.CLOUD.prepare("CREATE INDEX IF NOT EXISTS stats_vu_jour ON stats_vu(jour)").run();
  prete = true;
}

const SCRIPT = `<script>(function(){try{if(navigator.webdriver)return;var d=JSON.stringify({p:location.pathname,r:document.referrer,l:document.documentElement.lang});setTimeout(function(){try{navigator.sendBeacon?navigator.sendBeacon("/api/vu",d):fetch("/api/vu",{method:"POST",body:d,keepalive:true})}catch(e){}},1000)}catch(e){}})();</script>`;

// Ajoute le script juste avant </body> des pages HTML du site (pas l'application mobile /app/).
export function ajouterSignal(reponse, url) {
  const type = reponse.headers.get("content-type") || "";
  if (!type.includes("text/html") || reponse.status !== 200 || url.pathname.startsWith("/app")) return reponse;
  return new HTMLRewriter().on("body", { element(e) { e.append(SCRIPT, { html: true }); } }).transform(reponse);
}

// D'où vient le visiteur, d'après document.referrer
export function sourceDe(ref) {
  let h = "";
  try { h = new URL(ref).hostname.replace(/^www\./, ""); } catch (e) { return "direct"; }
  if (!h || h === "stamduif.com") return "direct";
  const regles = [[/(^|\.)google\./, "Google"], [/(^|\.)bing\.com$/, "Bing"], [/duckduckgo|ecosia|qwant|yahoo|yandex|baidu/, "Autre moteur de recherche"],
    [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "Facebook"], [/(^|\.)instagram\.com$/, "Instagram"],
    [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"], [/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"],
    [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "X (Twitter)"], [/(^|\.)buffer\.com$|^buff\.ly$/, "Buffer"]];
  for (const [re, nom] of regles) if (re.test(h)) return nom;
  return h.slice(0, 60);
}

export async function visite(request, env) {
  const vide = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  try {
    if (request.method !== "POST" || !env.CLOUD) return vide();
    // au plus 120 signaux par heure et par adresse (évite de remplir la base)
    if (!await autoriser(env, "vu", ip(request), 120, 3600000)) return vide();
    let d = {};
    try { d = JSON.parse((await request.text()).slice(0, 2000)) || {}; } catch (e) { return vide(); }
    await table(env);
    const quand = new Date().toISOString();
    const jour = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
    let type = "visite", raison = "";
    if (await estMoi(request, env)) type = "moi";
    else { raison = raisonArrivee(request); if (raison) type = "robot"; }
    const cf = request.cf || {};
    const page = String(d.p || "/").replace(/[^\w\/.\-]/g, "").slice(0, 80) || "/";
    await env.CLOUD.prepare(`INSERT INTO stats_vu (quand, jour, page, langue_site, source, pays, empreinte, type, raison, ua, asn, reseau, langue)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(quand, jour, page, String(d.l || "").slice(0, 5), sourceDe(String(d.r || "")), cf.country || "",
        await empreinte(request.headers.get("cf-connecting-ip") || "", jour), type, raison,
        (request.headers.get("user-agent") || "").slice(0, 300), cf.asn || null, String(cf.asOrganization || "").slice(0, 120),
        (request.headers.get("accept-language") || "").slice(0, 40)).run();
  } catch (e) { console.log("visite: ", e && e.message); }
  return vide();
}

const LANGUES = { fr: "Français", en: "Anglais", nl: "Néerlandais", de: "Allemand", es: "Espagnol", pt: "Portugais", it: "Italien", pl: "Polonais", zh: "Chinois", ar: "Arabe" };

// Partie « Visites du site » de /stats. inst = téléchargements d'installation réels (déjà triés), pour savoir qui a téléchargé.
export async function sectionVisites(env, inst) {
  await table(env);
  const lignes = (await env.CLOUD.prepare(
    "SELECT quand, jour, page, langue_site, source, pays, empreinte, type, raison FROM stats_vu ORDER BY quand DESC LIMIT 50000").all()).results.reverse();
  for (const l of lignes) { l.cle = l.jour + "|" + l.empreinte; l.t = Date.parse(l.quand); }
  // rafale : même appareil, 10 pages ou plus en une minute
  const parCle = {};
  for (const l of lignes) if (l.type === "visite") (parCle[l.cle] ||= []).push(l);
  for (const ls of Object.values(parCle)) for (let i = 0; i + 9 < ls.length; i++)
    if (ls[i + 9].t - ls[i].t <= 60000) for (let j = i; j <= i + 9; j++) { ls[j].type = "robot"; ls[j].raison = "rafale"; }

  const vraies = lignes.filter(l => l.type === "visite");
  const robots = lignes.filter(l => l.type === "robot").length, moi = lignes.filter(l => l.type === "moi").length;
  const pers = ls => new Set(ls.map(l => l.cle)).size;
  const telecharge = new Set(inst.map(l => l.cle));
  const visiteurs = new Set(vraies.map(l => l.cle));
  const convertis = [...visiteurs].filter(c => telecharge.has(c)).length;
  // par personne (jour|empreinte) : sa première source et sa langue de page
  const premiere = {};
  for (const l of vraies) if (!premiere[l.cle]) premiere[l.cle] = l;
  const compter = (f, max = 12) => {
    const c = {};
    for (const l of Object.values(premiere)) { const k = f(l) || "?"; c[k] = (c[k] || 0) + 1; }
    return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, max);
  };
  const pagesVues = {};
  for (const l of vraies) pagesVues[l.page] = (pagesVues[l.page] || 0) + 1;
  const topPages = Object.entries(pagesVues).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const jours = [...new Set(lignes.map(l => l.jour))].sort().reverse().slice(0, 60).map(j => {
    const d = vraies.filter(l => l.jour === j), cles = new Set(d.map(l => l.cle));
    return { j, pers: cles.size, pages: d.length, dl: [...cles].filter(c => telecharge.has(c)).length,
      rob: lignes.filter(l => l.jour === j && l.type === "robot").length };
  });
  const fr = d => d.split("-").reverse().join("/");
  const tab = (titre, entete, rangs) => `<h2>${titre}</h2><table><tr><th>${entete}</th><th>Visiteurs</th></tr>${
    rangs.map(([k, n]) => `<tr><td>${esc(k)}</td><td>${n}</td></tr>`).join("") || `<tr><td colspan="2">—</td></tr>`}</table>`;
  const debut = lignes.length ? fr(lignes[0].jour) : "aujourd'hui";

  return `<h1 style="margin-top:1.4em">Visites du site</h1>
<p class="n">Depuis le ${debut}. Robots et tes propres visites écartés.</p>
<div class="cartes">
 <div class="c"><b>${pers(vraies)}</b><span>visiteurs réels</span></div>
 <div class="c"><b>${vraies.length}</b><span>pages vues</span></div>
 <div class="c"><b>${convertis}</b><span>visiteurs qui ont téléchargé le logiciel</span></div>
 <div class="c"><b>${robots}</b><span>visites de robots écartées</span></div>
 <div class="c"><b>${moi}</b><span>tes propres visites (non comptées)</span></div>
</div>
<h2>Jour par jour</h2>
<table><tr><th>Jour</th><th>Visiteurs</th><th>Pages vues</th><th>Ont téléchargé</th><th>Robots</th></tr>
${jours.map(d => `<tr><td>${fr(d.j)}</td><td class="v">${d.pers}</td><td>${d.pages}</td><td>${d.dl}</td><td>${d.rob}</td></tr>`).join("") || `<tr><td colspan="5">Aucune visite notée pour l'instant.</td></tr>`}</table>
${tab("D'où ils viennent", "Source", compter(l => l.source === "direct" ? "Adresse tapée, favori ou lien direct" : l.source))}
${tab("Pays", "Pays", compter(l => l.pays, 15))}
${tab("Langue du site choisie", "Langue", compter(l => LANGUES[l.langue_site] || l.langue_site))}
<h2>Pages les plus vues</h2><table><tr><th>Page</th><th>Vues</th></tr>${topPages.map(([p, n]) => `<tr><td>${esc(p)}</td><td>${n}</td></tr>`).join("") || `<tr><td colspan="2">—</td></tr>`}</table>`;
}
