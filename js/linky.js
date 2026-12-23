/* Récupération automatique de la consommation du Linky.
   Conso API refuse les appels venant d'une page web : l'appli passe par un petit script Google
   (outils/linky-script.gs) qui transmet la demande. Le token reste dans tes données (appareil + Drive privé). */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* Une seule demande par jour (demande de Conso API), après 8 h, partagée entre vos appareils via le fichier de données.
   Renvoie true si de nouvelles journées ont été ajoutées. */
export async function linkySync(db, force = false) {
  const L = db.linky; if (!L || !L.url || !L.token) return false;
  const now = new Date(), today = ymd(now);
  if (!force && (L.lastTry === today || now.getHours() < 8)) return false;
  const days = Object.keys(L.days || {}).sort();
  const startD = days.length ? (() => { const [y, m, d] = days[days.length - 1].split('-').map(Number); return new Date(y, m - 1, d + 1); })() : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 364);
  const start = ymd(startD);
  if (start >= today) { L.lastTry = today; L.error = ''; return courbeSync(L, now); }
  L.lastTry = today;
  let j;
  try { const r = await fetch(`${L.url}?token=${encodeURIComponent(L.token)}&dateDebut=${start}&dateFin=${today}`); j = await r.json(); }
  catch (e) { L.error = "Le script Google n'a pas répondu. Vérifie son adresse, et qu'il est bien déployé avec l'accès « Tout le monde »."; L.lastTry = ''; return false; }
  if (j.erreur === 'token') { L.error = 'Token absent ou illisible : recopie-le en entier depuis conso.boris.sh.'; return false; }
  if (j.erreur) { L.error = 'Demande refusée par le script (' + j.erreur + ').'; return false; }
  if (j.status === 401 || j.status === 403) { L.error = "Token refusé ou expiré : refais l'autorisation sur conso.boris.sh et colle le nouveau token ici."; return false; }
  if (j.status === 429) { L.error = 'Trop de demandes pour le moment, nouvel essai demain.'; return false; }
  if (j.status !== 200 || !j.data) { L.error = `Conso API a répondu une erreur (${j.status}). Nouvel essai demain.`; return false; }
  const pts = (j.data.grandeur || []).flatMap(g => g.points || []);
  L.days = L.days || {};
  let added = 0;
  for (const p of pts) { const d = String(p.d).slice(0, 10), v = Number(p.v); if (d && !isNaN(v)) { if (L.days[d] == null) added++; L.days[d] = Math.round(v) / 1000; } }
  L.error = ''; L.lastOk = today;
  const cAdded = await courbeSync(L, now);
  return added > 0 || cAdded;
}

/* Courbe de charge : la conso par demi-heure des 7 derniers jours, pour la « journée type ».
   Il faut que l'enregistrement de la courbe soit activé dans l'espace client Enedis. On garde 14 jours au plus. */
async function courbeSync(L, now) {
  const fin = ymd(now), debut = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7));
  let j;
  try { const r = await fetch(`${L.url}?type=courbe&token=${encodeURIComponent(L.token)}&dateDebut=${debut}&dateFin=${fin}`); j = await r.json(); }
  catch (e) { L.curveError = 'reseau'; return false; }
  if (j.erreur === 'type') { L.curveError = 'script'; return false; }
  if (j.erreur || j.status !== 200 || !j.data) { L.curveError = j.status === 404 || j.status === 400 ? 'enedis' : 'erreur'; return false; }
  const jours = parseCourbe(j.data);
  if (jours === 'jour') { L.curveError = 'script'; return false; }
  const ks = Object.keys(jours);
  if (!ks.length) { L.curveError = 'enedis'; return false; }
  L.curve = Object.assign(L.curve || {}, jours);
  for (const k of Object.keys(L.curve).sort().slice(0, -14)) delete L.curve[k];
  L.curveError = '';
  return true;
}

/* Transforme la réponse en { 'AAAA-MM-JJ': [48 puissances moyennes en kW] }.
   Chaque point est daté de la fin de sa période (convention Enedis), en W (puissance moyenne) sauf si l'unité dit Wh. */
