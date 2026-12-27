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
  if (j.status === 401 || j.status === 403) {
    const pourquoi = j.data ? String(j.data.message || j.data.error || j.data.detail || JSON.stringify(j.data)).slice(0, 160) : '';
    L.error = `Conso API refuse la demande (${j.status}${pourquoi ? ' : ' + pourquoi : ''}). Vérifie dans ton espace Enedis que le partage avec Conso API est toujours actif ; sinon refais l'autorisation sur conso.boris.sh et colle le nouveau token dans Réglages.`;
    L.lastTry = ''; return false;
  }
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

/* ---------- Eau : Veolia (compteur télérelevé) ----------
   Le pare-feu de Veolia refuse les connexions venant des serveurs Google. C'est donc l'appli qui se connecte
   à Veolia (comme le site eau.veolia.fr) : une seule fois avec l'e-mail et le mot de passe, qui ne sont jamais
   enregistrés. Veolia renvoie alors une « clé de reconnexion » gardée sur CET appareil seulement (pas dans le
   Drive). Chaque jour, l'appli s'en sert pour obtenir un jeton valable 1 h, que le script Google utilise pour
   lire tes consommations. */
const COGNITO = 'https://cognito-idp.eu-west-3.amazonaws.com/', CLIENT = '3kghade1fg54739kj8pkbova8j', RT = 'suivi-maison-veolia';
async function cognito(flow, params) {
  const r = await fetch(COGNITO, { method: 'POST', headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth' }, body: JSON.stringify({ ClientId: CLIENT, AuthFlow: flow, AuthParameters: params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || 'HTTP ' + r.status), { type: String(j.__type || '').split('#').pop() });
  return j;
}
export const veoliaConnecte = () => { try { return !!localStorage.getItem(RT); } catch (e) { return false; } };
export const veoliaDeconnecter = () => { try { localStorage.removeItem(RT); } catch (e) {} };
/* Connexion avec e-mail et mot de passe : renvoie un message d'erreur clair, ou '' si c'est bon. */
/* Gestionnaire de mots de passe du navigateur (Chrome) : le mot de passe Veolia y est rangé par Chrome, pas par l'appli.
   Quand la connexion expire, l'appli le redemande discrètement à Chrome pour se reconnecter toute seule. */
export async function veoliaMemoriser(email, mdp) {
  try { if (window.PasswordCredential) await navigator.credentials.store(new PasswordCredential({ id: email.trim(), password: mdp, name: 'Veolia (eau.veolia.fr)' })); } catch (e) {}
}
async function reconnexionAuto() {
  try {
    if (!window.PasswordCredential) return false;
    const c = await navigator.credentials.get({ password: true, mediation: 'silent' });
    return !!(c && c.password && !(await veoliaLogin(c.id, c.password)));
  } catch (e) { return false; }
}
export async function veoliaLogin(email, mdp) {
  let j;
  try { j = await cognito('USER_PASSWORD_AUTH', { USERNAME: email.trim(), PASSWORD: mdp }); }
  catch (e) {
    if (e.type === 'NotAuthorizedException' || e.type === 'UserNotFoundException') return "Veolia dit : e-mail ou mot de passe incorrect. Ce sont les identifiants du site eau.veolia.fr.";
    if (e.type === 'PasswordResetRequiredException') return 'Veolia demande de changer ton mot de passe : fais-le sur eau.veolia.fr puis reviens ici.';
    if (e.type === 'ForbiddenException') return 'Le pare-feu de Veolia a bloqué la connexion depuis ce réseau. Réessaie plus tard ou depuis un autre réseau (Wi-Fi / 4G).';
    return `Connexion impossible (${e.type || 'réseau'} : ${e.message}).`;
  }
  if (!j.AuthenticationResult?.RefreshToken) return `Veolia demande une étape en plus (${j.ChallengeName || 'inconnue'}) : connecte-toi une fois sur eau.veolia.fr, puis réessaie.`;
  try { localStorage.setItem(RT, j.AuthenticationResult.RefreshToken); } catch (e) { return "Ce navigateur refuse d'enregistrer la connexion."; }
  return '';
}
const MSG_EAU = {
  'veolia-jeton': "Le script Google n'est pas à jour : recopie la dernière version de outils/linky-script.gs et redéploie-le.",
  'appli': "Le script attend un autre token : dans le script Google, supprime la propriété EMPREINTE_APPLI puis réessaie.",
  'type': "Le script Google n'est pas à jour : recopie la dernière version de outils/linky-script.gs et redéploie-le.",
  'dates': 'Demande mal formée.', 'token': "Token Conso API absent : règle d'abord le Linky automatique."
};
/* Une demande par jour après 9 h, seulement depuis un appareil connecté à Veolia.
   On redemande toujours les 10 derniers jours : Veolia complète parfois avec retard. */
export async function veoliaSync(db, force = false) {
  const V = db.veolia, L = db.linky; if (!V?.on || !L?.url || !L?.token) return false;
  const now = new Date(), today = ymd(now);
  if (!force && (V.lastTry === today || now.getHours() < 9)) return false;
  /* Seul un appareil connecté à Veolia récupère (ou qui peut se reconnecter grâce au mot de passe rangé dans Chrome). */
  if (!veoliaConnecte() && !(await reconnexionAuto())) return false;
  V.lastTry = today; V.days = V.days || {};
  let jeton;
  const rafraichir = async () => (await cognito('REFRESH_TOKEN_AUTH', { REFRESH_TOKEN: localStorage.getItem(RT) })).AuthenticationResult.AccessToken;
  try { jeton = await rafraichir(); }
  catch (e) {
    if (e.type === 'NotAuthorizedException' && await reconnexionAuto()) { try { jeton = await rafraichir(); } catch (e2) {} }
    if (jeton) { /* reconnecté tout seul */ }
    else if (e.type === 'NotAuthorizedException') { veoliaDeconnecter(); V.error = `La connexion à Veolia a expiré (${e.message}) : reconnecte-toi dans Réglages › Eau automatique, et accepte d'enregistrer le mot de passe dans Chrome pour que l'appli se reconnecte toute seule la prochaine fois.`; return false; }
    else { V.error = `Veolia ne répond pas (${e.type || e.message}). Nouvel essai demain.`; V.lastTry = ''; return false; }
  }
  const ks = Object.keys(V.days).sort();
  // Tant que l'historique n'est pas complet (V.complet), on redemande toute l'année écoulée.
  const startD = ks.length && V.complet ? (() => { const [y, m, d] = ks[ks.length - 1].split('-').map(Number); return new Date(y, m - 1, d - 10); })() : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 364);
  let j;
  try { const r = await fetch(`${L.url}?type=eau&token=${encodeURIComponent(L.token)}&jeton=${encodeURIComponent(jeton)}&dateDebut=${ymd(startD)}&dateFin=${today}`); j = await r.json(); }
  catch (e) { V.error = "Le script Google n'a pas répondu. Nouvel essai demain."; V.lastTry = ''; return false; }
  if (j.erreur === 'veolia-donnees' && / : 40[13]\b/.test(j.detail || '')) { V.error = "Veolia a bloqué la demande cette fois-ci : leurs serveurs limitent les accès venant de Google quand il y en a trop. Nouvel essai automatique demain, tes journées déjà récupérées sont gardées."; return false; }
  if (j.erreur) { V.error = MSG_EAU[j.erreur] || `Veolia n'a pas renvoyé tes consommations (${j.erreur}${j.detail ? ' : ' + j.detail : ''}).`; return false; }
  if (j.status !== 200 || !j.data) { V.error = `Erreur du script (${j.status}). Nouvel essai demain.`; return false; }
  let added = 0;
  for (const x of j.data.jours || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.d)) continue;
    const l = Number(x.l);
    if (x.l != null && !isNaN(l) && l >= 0 && x.d < today) { if (V.days[x.d] == null) added++; V.days[x.d] = l; }
    if (x.m3 != null && !isNaN(Number(x.m3)) && (!V.index || x.d >= V.index.d)) V.index = { d: x.d, m3: Number(x.m3) };
  }
  // Petit bilan de ce que Veolia a envoyé, pour comprendre un historique court.
  const recus = (j.data.jours || []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.d)).sort((a, b) => a.d.localeCompare(b.d));
  V.diag = { recus: recus.length, avecLitres: recus.filter(x => x.l != null).length, premier: recus[0]?.d || '', dernier: recus[recus.length - 1]?.d || '', demande: ymd(startD), fiab: [...new Set(recus.map(x => x.fiab).filter(Boolean))].join(', ') };
  V.error = ''; V.lastOk = today;
  const manques = j.data.manques || [];
  if (j.data.debutAbonnement) V.debutAbonnement = String(j.data.debutAbonnement).slice(0, 10);
  V.complet = !manques.length;
  if (manques.length) V.error = `Veolia n'a pas répondu pour ${manques.length} mois (${manques.join(', ')}) : nouvel essai à la prochaine récupération.`;
  if (!Object.keys(V.days).length) V.error = "Veolia n'a renvoyé aucune journée : vérifie que ton compteur est bien télérelevé dans ton espace client.";
  return added > 0;
}
