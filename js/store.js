/* Stockage des données.
   - Sans configuration : tout reste dans ce navigateur (mode local).
   - Avec les identifiants Google de config.js : les données vivent dans un fichier JSON sur Google Drive.
     Même fonctionnement que l'appli mariage : l'appli ne voit que les fichiers qu'elle a créés
     ou que l'on a choisis avec le sélecteur Google (accès « drive.file »). */
import { CONFIG } from './config.js';

const LOCAL_KEY = 'suivi-maison-db', FILE_KEY = 'suivi-maison-fileId', ME_KEY = 'suivi-maison-me', VER_KEY = 'suivi-maison-ver', DIRTY_KEY = 'suivi-maison-dirty';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

let token = null, tokenExp = 0, tokenClient = null, pending = null, remoteVersion = ls(VER_KEY);
const setVer = v => { remoteVersion = v; ls(VER_KEY, String(v)); };
let fileId = ls(FILE_KEY), me = ls(ME_KEY);
let saveTimer = null, listeners = [];

export const store = {
  mode: CONFIG.CLIENT_ID ? 'drive' : 'local',
  status: 'idle',          // idle | saving | saved | error | offline | conflict
  get me() { return me; },
  get hasFile() { return !!fileId; },
  get dirty() { return ls(DIRTY_KEY) === '1'; },
  onStatus(fn) { listeners.push(fn); },
};
function setStatus(s, msg) { store.status = s; listeners.forEach(f => f(s, msg)); }
function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }

/* ---------- Local ---------- */
export function loadLocal() { try { const r = ls(LOCAL_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
function saveLocal(db) { ls(LOCAL_KEY, JSON.stringify(db)); }

/* ---------- Connexion Google ---------- */
const scripts = {};
function loadScript(src) {
  return scripts[src] ||= new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
}
export async function signIn(prompt = '') {
  await loadScript('https://accounts.google.com/gsi/client');
  if (!tokenClient) tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.CLIENT_ID, scope: SCOPE,
    callback: r => { const p = pending; pending = null; if (!p) return; if (r.error) p.ko(r); else { token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000; ls('suivi-maison-token', JSON.stringify({ v: token, exp: tokenExp })); p.ok(); } },
    error_callback: e => { const p = pending; pending = null; if (p) p.ko(e); },
  });
  await new Promise((ok, ko) => { pending = { ok, ko }; tokenClient.requestAccessToken({ prompt, ...(me ? { login_hint: me } : {}) }); });
  if (!me) { try { const u = await (await gfetch(`${API}/about?fields=user(emailAddress)`)).json(); me = u.user.emailAddress; ls(ME_KEY, me); } catch (e) {} }
}
const hasToken = () => token && Date.now() < tokenExp;
/* Le jeton Google (valable environ 1 h) est gardé sur l'appareil : rouvrir l'appli dans l'heure ne demande rien. */
try { const t = JSON.parse(ls('suivi-maison-token') || 'null'); if (t && t.exp > Date.now()) { token = t.v; tokenExp = t.exp; } } catch (e) {}
export const tokenValid = () => !!hasToken();
async function gfetch(url, opt = {}) {
  if (!hasToken()) await signIn('');
  const go = () => fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token } });
  let r = await go();
  if (r.status === 401) { token = null; ls('suivi-maison-token', null); await signIn(''); r = await go(); }
  return r;
}

