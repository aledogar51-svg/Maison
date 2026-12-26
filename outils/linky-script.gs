/**
 * Ma maison : relais Linky (Google Apps Script).
 *
 * Conso API n'accepte pas les appels venant directement d'une page web.
 * Ce script, qui tourne sur ton compte Google, transmet la demande de l'appli à Conso API
 * et renvoie la réponse. Il ne contient aucun secret : le token est envoyé par l'appli.
 *
 * Mise en place : Déployer › Nouveau déploiement › Application Web
 * (Exécuter en tant que : Moi · Qui peut accéder : Tout le monde), puis coller l'adresse /exec dans l'appli.
 *
 * Eau (Veolia, compteur télérelevé) : le pare-feu de Veolia refuse les connexions venant des serveurs
 * Google. C'est donc l'appli (ton téléphone) qui se connecte à Veolia et envoie ici un jeton d'accès
 * valable 1 heure ; le script s'en sert pour lire tes consommations. Ni ton e-mail ni ton mot de passe
 * Veolia ne passent par ce script. Seule ton appli peut demander l'eau : la première demande enregistre
 * l'empreinte de ton token Conso API (propriété EMPREINTE_APPLI) ; si tu changes de token, supprime-la.
 *
 * Météo (station WS6262 via le cloud Tuya) : propriétés du script TUYA_ID et TUYA_SECRET (projet cloud
 * « Ma maison » sur platform.tuya.com, onglet Overview). Lance une fois la fonction installer() : elle crée
 * un relevé automatique toutes les 30 minutes et garde 62 jours d'historique dans les propriétés du script.
 */
const API = 'https://conso.boris.sh/api/';
/* type=jour : total de chaque journée · type=courbe : consommation par demi-heure (journée type). */
const TYPES = { jour: 'consommation_quotidienne', courbe: 'courbe_de_charge_consommation' };

function doGet(e) {
  const p = e.parameter || {};
  const token = p.token || PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token) return reponse({ erreur: 'token' });
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(p.dateDebut || '') || !date.test(p.dateFin || '')) return reponse({ erreur: 'dates' });
  let pointId;
  try { pointId = prm(token); } catch (err) { return reponse({ erreur: 'token' }); }
  if (!/^\d{14}$/.test(String(pointId))) return reponse({ erreur: 'token' });
  if (p.type === 'eau') return eau(p, token);
  if (p.type === 'meteo') return meteo(p, token);
  const type = TYPES[p.type || 'jour'];
  if (!type) return reponse({ erreur: 'type' });

  // Petite mémoire de 6 h pour ne jamais redemander la même chose à Conso API.
  const cache = CacheService.getScriptCache(), cle = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token + type + p.dateDebut + p.dateFin)), deja = cache.get(cle);
  if (deja) return ContentService.createTextOutput(deja).setMimeType(ContentService.MimeType.JSON);

  const url = API + type + '?pointId=' + pointId + '&dateDebut=' + p.dateDebut + '&dateFin=' + p.dateFin;
  const r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  let data = null;
  try { data = JSON.parse(r.getContentText()); } catch (err) {}
  const texte = JSON.stringify({ status: r.getResponseCode(), data: data });
  if (r.getResponseCode() === 200 && texte.length < 90000) cache.put(cle, texte, 21600);
  return ContentService.createTextOutput(texte).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Eau : Veolia ---------- */
const VEOLIA = { api: 'https://prd-ael-sirius-backend.istefr.fr' };

