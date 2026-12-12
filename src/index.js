// StamDuif : site statique + téléchargement de l'installateur depuis R2
const FICHIER = "StamDuif-Installation.exe";
async function compter(env) {
  // compteur simple stocké dans R2 : compteur_telechargements.txt
  try {
    const o = await env.TELECHARGEMENTS.get("compteur_telechargements.txt");
    const n = (o ? parseInt(await o.text(), 10) || 0 : 0) + 1;
    await env.TELECHARGEMENTS.put("compteur_telechargements.txt", String(n), { httpMetadata: { contentType: "text/plain" } });
  } catch (e) {}
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/telecharger" || url.pathname === "/telecharger/") {
      const obj = await env.TELECHARGEMENTS.get(FICHIER);
      if (!obj) return new Response("Téléchargement bientôt disponible.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      if (request.method === "GET") ctx.waitUntil(compter(env));
      const h = new Headers();
      obj.writeHttpMetadata(h);
      h.set("content-type", "application/octet-stream");
      h.set("content-disposition", `attachment; filename="${FICHIER}"`);
      h.set("content-length", String(obj.size));
      h.set("cache-control", "no-cache");
      return new Response(obj.body, { headers: h });
    }
    return env.ASSETS.fetch(request);
  },
};