export function parseCourbe(data) {
  const gs = data.grandeur || [], pts = [];
  for (const g of gs) for (const p of g.points || []) pts.push({ d: p.d, v: Number(p.v), u: String(g.unite || g.unit || 'W') });
  if (!pts.length && data.meter_reading?.interval_reading) for (const p of data.meter_reading.interval_reading) pts.push({ d: p.date, v: Number(p.value), u: data.meter_reading.reading_type?.unit || 'W' });
  if (!pts.length) return {};
  if (pts.every(p => String(p.d).length <= 10)) return 'jour'; // ancien script : il a renvoyé les totaux du jour
  const t = pts.map(p => new Date(String(p.d).replace(' ', 'T'))).map(d => d.getTime());
  const steps = t.slice(1).map((x, i) => x - t[i]).filter(x => x > 0).sort((a, b) => a - b);
  const pas = steps.length ? steps[Math.floor(steps.length / 2)] : 18e5; // durée d'une période (souvent 30 min)
  if (pas >= 864e5) return 'jour';
  const acc = {};
  pts.forEach((p, i) => {
    if (isNaN(t[i]) || isNaN(p.v)) return;
    const debut = new Date(t[i] - pas), jour = ymd(debut), slot = Math.floor((debut.getHours() * 60 + debut.getMinutes()) / 30);
    const kw = /wh/i.test(p.u) ? p.v / 1000 / (pas / 36e5) : p.v / 1000;
    const a = acc[jour] || (acc[jour] = Array.from({ length: 48 }, () => [0, 0]));
    a[slot][0] += kw; a[slot][1]++;
  });
  const out = {};
  for (const [jour, a] of Object.entries(acc)) if (a.filter(x => x[1]).length >= 44) out[jour] = a.map(([s, n]) => n ? Math.round(s / n * 1000) / 1000 : null);
  return out;
}

/* ---------- Eau : Veolia (compteur télérelevé), par le même script Google ---------- */
const MSG_EAU = {
  'veolia-identifiants': 'Ajoute VEOLIA_EMAIL et VEOLIA_MDP dans les propriétés du script Google (Paramètres du projet › Propriétés du script).',
  'veolia-connexion': "Veolia a refusé la connexion : vérifie l'e-mail et le mot de passe dans les propriétés du script (ton compte doit être sur eau.veolia.fr).",
  'appli': "Le script attend un autre token : dans le script Google, supprime la propriété EMPREINTE_APPLI puis réessaie.",
  'type': "Le script Google n'est pas à jour : il faut y recopier la dernière version (outils/linky-script.gs) et le redéployer.",
  'dates': 'Demande mal formée.', 'token': 'Token Conso API absent : règle d\'abord le Linky automatique.'
};
/* Une demande par jour après 9 h. On redemande toujours les 10 derniers jours : Veolia complète parfois avec retard. */
export async function veoliaSync(db, force = false) {
  const V = db.veolia, L = db.linky; if (!V?.on || !L?.url || !L?.token) return false;
  const now = new Date(), today = ymd(now);
  if (!force && (V.lastTry === today || now.getHours() < 9)) return false;
  V.lastTry = today; V.days = V.days || {};
  const ks = Object.keys(V.days).sort();
  const startD = ks.length ? (() => { const [y, m, d] = ks[ks.length - 1].split('-').map(Number); return new Date(y, m - 1, d - 10); })() : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 364);
  let j;
  try { const r = await fetch(`${L.url}?type=eau&token=${encodeURIComponent(L.token)}&dateDebut=${ymd(startD)}&dateFin=${today}`); j = await r.json(); }
  catch (e) { V.error = "Le script Google n'a pas répondu. Nouvel essai demain."; V.lastTry = ''; return false; }
  if (j.erreur === 'veolia-connexion' && j.raison) {
    V.error = j.raison === 'NotAuthorizedException' ? `Veolia dit : e-mail ou mot de passe incorrect (${j.message || ''}). Vérifie VEOLIA_EMAIL et VEOLIA_MDP dans le script (sans espace avant ou après).`
      : j.raison === 'UserNotFoundException' ? "Veolia ne trouve aucun compte eau.veolia.fr avec cet e-mail : ton compte est peut-être sur un autre site Veolia, ou l'e-mail est mal recopié."
      : j.raison === 'PasswordResetRequiredException' ? 'Veolia demande de changer ton mot de passe : fais-le sur eau.veolia.fr puis mets à jour VEOLIA_MDP dans le script.'
      : `Veolia a refusé la connexion (${j.raison}${j.message ? ' : ' + j.message : ''}).`;
    return false;
  }
  if (j.erreur) { V.error = MSG_EAU[j.erreur] || `Veolia n'a pas renvoyé tes consommations (${j.erreur}${j.detail ? ' : ' + j.detail : ''}).`; return false; }
  if (j.status !== 200 || !j.data) { V.error = `Erreur du script (${j.status}). Nouvel essai demain.`; return false; }
  let added = 0;
  for (const x of j.data.jours || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.d)) continue;
    const l = Number(x.l);
    if (x.l != null && !isNaN(l) && l >= 0 && x.d < today) { if (V.days[x.d] == null) added++; V.days[x.d] = l; }
    if (x.m3 != null && !isNaN(Number(x.m3)) && (!V.index || x.d >= V.index.d)) V.index = { d: x.d, m3: Number(x.m3) };
  }
  V.error = ''; V.lastOk = today;
  if (!Object.keys(V.days).length) V.error = "Veolia n'a renvoyé aucune journée : vérifie que ton compteur est bien télérelevé dans ton espace client.";
  return added > 0;
}