function eau(p, token) {
  if (!p.jeton) return reponse({ erreur: 'veolia-jeton' });
  if (!monAppli(token)) return reponse({ erreur: 'appli' });

  const cache = CacheService.getScriptCache(), cle = empreinte('eau2' + p.dateDebut + p.dateFin), deja = cache.get(cle);
  if (deja) return ContentService.createTextOutput(deja).setMimeType(ContentService.MimeType.JSON);

  const jeton = p.jeton;
  const opt = { headers: { Authorization: 'Bearer ' + jeton, Accept: 'application/json' }, muteHttpExceptions: true };
  const lire = chemin => { const x = UrlFetchApp.fetch(VEOLIA.api + chemin, opt); if (x.getResponseCode() !== 200) throw new Error(chemin.split('?')[0] + ' : ' + x.getResponseCode() + ' ' + x.getContentText().slice(0, 120)); return JSON.parse(x.getContentText()); };

  try {
    // 2. Ton abonnement et ton compteur.
    const ab = lire('/espace-client?type-front=WEB_ORDINATEUR').contacts[0].tiers[0].abonnements[0];
    const fa = lire('/abonnements/' + ab.id_abonnement + '/facturation');
    // 3. Les journées, mois par mois.
    const mois = [];
    for (let d = new Date(p.dateDebut.slice(0, 7) + '-01T12:00:00'); d <= new Date(p.dateFin + 'T12:00:00'); d.setMonth(d.getMonth() + 1)) mois.push([d.getFullYear(), d.getMonth() + 1]);
    // Par paquets de 3 mois, comme le site : Veolia refuse les demandes trop nombreuses en même temps.
    const url = ([a, m]) => VEOLIA.api + '/consommations/' + ab.id_abonnement + '/journalieres?annee=' + a + '&mois=' + m + '&numero-pds=' + encodeURIComponent(fa.numero_pds) + '&date-debut-abonnement=' + encodeURIComponent(fa.date_debut_abonnement);
    const jours = [], manques = [];
    for (let i = 0; i < mois.length; i += 3) {
      const paquet = mois.slice(i, i + 3);
      let reps = UrlFetchApp.fetchAll(paquet.map(x => Object.assign({ url: url(x) }, opt)));
      paquet.forEach((x, k) => {
        let rep = reps[k];
        for (let essai = 1; essai <= 2 && (rep.getResponseCode() === 429 || rep.getResponseCode() >= 500); essai++) { Utilities.sleep(1500 * essai); rep = UrlFetchApp.fetch(url(x), opt); }
        if (rep.getResponseCode() !== 200) { manques.push(x[0] + '-' + ('0' + x[1]).slice(-2) + ' (' + rep.getResponseCode() + ')'); return; }
        let l = JSON.parse(rep.getContentText()); if (!Array.isArray(l)) l = l.consommations || l.data || [];
        for (const j of l) jours.push({ d: String(j.date_releve || '').slice(0, 10), l: j.consommation && j.consommation.litre, m3: j.index && j.index.m3, fiab: j.fiabilite_index });
      });
    }
    const texte = JSON.stringify({ status: 200, data: { jours: jours, manques: manques, debutAbonnement: fa.date_debut_abonnement, compteur: ab.numero_compteur } });
    if (!manques.length && texte.length < 90000) cache.put(cle, texte, 21600);
    return ContentService.createTextOutput(texte).setMimeType(ContentService.MimeType.JSON);
  } catch (err) { return reponse({ erreur: 'veolia-donnees', detail: String(err.message || err) }); }
}

/* Seule ton appli : la première demande enregistre l'empreinte du token, les suivantes doivent la présenter. */
function monAppli(token) {
  const props = PropertiesService.getScriptProperties(), emp = empreinte(token), connue = props.getProperty('EMPREINTE_APPLI');
  if (!connue) { props.setProperty('EMPREINTE_APPLI', emp); return true; }
  return connue === emp;
}

/* ---------- Météo : station Tuya ---------- */
const TUYA = { api: 'https://openapi.tuyaeu.com', station: 'bf1b534002c374e533xsqh', fuseau: 'Europe/Paris', jours: 62 };
const hexa = b => b.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join('');

/* Appel signé à l'API Tuya (signature HMAC-SHA256, jeton gardé en cache). */
function tuya(chemin) {
  const P = PropertiesService.getScriptProperties(), id = P.getProperty('TUYA_ID'), secret = P.getProperty('TUYA_SECRET');
  if (!id || !secret) throw new Error('tuya-identifiants');
  const cache = CacheService.getScriptCache(), vide = hexa(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ''));
  const appel = (path, jeton) => {
    const t = String(Date.now());
    const sign = hexa(Utilities.computeHmacSha256Signature(id + (jeton || '') + t + 'GET\n' + vide + '\n\n' + path, secret)).toUpperCase();
    const h = { client_id: id, sign: sign, t: t, sign_method: 'HMAC-SHA256' }; if (jeton) h.access_token = jeton;
    const r = JSON.parse(UrlFetchApp.fetch(TUYA.api + path, { headers: h, muteHttpExceptions: true }).getContentText());
    if (!r.success) throw new Error('tuya ' + r.code + ' : ' + r.msg);
    return r.result;
  };
  for (let essai = 0; essai < 2; essai++) {
    let jeton = cache.get('tuya-jeton');
    if (!jeton) { const j = appel('/v1.0/token?grant_type=1'); jeton = j.access_token; cache.put('tuya-jeton', jeton, Math.max(60, Math.min(21600, j.expire_time - 300))); }
    try { return appel(chemin, jeton); }
    catch (err) { if (essai === 0 && /\b(1010|1011|1004)\b/.test(err.message)) { cache.remove('tuya-jeton'); continue; } throw err; }
  }
}

/* Mesures actuelles de la station, dans les bonnes unités.
   On lit l'état standard, puis les propriétés brutes (« shadow ») pour ce qui n'y est pas (lumière, direction du vent…). */
