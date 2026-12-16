// Coefficient de consanguinité de Wright (même calcul que colombo/consanguinite.py).
"use strict";
const CONSANG = (() => {
const MAX_GEN = 12;

function calcul(pigeons) {
  const par = (id) => { const p = pigeons.get(id); return p ? [p.d.pere_id || null, p.d.mere_id || null] : [null, null]; };
  const prof = new Map();
  function profondeur(x, pile = new Set()) {
    if (!x || !pigeons.has(x)) return 0;
    if (prof.has(x)) return prof.get(x);
    if (pile.has(x)) return 0;
    pile.add(x);
    const [p, m] = par(x);
    const v = 1 + Math.max(profondeur(p, pile), profondeur(m, pile));
    pile.delete(x);
    prof.set(x, v);
    return v;
  }
  const mf = new Map(), mp = new Map();
  function F(x, n = 0) {
    if (!x || n > MAX_GEN) return 0;
    if (mf.has(x)) return mf.get(x);
    const [p, m] = par(x);
    const v = p && m ? parente(p, m, n + 1) : 0;
    mf.set(x, v);
    return v;
  }
  function parente(a, b, n = 0) {
    if (!a || !b || n > MAX_GEN) return 0;
    if (a === b) return 0.5 * (1 + F(a, n));
    const k = a < b ? a + "|" + b : b + "|" + a;
    if (mp.has(k)) return mp.get(k);
    if (profondeur(a) < profondeur(b)) [a, b] = [b, a];
    const [p, m] = par(a);
    const v = 0.5 * (parente(p, b, n + 1) + parente(m, b, n + 1));
    mp.set(k, v);
    return v;
  }
  function chemins(x, gmax) {
    // {ancêtre: [chemins]} ; un chemin = pigeons de x (inclus) jusqu'à l'ancêtre (inclus)
    const res = new Map();
    (function monter(y, ch) {
      if (!y || ch.length > gmax || ch.includes(y)) return;
      const c = ch.concat([y]);
      if (!res.has(y)) res.set(y, []);
      res.get(y).push(c);
      const [p, m] = par(y);
      monter(p, c); monter(m, c);
    })(x, []);
    return res;
  }
  function ancetresCommuns(a, b, gmax = 7) {
    if (!a || !b) return [];
    const cp = chemins(a, gmax), cm = chemins(b, gmax), parts = new Map();
    for (const [x, l1] of cp) {
      const l2 = cm.get(x);
      if (!l2) continue;
      for (const c1 of l1) for (const c2 of l2) {
        const s1 = new Set(c1.slice(0, -1));
        if (c2.slice(0, -1).some((y) => s1.has(y))) continue;
        const n = c1.length - 1 + c2.length - 1;
        parts.set(x, (parts.get(x) || 0) + Math.pow(0.5, n + 1) * (1 + F(x)));
      }
    }
    return [...parts.entries()].filter(([, v]) => v > 0).map(([x, v]) => [x, v * 100]).sort((p, q) => q[1] - p[1]);
  }
  return {
    couple: (m, f) => (m && f ? parente(m, f) * 100 : 0),
    pigeon: (x) => F(x) * 100,
    ancetresCommuns,
  };
}

function niveau(t) { return t < 6.25 ? "faible" : t < 12.5 ? "surveiller" : "eleve"; }
const COULEURS = { faible: "#1a8f55", surveiller: "#d98a00", eleve: "#c62828" };
function texte(t, langue = "fr") {
  return t.toLocaleString(langue === "ar" ? "en" : langue, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " %";
}
return { calcul, niveau, COULEURS, texte };
})();
