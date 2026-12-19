import { api, adminClients } from "./cloud.js";
import { noter, pageStats } from "./stats.js";
import { visite, ajouterSignal } from "./visites.js";
import { autoriser, ip, tropDeDemandes } from "./limites.js";
// StamDuif : site statique + téléchargement de l'installateur.
// Source 1 : morceaux dans les fichiers du site (dl/manifest.json), publiés avec git.
// Source 2 (secours) : fichier StamDuif-Installation.exe dans R2.
const FICHIER = "StamDuif-Installation.exe";

async function compter(env, fichier = "compteur_telechargements.txt") {
  // compteur simple stocké dans R2
  try {
    const o = await env.TELECHARGEMENTS.get(fichier);
    const n = (o ? parseInt(await o.text(), 10) || 0 : 0) + 1;
    await env.TELECHARGEMENTS.put(fichier, String(n), { httpMetadata: { contentType: "text/plain" } });
  } catch (e) {}
}

function entetes(taille, nom = FICHIER) {
  const h = new Headers();
  h.set("content-type", "application/octet-stream");
  h.set("content-disposition", `attachment; filename="${nom}"`);
  h.set("content-length", String(taille));
  h.set("cache-control", "no-cache");
  return h;
}

async function depuisMorceaux(request, env, ctx, manifeste = "/dl/manifest.json") {
  const r = await env.ASSETS.fetch(new URL(manifeste, request.url));
  if (!r.ok) return null;
  const m = await r.json();
  if (!m.parts || !m.parts.length) return null;
  const nom = m.nom || FICHIER;
  if (request.method === "HEAD") return new Response(null, { headers: entetes(m.taille, nom) });
  const { readable, writable } = new FixedLengthStream(m.taille);
  ctx.waitUntil((async () => {
    try {
      for (let i = 0; i < m.parts.length; i++) {
        const p = await env.ASSETS.fetch(new URL(m.parts[i], request.url));
        if (!p.ok || !p.body) throw new Error("morceau manquant " + m.parts[i]);
        await p.body.pipeTo(writable, { preventClose: i < m.parts.length - 1 });
      }
    } catch (e) { try { await writable.abort(e); } catch (_) {} }
  })());
  return new Response(readable, { headers: entetes(m.taille, nom) });
}

async function depuisR2(env) {
  const obj = await env.TELECHARGEMENTS.get(FICHIER);
  if (!obj) return null;
  const h = entetes(obj.size);
  return new Response(obj.body, { headers: h });
}

// Formulaire de contact : POST /contact {nom, mail, msg, site(piège), langue}
// 1. copie gardée dans R2 (contact/...json) pour ne jamais perdre un message
// 2. e-mail envoyé à l'adresse du secret CONTACT_DEST (adresse vérifiée dans Email Routing)
function json(o, status = 200) {
  return new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

async function contact(request, env) {
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false }, 400); }
  const nom = String(d.nom || "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200);  // une seule ligne (sujet de l'e-mail)
  const mail = String(d.mail || "").replace(/[\r\n\t]+/g, "").trim().slice(0, 200);
  const msg = String(d.msg || "").trim().slice(0, 10000);
  const langue = String(d.langue || "").slice(0, 5);
  if (d.site) return json({ ok: true });                       // robot (champ caché rempli)
  if (!nom || !msg || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(mail)) return json({ ok: false }, 400);
  // anti-spam : 5 messages par heure et par adresse, 60 par heure pour tout le site
  if (!(await autoriser(env, "contact", ip(request), 5, 3600000))) return tropDeDemandes(60);
  if (!(await autoriser(env, "contact", "tout-le-site", 60, 3600000))) return tropDeDemandes(60);
  const quand = new Date().toISOString();
  let garde = false, envoye = false;
  try {
    await env.TELECHARGEMENTS.put(`contact/${quand.replace(/[:.]/g, "-")}_${crypto.randomUUID().slice(0, 8)}.json`,
      JSON.stringify({ quand, nom, mail, msg, langue, pays: request.cf && request.cf.country }, null, 1),
      { httpMetadata: { contentType: "application/json" } });
    garde = true;
  } catch (e) {}
  if (env.EMAIL && env.CONTACT_DEST) {
    try {
      await env.EMAIL.send({
        from: { email: "formulaire@stamduif.com", name: "Site StamDuif" },
        to: env.CONTACT_DEST,
        replyTo: { email: mail, name: nom },
        subject: `StamDuif - message de ${nom}`,
        text: `${msg}\n\n---\nNom : ${nom}\nE-mail : ${mail}\nLangue du site : ${langue}\nDate : ${quand}\n\nRépondez simplement à cet e-mail pour écrire au client.`,
      });
      envoye = true;
    } catch (e) { console.log("contact: envoi impossible", e && e.message); }
  }
  if (!garde && !envoye) return json({ ok: false }, 500);
  return json({ ok: true });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // www.stamduif.com -> stamduif.com (une seule adresse pour Google)
    if (url.hostname === "www.stamduif.com") {
      url.hostname = "stamduif.com";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === "/telecharger" || url.pathname === "/telecharger/") {
      if (request.method === "GET") { ctx.waitUntil(compter(env)); ctx.waitUntil(noter(request, env, "windows")); }
      let rep = null;
      try { rep = await depuisMorceaux(request, env, ctx); } catch (e) { rep = null; }
      if (!rep) rep = await depuisR2(env);
      if (!rep) return new Response("Téléchargement bientôt disponible.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      return rep;
    }
    const MAC = { "/telecharger-mac": "dl-mac", "/telecharger-mac-intel": "dl-mac-intel" };
    const chemin = url.pathname.replace(/\/$/, "");
    if (MAC[chemin]) {
      // version Mac : puces Apple (dl-mac/) ou Intel (dl-mac-intel/), en morceaux
      if (request.method === "GET") { ctx.waitUntil(compter(env, `compteur_telechargements_${MAC[chemin].replace(/-/g, "_")}.txt`)); ctx.waitUntil(noter(request, env, MAC[chemin] === "dl-mac" ? "mac" : "mac-intel")); }
      let rep = null;
      try { rep = await depuisMorceaux(request, env, ctx, `/${MAC[chemin]}/manifest.json`); } catch (e) { rep = null; }
      return rep || new Response("Version Mac bientôt disponible.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (chemin === "/stats") return pageStats(request, env);
    if (chemin === "/api/vu") return visite(request, env);
    if (chemin === "/api/admin/clients") return adminClients(request, env);
    if (url.pathname.startsWith("/api/")) return api(request, env, url);
    if (url.pathname === "/contact") {
      if (request.method !== "POST") return json({ ok: false }, 405);
      return contact(request, env);
    }
    return ajouterSignal(await env.ASSETS.fetch(request), url);
  },
};