function lireStation() {
  const v = {};
  tuya('/v1.0/devices/' + TUYA.station + '/status').forEach(x => { v[x.code] = x.value; });
  try { (tuya('/v2.0/cloud/thing/' + TUYA.station + '/shadow/properties').properties || []).forEach(x => { if (!(x.code in v)) v[x.code] = x.value; }); } catch (err) {}
  const n = (k, e) => (typeof v[k] !== 'number' || v[k] <= -600) ? null : Math.round(v[k] / Math.pow(10, e) * 10) / 10;
  const temp = k => { const t = n(k, 1); return t == null ? null : v.temp_unit_convert === 'f' ? Math.round((t - 32) / 1.8 * 10) / 10 : t; };
  const vitesse = k => { const x = n(k, 1); if (x == null) return null; const f = { mps: 3.6, mph: 1.609 }[v.windspeed_unit_convert] || 1; return Math.round(x * f * 10) / 10; };
  const pluie = k => { const x = n(k, 1); return x == null ? null : v.rain_unit_convert === 'inch' ? Math.round(x * 25.4 * 10) / 10 : x; };
  /* Lumière et direction du vent : noms variables selon les stations. */
  const cle = re => Object.keys(v).find(k => re.test(k) && typeof v[k] === 'number' && !/unit/.test(k));
  const kl = cle(/bright|lux|illum|light/), kd = cle(/direct/);
  const autres = {}; Object.keys(v).forEach(k => { if (!/unit_convert|_[123]$/.test(k)) autres[k] = typeof v[k] === 'string' ? v[k].slice(0, 24) : v[k]; });
  return { t: Date.now(), tin: temp('temp_current'), hin: n('humidity_value', 0), tout: temp('temp_current_external'), hout: n('humidity_outdoor', 0),
    ressenti: temp('feellike_temp'), rosee: temp('dew_point_temp'), p: n('atmospheric_pressture', 0),
    vent: vitesse('windspeed_avg'), rafale: vitesse('windspeed_gust'), dir: kd ? v[kd] : null,
    pluie1h: pluie('rain_1h'), pluie24: pluie('rain_24h'), pluieRate: pluie('rain_rate'), uv: n('uv_index', 0),
    lum: kl ? v[kl] : null, lumUnite: v.bright_unit_convert || '', pile: n('battery_percentage', 0), brut: autres };
}

/* Relevé automatique (toutes les 30 min) : une ligne compacte par relevé, une propriété par jour. */
function releveMeteo() {
  const r = lireStation(), P = PropertiesService.getScriptProperties(), maintenant = new Date();
  const jour = Utilities.formatDate(maintenant, TUYA.fuseau, 'yyyy-MM-dd'), hm = Utilities.formatDate(maintenant, TUYA.fuseau, 'HH:mm');
  const cle = 'meteo-' + jour, liste = JSON.parse(P.getProperty(cle) || '[]');
  liste.push([hm, r.tin, r.hin, r.tout, r.hout, r.p, r.vent, r.rafale, r.pluie24, r.uv, r.lum, r.ressenti, r.rosee, r.pluie1h, r.dir]);
  P.setProperty(cle, JSON.stringify(liste));
  delete r.brut; P.setProperty('meteo-dernier', JSON.stringify(r));
  const limite = 'meteo-' + Utilities.formatDate(new Date(maintenant.getTime() - TUYA.jours * 864e5), TUYA.fuseau, 'yyyy-MM-dd');
  P.getKeys().filter(k => /^meteo-\d{4}-\d{2}-\d{2}$/.test(k) && k < limite).forEach(k => P.deleteProperty(k));
}

/* Pour l'appli : mesures du moment + relevés des jours demandés. */
function meteo(p, token) {
  if (!monAppli(token)) return reponse({ erreur: 'appli' });
  const P = PropertiesService.getScriptProperties();
  let actuel = null, detail = '';
  try { actuel = lireStation(); } catch (err) { detail = String(err.message || err); if (detail === 'tuya-identifiants') return reponse({ erreur: 'tuya-identifiants' }); }
  if (!actuel) actuel = JSON.parse(P.getProperty('meteo-dernier') || 'null');
  const jours = {};
  for (let d = new Date(p.dateDebut + 'T12:00:00'); d <= new Date(p.dateFin + 'T12:00:00'); d.setDate(d.getDate() + 1)) {
    const k = Utilities.formatDate(d, TUYA.fuseau, 'yyyy-MM-dd'), v = P.getProperty('meteo-' + k); if (v) jours[k] = JSON.parse(v);
  }
  return reponse({ status: 200, data: { actuel: actuel, jours: jours, releveAuto: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'releveMeteo'), detail: detail } });
}

/* À lancer une fois (Exécuter › installer) : relevé automatique toutes les 30 minutes. */
function installer() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'releveMeteo').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('releveMeteo').timeBased().everyMinutes(30).create();
  releveMeteo();
  console.log('Relevé automatique installé. Dernière mesure : ' + PropertiesService.getScriptProperties().getProperty('meteo-dernier'));
}

function empreinte(t) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t)); }

/* Le numéro du compteur (PRM) est écrit dans le token. */
function prm(token) {
  const charge = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());
  return Array.isArray(charge.sub) ? charge.sub[0] : charge.sub;
}

function reponse(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* Sert seulement à déclencher la demande d'autorisation la première fois : Exécuter › autoriser. */
function autoriser() { UrlFetchApp.fetch('https://conso.boris.sh/', { muteHttpExceptions: true }); }
