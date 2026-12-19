/* Récupération automatique de la consommation du Linky via Conso API (conso.boris.sh).
   Le token est personnel : il est rangé avec tes données (navigateur + fichier Drive privé), jamais dans le code. */
const API = 'https://conso.boris.sh/api/consommation_quotidienne';
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* Le PRM (numéro du compteur, 14 chiffres) est écrit dans le token lui-même. */
export function prmFromToken(token) {
  try { const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); const s = Array.isArray(p.sub) ? p.sub[0] : p.sub; return /^\d{14}$/.test(s) ? s : ''; } catch (e) { return ''; }
}
export function tokenExpiry(token) {
  try { const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return p.exp ? new Date(p.exp * 1000) : null; } catch (e) { return null; }
}

/* Une seule requête par jour (demande de Conso API), après 8 h, partagée entre tous vos appareils via le fichier de données.
   Renvoie true si de nouvelles journées ont été ajoutées. */
export async function linkySync(db, force = false) {
  const L = db.linky; if (!L || !L.token) return false;
  const prm = L.prm || prmFromToken(L.token); if (!prm) { L.error = 'Numéro de compteur (PRM) introuvable dans le token.'; return false; }
  const now = new Date(), today = ymd(now);
  if (!force && (L.lastTry === today || now.getHours() < 8)) return false;
  const days = Object.keys(L.days || {}).sort();
  const startD = days.length ? new Date(...days[days.length - 1].split('-').map((v, i) => i === 1 ? v - 1 : +v)) : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 364);
  if (days.length) startD.setDate(startD.getDate() + 1);
  const start = ymd(startD);
  if (start >= today) { L.lastTry = today; return false; }
  L.lastTry = today;
  let r;
  try { r = await fetch(`${API}?pointId=${prm}&dateDebut=${start}&dateFin=${today}`, { headers: { Authorization: 'Bearer ' + L.token } }); }
  catch (e) { L.error = "Le navigateur n'a pas pu joindre Conso API (blocage entre sites ou pas de réseau)."; L.lastTry = ''; return false; }
  if (r.status === 401 || r.status === 403) { L.error = 'Token refusé ou expiré : refais l\'autorisation sur conso.boris.sh et colle le nouveau token.'; return false; }
  if (r.status === 429) { L.error = 'Trop de demandes pour le moment, nouvel essai demain.'; return false; }
  if (!r.ok) { L.error = `Conso API a répondu une erreur (${r.status}). Nouvel essai demain.`; return false; }
  const j = await r.json();
  const pts = (j.grandeur || []).flatMap(g => g.points || []);
  const old = (j.meter_reading?.interval_reading || []).map(p => ({ v: p.value, d: p.date }));
  L.days = L.days || {};
  let added = 0;
  for (const p of [...pts, ...old]) { const d = String(p.d).slice(0, 10), v = Number(p.v); if (d && !isNaN(v)) { if (L.days[d] == null) added++; L.days[d] = Math.round(v) / 1000; } }
  L.error = ''; L.lastOk = today;
  return added > 0;
}
