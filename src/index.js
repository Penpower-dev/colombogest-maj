// StamDuif : site statique + téléchargement de l'installateur.
// Source 1 : morceaux dans les fichiers du site (dl/manifest.json), publiés avec git.
// Source 2 (secours) : fichier StamDuif-Installation.exe dans R2.
const FICHIER = "StamDuif-Installation.exe";

async function compter(env) {
  // compteur simple stocké dans R2 : compteur_telechargements.txt
  try {
    const o = await env.TELECHARGEMENTS.get("compteur_telechargements.txt");
    const n = (o ? parseInt(await o.text(), 10) || 0 : 0) + 1;
    await env.TELECHARGEMENTS.put("compteur_telechargements.txt", String(n), { httpMetadata: { contentType: "text/plain" } });
  } catch (e) {}
}

function entetes(taille) {
  const h = new Headers();
  h.set("content-type", "application/octet-stream");
  h.set("content-disposition", `attachment; filename="${FICHIER}"`);
  h.set("content-length", String(taille));
  h.set("cache-control", "no-cache");
  return h;
}

async function depuisMorceaux(request, env, ctx) {
  const r = await env.ASSETS.fetch(new URL("/dl/manifest.json", request.url));
  if (!r.ok) return null;
  const m = await r.json();
  if (!m.parts || !m.parts.length) return null;
  if (request.method === "HEAD") return new Response(null, { headers: entetes(m.taille) });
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
  return new Response(readable, { headers: entetes(m.taille) });
}

async function depuisR2(env) {
  const obj = await env.TELECHARGEMENTS.get(FICHIER);
  if (!obj) return null;
  const h = entetes(obj.size);
  return new Response(obj.body, { headers: h });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/telecharger" || url.pathname === "/telecharger/") {
      if (request.method === "GET") ctx.waitUntil(compter(env));
      let rep = null;
      try { rep = await depuisMorceaux(request, env, ctx); } catch (e) { rep = null; }
      if (!rep) rep = await depuisR2(env);
      if (!rep) return new Response("Téléchargement bientôt disponible.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      return rep;
    }
    return env.ASSETS.fetch(request);
  },
};
