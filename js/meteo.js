/* Station météo (WS6262, cloud Tuya) par le même script Google que le Linky.
   Le script relève la station toutes les 30 minutes et garde 62 jours.
   - Mesures du moment et relevés des 3 derniers jours : gardés sur l'appareil seulement (ils changent sans arrêt).
   - Résumé de chaque journée terminée (min, max, nuit…) : dans le fichier Drive (db.meteo.jours), partagé. */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const LS = 'suivi-maison-meteo';
export const COL = { hm: 0, tin: 1, hin: 2, tout: 3, hout: 4, p: 5, vent: 6, rafale: 7, pluie24: 8, uv: 9, lum: 10, ressenti: 11, rosee: 12, pluie1h: 13, dir: 14 };

export function meteoLocal() { try { return JSON.parse(localStorage.getItem(LS) || 'null') || {}; } catch (e) { return {}; } }
function garder(x) { try { localStorage.setItem(LS, JSON.stringify(x)); } catch (e) {} }

const MSG = {
  'tuya-identifiants': "Ajoute TUYA_ID et TUYA_SECRET dans les propriétés du script Google, puis lance la fonction installer().",
  'appli': "Le script attend un autre token : dans le script Google, supprime la propriété EMPREINTE_APPLI puis réessaie.",
  'type': "Le script Google n'est pas à jour : recopie la dernière version de outils/linky-script.gs et redéploie-le.",
  'token': "Règle d'abord le Linky automatique (même script Google)."
};

const min = a => a.length ? Math.min(...a) : null, max = a => a.length ? Math.max(...a) : null;
const moy = a => a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length * 10) / 10 : null;
const col = (rows, c, de = '00:00', a = '24:00') => rows.filter(r => r[0] >= de && r[0] < a && r[c] != null).map(r => r[c]);

/* La nuit qui se termine le matin du jour : température dedans vers 22 h la veille, puis la plus basse entre 4 h et 7 h 30. */
export function nuit(veille, jour) {
  if (!veille?.length || !jour?.length) return null;
  const soirs = veille.filter(r => r[0] >= '21:30' && r[0] <= '22:30' && r[COL.tin] != null);
  const matins = col(jour, COL.tin, '04:00', '07:31');
  if (!soirs.length || !matins.length) return null;
  const soir = soirs.reduce((b, r) => Math.abs(hmMin(r[0]) - 1320) < Math.abs(hmMin(b[0]) - 1320) ? r : b)[COL.tin];
  const matin = Math.min(...matins);
  const dehors = min([...col(veille, COL.tout, '22:00'), ...col(jour, COL.tout, '00:00', '07:31')]);
  return { soir, matin, perte: Math.round((soir - matin) * 10) / 10, dehors };
}
const hmMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

function resume(rows) {
  const pl = rows.filter(r => r[COL.pluie24] != null);
  return {
    tinMin: min(col(rows, COL.tin)), tinMax: max(col(rows, COL.tin)), toutMin: min(col(rows, COL.tout)), toutMax: max(col(rows, COL.tout)),
    toutMoy: moy(col(rows, COL.tout)), hinMoy: moy(col(rows, COL.hin)), houtMoy: moy(col(rows, COL.hout)),
    pluie: pl.length ? Math.max(...pl.filter(r => r[0] >= '23:00').map(r => r[COL.pluie24]), pl[pl.length - 1][COL.pluie24]) : null,
    ventMoy: moy(col(rows, COL.vent)), rafaleMax: max(col(rows, COL.rafale)), pMoy: moy(col(rows, COL.p)),
    uvMax: max(col(rows, COL.uv)), lumMax: max(col(rows, COL.lum)), n: rows.length
  };
}

/* Toutes les 10 minutes au plus, quand l'appli est ouverte. Renvoie true si le résumé partagé a changé. */
export async function meteoSync(db, force = false) {
  const L = db.linky; if (!L?.url || !L?.token) return false;
  const loc = meteoLocal();
  if (!force && loc.last && Date.now() - loc.last < 10 * 60e3) return false;
  const now = new Date(), today = ymd(now), M = db.meteo || {}, connus = Object.keys(M.jours || {}).length;
  const debut = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (connus ? 3 : 62));
  let j;
  try { const r = await fetch(`${L.url}?type=meteo&token=${encodeURIComponent(L.token)}&dateDebut=${ymd(debut)}&dateFin=${today}`); j = await r.json(); }
  catch (e) { loc.error = "Le script Google n'a pas répondu pour la météo."; loc.last = Date.now(); garder(loc); return false; }
  loc.last = Date.now();
  if (j.erreur) { loc.error = MSG[j.erreur] || `Erreur météo (${j.erreur}).`; garder(loc); return false; }
  if (j.status !== 200 || !j.data) { loc.error = `Erreur du script (${j.status}).`; garder(loc); return false; }
  const brut = j.data.jours && !Array.isArray(j.data.jours) ? j.data.jours : {}, jours = Object.fromEntries(Object.entries(brut).filter(([, v]) => Array.isArray(v))), ks = Object.keys(jours).sort();
  loc.error = j.data.actuel ? '' : (j.data.detail ? `La station ne répond pas (${j.data.detail}).` : 'Pas encore de mesure : lance la fonction installer() dans le script Google.');
  loc.actuel = j.data.actuel || loc.actuel || null; loc.releveAuto = !!j.data.releveAuto;
  loc.heures = Object.fromEntries(ks.slice(-3).map(k => [k, jours[k]]));
  garder(loc);
  /* Résumé des journées terminées, dans le fichier partagé. */
  const before = JSON.stringify(M.jours || {}); M.jours = M.jours || {};
  ks.forEach((k, i) => {
    if (k >= today) return;
    const r = resume(jours[k]); const n = nuit(jours[ks[i - 1]], jours[k]); if (n) r.nuit = n; else if (M.jours[k]?.nuit) r.nuit = M.jours[k].nuit;
    M.jours[k] = r;
  });
  const limite = ymd(new Date(now.getFullYear() - 2, now.getMonth(), now.getDate()));
  for (const k of Object.keys(M.jours)) if (k < limite) delete M.jours[k];
  db.meteo = M;
  return JSON.stringify(M.jours) !== before;
}
