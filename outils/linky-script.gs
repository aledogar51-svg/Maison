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
  const props = PropertiesService.getScriptProperties();
  const emp = empreinte(token), connue = props.getProperty('EMPREINTE_APPLI');
  if (!connue) props.setProperty('EMPREINTE_APPLI', emp); else if (connue !== emp) return reponse({ erreur: 'appli' });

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

function empreinte(t) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t)); }

/* Le numéro du compteur (PRM) est écrit dans le token. */
function prm(token) {
  const charge = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());
  return Array.isArray(charge.sub) ? charge.sub[0] : charge.sub;
}

function reponse(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* Sert seulement à déclencher la demande d'autorisation la première fois : Exécuter › autoriser. */
function autoriser() { UrlFetchApp.fetch('https://conso.boris.sh/', { muteHttpExceptions: true }); }
