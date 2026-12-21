/**
 * Ma maison : relais Linky (Google Apps Script).
 *
 * Conso API n'accepte pas les appels venant directement d'une page web.
 * Ce script, qui tourne sur ton compte Google, transmet la demande de l'appli à Conso API
 * et renvoie la réponse. Il ne contient aucun secret : le token est envoyé par l'appli.
 *
 * Mise en place : Déployer › Nouveau déploiement › Application Web
 * (Exécuter en tant que : Moi · Qui peut accéder : Tout le monde), puis coller l'adresse /exec dans l'appli.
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

/* Le numéro du compteur (PRM) est écrit dans le token. */
function prm(token) {
  const charge = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());
  return Array.isArray(charge.sub) ? charge.sub[0] : charge.sub;
}

function reponse(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* Sert seulement à déclencher la demande d'autorisation la première fois : Exécuter › autoriser. */
function autoriser() { UrlFetchApp.fetch('https://conso.boris.sh/', { muteHttpExceptions: true }); }