/* ---------- Fichier de données ---------- */
async function findFile() {
  const q = encodeURIComponent(`name='${CONFIG.FILE_NAME}' and trashed=false`);
  const j = await (await gfetch(`${API}/files?q=${q}&spaces=drive&fields=files(id,version)`)).json();
  return (j.files || [])[0] || null;
}
/* Ouvre le fichier déjà connu ou retrouvé. Renvoie null s'il faut le créer ou le choisir. */
export async function openDrive() {
  if (!fileId) { const f = await findFile(); if (!f) return null; fileId = f.id; ls(FILE_KEY, fileId); }
  return loadDrive();
}
export async function loadDrive() {
  const meta = await gfetch(`${API}/files/${fileId}?fields=version`);
  if (meta.status === 404) { fileId = null; ls(FILE_KEY, null); return null; }
  const v = (await meta.json()).version, data = await (await gfetch(`${API}/files/${fileId}?alt=media`)).json();
  setVer(v); return data;
}
export async function createDrive(db) {
  const meta = { name: CONFIG.FILE_NAME, mimeType: 'application/json' };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', new Blob([JSON.stringify(db)], { type: 'application/json' }));
  const r = await (await gfetch(`${UPLOAD}/files?uploadType=multipart&fields=id,version`, { method: 'POST', body: form })).json();
  fileId = r.id; setVer(r.version); ls(FILE_KEY, fileId); ls(DIRTY_KEY, null);
  return db;
}
/* Sélecteur Google : sert à ouvrir le fichier partagé par l'autre (une seule fois par compte). */
export async function pickDrive() {
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise(ok => gapi.load('picker', ok));
  if (!hasToken()) await signIn('');
  const id = await new Promise((ok, ko) => {
    const P = google.picker;
    const shared = new P.DocsView(P.ViewId.DOCS).setOwnedByMe(false).setQuery(CONFIG.FILE_NAME).setMode(P.DocsViewMode.LIST);
    const mine = new P.DocsView(P.ViewId.DOCS).setQuery(CONFIG.FILE_NAME).setMode(P.DocsViewMode.LIST);
    new P.PickerBuilder().setAppId(CONFIG.APP_ID).setDeveloperKey(CONFIG.API_KEY).setOAuthToken(token).setLocale('fr')
      .setTitle('Choisis ' + CONFIG.FILE_NAME).addView(shared).addView(mine)
      .setCallback(d => { if (d.action === P.Action.PICKED) ok(d.docs[0].id); else if (d.action === P.Action.CANCEL) ko(new Error('cancel')); })
      .build().setVisible(true);
  });
  fileId = id; ls(FILE_KEY, fileId);
  return loadDrive();
}
async function remoteChanged() {
  if (!fileId) return false;
  const j = await (await gfetch(`${API}/files/${fileId}?fields=version`)).json();
  return String(j.version) !== String(remoteVersion);
}
export async function refreshIfChanged() {
  if (store.mode !== 'drive' || !fileId || !hasToken() || saveTimer) return null;
  try { if (await remoteChanged()) return loadDrive(); } catch (e) {}
  return null;
}
async function saveDrive(db) {
  if (await remoteChanged()) { setStatus('conflict'); return; }
  const r = await gfetch(`${UPLOAD}/files/${fileId}?uploadType=media&fields=version`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(db) });
  if (!r.ok) throw new Error('save ' + r.status);
  setVer((await r.json()).version); ls(DIRTY_KEY, null);
}
export async function forceSave(db) { const j = await (await gfetch(`${API}/files/${fileId}?fields=version`)).json(); setVer(j.version); return saveNow(db); }
/* Version distante : celle que cet appareil connaissait-il encore ? (sert à envoyer les changements faits hors connexion) */
export async function remoteVersionIsKnown() { return !(await remoteChanged()); }
export function forgetFile() { fileId = null; ls(FILE_KEY, null); }

/* ---------- Commun ---------- */
async function saveNow(db) {
  saveTimer = null;
  saveLocal(db);
  if (store.mode !== 'drive') { setStatus('saved'); return; }
  ls(DIRTY_KEY, '1');
  if (!fileId) { setStatus('idle'); return; }
  if (!hasToken()) { setStatus('error', 'auth'); return; }
  if (!navigator.onLine) { setStatus('offline'); return; }
  setStatus('saving');
  try { await saveDrive(db); if (store.status !== 'conflict') setStatus('saved'); }
  catch (e) { setStatus('error', e.message); }
}
export function save(db) {
  saveLocal(db);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNow(db), store.mode === 'drive' ? 1500 : 100);
}
