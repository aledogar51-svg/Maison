/**
 * Ma maison : relais Linky (Google Apps Script).
 *
 * Conso API n'accepte pas les appels venant directement d'une page web.
 * Ce script, qui tourne sur ton compte Google, fait la demande à la place de l'appli.
 * Ton token Conso API reste ici (dans les propriétés du script), jamais dans l'appli ni sur GitHub.
 *
 * Réglages (Paramètres du projet › Propriétés du script) :
 *   TOKEN = ton token Conso API
 *   CLE   = un mot de passe de ton choix, à recopier dans l'appli
 */
const API = 'https://conso.boris.sh/api/consommation_quotidienne';

function doGet(e) {
  const props = PropertiesService.getScriptProperties();
  const p = e.parameter || {};
  if (!props.getProperty('CLE') || p.cle !== props.getProperty('CLE')) return reponse({ erreur: 'cle' });
  const token = props.getProperty('TOKEN');
  if (!token) return reponse({ erreur: 'token' });
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(p.dateDebut || '') || !date.test(p.dateFin || '')) return reponse({ erreur: 'dates' });

  // Petite mémoire de 6 h pour ne jamais redemander la même chose à Conso API.
  const cache = CacheService.getScriptCache(), cleCache = p.dateDebut + '_' + p.dateFin, deja = cache.get(cleCache);
  if (deja) return ContentService.createTextOutput(deja).setMimeType(ContentService.MimeType.JSON);

  const url = API + '?pointId=' + prm(token) + '&dateDebut=' + p.dateDebut + '&dateFin=' + p.dateFin;
  const r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  let data = null;
  try { data = JSON.parse(r.getContentText()); } catch (err) {}
  const texte = JSON.stringify({ status: r.getResponseCode(), data: data });
  if (r.getResponseCode() === 200 && texte.length < 90000) cache.put(cleCache, texte, 21600);
  return ContentService.createTextOutput(texte).setMimeType(ContentService.MimeType.JSON);
}

/* Le numéro du compteur (PRM) est écrit dans le token. */
function prm(token) {
  const charge = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());
  return Array.isArray(charge.sub) ? charge.sub[0] : charge.sub;
}

function reponse(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* Pour tester depuis l'éditeur : Exécuter › testerLinky, puis regarder le journal. */
function testerLinky() {
  const fin = new Date(), debut = new Date(fin.getTime() - 7 * 864e5), f = d => Utilities.formatDate(d, 'Europe/Paris', 'yyyy-MM-dd');
  const res = doGet({ parameter: { cle: PropertiesService.getScriptProperties().getProperty('CLE'), dateDebut: f(debut), dateFin: f(fin) } });
  Logger.log(res.getContent().slice(0, 1000));
}
