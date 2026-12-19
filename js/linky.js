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
  if (start >= today) { L.lastTry = today; L.error = ''; return false; }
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
  return added > 0;
}
