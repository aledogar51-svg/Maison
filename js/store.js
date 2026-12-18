/* Stockage des données.
   - Sans configuration : tout reste dans ce navigateur (mode local).
   - Avec un CLIENT_ID Google dans config.js : les données vivent dans un fichier JSON sur Google Drive,
     partagé entre les comptes qui y ont accès. */
import { CONFIG } from './config.js';

const LOCAL_KEY = 'suivi-maison-db';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

let token = null, tokenClient = null, fileId = null, remoteVersion = null;
let saveTimer = null, listeners = [];

export const store = {
  mode: CONFIG.CLIENT_ID ? 'drive' : 'local',
  status: 'idle',          // idle | saving | saved | error | offline
  user: null,
  onStatus(fn) { listeners.push(fn); },
};
function setStatus(s, msg) { store.status = s; listeners.forEach(f => f(s, msg)); }

/* ---------- Local ---------- */
export function loadLocal() {
  try { const r = localStorage.getItem(LOCAL_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; }
}
function saveLocal(db) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); } catch (e) {}
}

/* ---------- Google ---------- */
function loadScript(src) {
  return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
}
export async function signIn(interactive = true) {
  if (!window.google?.accounts?.oauth2) await loadScript('https://accounts.google.com/gsi/client');
  return new Promise((ok, ko) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.CLIENT_ID,
      scope: 'https://www.googleapis.com/auth/drive',
      prompt: interactive ? '' : 'none',
      callback: r => { if (r.error) return ko(r); token = r.access_token; setTimeout(() => { token = null; }, (r.expires_in - 60) * 1000); ok(); },
      error_callback: ko,
    });
    tokenClient.requestAccessToken();
  });
}
async function ensureToken() {
  if (token) return;
  try { await signIn(false); } catch (e) { await signIn(true); }
}
async function gfetch(url, opt = {}) {
  await ensureToken();
  opt.headers = Object.assign({ Authorization: 'Bearer ' + token }, opt.headers || {});
  const r = await fetch(url, opt);
  if (r.status === 401) { token = null; await ensureToken(); opt.headers.Authorization = 'Bearer ' + token; return fetch(url, opt); }
  return r;
}
async function findFile() {
  const q = encodeURIComponent(`name='${CONFIG.FILE_NAME}' and trashed=false`);
  const r = await gfetch(`${API}/files?q=${q}&fields=files(id,version,owners(displayName))&spaces=drive&includeItemsFromAllDrives=true&supportsAllDrives=true`);
  const j = await r.json();
  return (j.files || [])[0] || null;
}
async function createFile(db) {
  // dossier
  const qf = encodeURIComponent(`name='${CONFIG.FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  let f = (await (await gfetch(`${API}/files?q=${qf}&fields=files(id)`)).json()).files?.[0];
  if (!f) f = await (await gfetch(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: CONFIG.FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) })).json();
  const meta = { name: CONFIG.FILE_NAME, parents: [f.id], mimeType: 'application/json' };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', new Blob([JSON.stringify(db)], { type: 'application/json' }));
  const r = await gfetch(`${UPLOAD}/files?uploadType=multipart&fields=id,version`, { method: 'POST', body: form });
  return r.json();
}
/* Charge depuis Drive. Renvoie null si aucun fichier n'existe encore. */
export async function loadDrive() {
  const f = await findFile();
  if (!f) return null;
  fileId = f.id; remoteVersion = f.version;
  const r = await gfetch(`${API}/files/${fileId}?alt=media`);
  return r.json();
}
export async function initDrive(seed) {
  let db = await loadDrive();
  if (!db) { const f = await createFile(seed); fileId = f.id; remoteVersion = f.version; db = seed; }
  return db;
}
async function remoteChanged() {
  if (!fileId) return false;
  const r = await gfetch(`${API}/files/${fileId}?fields=version`);
  const j = await r.json();
  return j.version !== remoteVersion;
}
export async function refreshIfChanged() {
  if (store.mode !== 'drive' || !fileId || saveTimer) return null;
  try { if (await remoteChanged()) return loadDrive(); } catch (e) {}
  return null;
}
async function saveDrive(db) {
  if (await remoteChanged()) {
    setStatus('conflict');
    return;
  }
  const r = await gfetch(`${UPLOAD}/files/${fileId}?uploadType=media&fields=version`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(db) });
  if (!r.ok) throw new Error('save ' + r.status);
  remoteVersion = (await r.json()).version;
}
export async function forceSave(db) { remoteVersion = null; const r = await gfetch(`${API}/files/${fileId}?fields=version`); remoteVersion = (await r.json()).version; return saveNow(db); }

/* ---------- Commun ---------- */
async function saveNow(db) {
  saveTimer = null;
  saveLocal(db);
  if (store.mode !== 'drive') { setStatus('saved'); return; }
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
