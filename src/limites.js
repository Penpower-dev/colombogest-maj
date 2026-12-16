// Limites anti-abus (robots) : nombre de demandes par adresse IP sur une période.
// Stocké dans D1 (table limites) ; l'adresse IP n'est pas gardée, seulement une empreinte courte.
let tablePrete = false;

async function table(env) {
  if (tablePrete) return;
  await env.CLOUD.prepare("CREATE TABLE IF NOT EXISTS limites(cle TEXT PRIMARY KEY, n INTEGER NOT NULL, fin INTEGER NOT NULL)").run();
  tablePrete = true;
}

async function empreinte(texte) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("stamduif-limite|" + texte));
  return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function ip(request) {
  return request.headers.get("cf-connecting-ip") || "inconnue";
}

// Compte une demande ; renvoie false si la limite (max demandes par duree ms) est dépassée.
// En cas de panne de la base, on laisse passer (le site ne doit pas tomber pour ça).
export async function autoriser(env, quoi, qui, max, duree) {
  if (!env.CLOUD) return true;
  try {
    await table(env);
    const cle = `${quoi}:${await empreinte(qui)}`;
    const maintenant = Date.now();
    const r = await env.CLOUD.prepare(
      `INSERT INTO limites(cle, n, fin) VALUES(?, 1, ?)
       ON CONFLICT(cle) DO UPDATE SET
         n = CASE WHEN limites.fin < ? THEN 1 ELSE limites.n + 1 END,
         fin = CASE WHEN limites.fin < ? THEN excluded.fin ELSE limites.fin END
       RETURNING n`).bind(cle, maintenant + duree, maintenant, maintenant).first();
    if (Math.random() < 0.02) await env.CLOUD.prepare("DELETE FROM limites WHERE fin < ?").bind(maintenant).run();
    return !r || r.n <= max;
  } catch (e) {
    console.log("limites", e && e.message);
    return true;
  }
}

export function tropDeDemandes(minutes) {
  return new Response(JSON.stringify({ ok: false, erreur: "trop_de_demandes" }), {
    status: 429, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "retry-after": String(minutes * 60) } });
}

// Vrai si la limite est déjà atteinte (sans compter une demande de plus).
export async function bloque(env, quoi, qui, max) {
  if (!env.CLOUD) return false;
  try {
    await table(env);
    const r = await env.CLOUD.prepare("SELECT n FROM limites WHERE cle = ? AND fin >= ?")
      .bind(`${quoi}:${await empreinte(qui)}`, Date.now()).first();
    return !!r && r.n >= max;
  } catch (e) { return false; }
}
