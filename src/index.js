// StamDuif : site statique + téléchargement de l'installateur depuis R2
const FICHIER = "StamDuif-Installation.exe";
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/telecharger" || url.pathname === "/telecharger/") {
      const obj = await env.TELECHARGEMENTS.get(FICHIER);
      if (!obj) return new Response("Téléchargement bientôt disponible.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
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
