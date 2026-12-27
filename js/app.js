/* Suivi maison : application principale (onglets, calculs, formulaires). */
import { VERSION, DATE, NOTES } from './version.js';
import { tokenValid, store, loadLocal, save, signIn, openDrive, createDrive, pickDrive, loadDrive, refreshIfChanged, forceSave, remoteVersionIsKnown, forgetFile } from './store.js';
import { seed } from './data.js';
import { Editor } from './editor.js';
import { ICONS } from './icons.js';
import { linkySync, veoliaSync, veoliaLogin, veoliaConnecte, veoliaDeconnecter, veoliaMemoriser } from './linky.js';
import { meteoSync, meteoLocal, nuit, COL } from './meteo.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
let db = migrate(loadLocal() || seed());

/* ---------- Dates ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const fmtDay = d => `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`;
const relDay = d => { const n = Math.round((d - today()) / 864e5); return n === 0 ? "aujourd'hui" : n === 1 ? 'demain' : n === -1 ? 'hier' : n < 0 ? `il y a ${-n} jours` : fmtDay(d); };
const num = (v, dec = 0) => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: dec, minimumFractionDigits: 0 });

function migrate(d) {
  const s = seed();
  delete d.decheterie;
  for (const k of Object.keys(s)) if (d[k] === undefined) d[k] = s[k];
  for (const k of Object.keys(s.nets)) if (!d.nets[k]) d.nets[k] = s.nets[k];
  /* Si le schéma d'eau est encore l'exemple d'origine (jamais modifié), on le remplace par ta vraie nourrice. */
  const w = d.nets.eau;
  if (w && w.nodes.length === 13 && w.nodes.some(n => n.note === 'Exemple à remplacer par ta nourrice') && w.nodes.some(n => n.name === 'Réducteur 3 bar')) d.nets.eau = s.nets.eau;
  /* Tableau électrique encore à l'état d'exemple : on met ton vrai tableau. */
  const el = d.nets.elec;
  if (el && el.nodes.some(n => n.name === 'Différentiel type A') && el.nodes.some(n => n.note === 'Exemple à remplacer par ton tableau') && el.nodes.length === 10) d.nets.elec = s.nets.elec;
  /* Première version de la nourrice (avant tes précisions du 19/12), jamais modifiée : on la remplace aussi. */
  const v4 = 'Arrivée eau froide|Nourrice eau froide|À identifier|À identifier|Lave-linge|À identifier|WC|À identifier|Évier|Sortie en bout|Chauffe-eau|Nourrice eau chaude|À identifier|À identifier|Lavabo|À identifier';
  if (w && w.nodes.map(n => n.name).join('|') === v4) d.nets.eau = s.nets.eau;
  return d;
}
function changed() { save(db); }

/* ---------- Consommations ---------- */
const UNIT = { elec: 'kWh', eau: 'm³' };
/* Répartit la conso entre deux relevés sur les mois, au prorata des jours. */
function monthly(kind) {
  const r = [...db.conso[kind]].sort((a, b) => a.d.localeCompare(b.d)), m = {}, cov = {}, lm = {}, lc = {};
  for (let i = 1; i < r.length; i++) {
    const d0 = parse(r[i - 1].d), d1 = parse(r[i].d), tot = Number(r[i].v) - Number(r[i - 1].v), days = Math.round((d1 - d0) / 864e5);
    if (days <= 0 || tot < 0) continue;
    for (let d = new Date(d0); d < d1; d = addDays(d, 1)) { const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; m[k] = (m[k] || 0) + tot / days; cov[k] = (cov[k] || 0) + 1; }
  }
  /* On ne garde que les mois couverts à 90 % ou plus par les relevés : un mois à moitié relevé fausserait la comparaison. */
  /* Électricité : les journées du Linky remplacent les relevés à la main quand elles couvrent le mois. */
  if (kind === 'elec' && db.linky?.days) for (const [d, v] of Object.entries(db.linky.days)) { const k = d.slice(0, 7); lm[k] = (lm[k] || 0) + v; lc[k] = (lc[k] || 0) + 1; }
  /* Eau : pareil avec les journées Veolia (en litres → m³). */
  if (kind === 'eau' && db.veolia?.days) for (const [d, v] of Object.entries(db.veolia.days)) { const k = d.slice(0, 7); lm[k] = (lm[k] || 0) + v / 1000; lc[k] = (lc[k] || 0) + 1; }
  for (const k in lm) { const [y, mo] = k.split('-').map(Number); if (lc[k] >= new Date(y, mo, 0).getDate() * 0.9) { m[k] = lm[k]; cov[k] = lc[k]; } }
  for (const k in m) { const [y, mo] = k.split('-').map(Number); if (cov[k] < new Date(y, mo, 0).getDate() * 0.9) delete m[k]; }
  return m;
}
const mk = (y, mo) => `${y}-${pad(mo + 1)}`;
function barsSVG(cur, prev, col, col2, unit, w = 320, h = 200) {
  const max = Math.max(1, ...cur.filter(v => v != null), ...prev.filter(v => v != null));
  const step = niceStep(max), top = Math.ceil(max / step) * step, L = 34, B = h - 22, cw = (w - L - 4) / 12, bw = cw * 0.36;
  let s = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="Consommation par mois en ${unit}">`;
  for (let v = 0; v <= top; v += step) { const y = B - (v / top) * (B - 8); s += `<line x1="${L}" x2="${w}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${L - 4}" y="${y + 4}" text-anchor="end" class="ax">${num(v)}</text>`; }
  for (let i = 0; i < 12; i++) {
    const x = L + i * cw + cw * 0.1;
    if (prev[i] != null) { const hh = (prev[i] / top) * (B - 8); s += `<rect x="${x}" y="${B - hh}" width="${bw}" height="${hh}" fill="${col2}"><title>${MOIS[i]} année précédente : ${num(prev[i])} ${unit}</title></rect>`; }
    if (cur[i] != null) { const hh = (cur[i] / top) * (B - 8); s += `<rect x="${x + bw + 1}" y="${B - hh}" width="${bw}" height="${hh}" fill="${col}"><title>${MOIS[i]} : ${num(cur[i])} ${unit}</title></rect>`; }
    s += `<text x="${x + bw}" y="${h - 6}" text-anchor="middle" class="ax">${'JFMAMJJASOND'[i]}</text>`;
  }
  return s + '</svg>';
}
function niceStep(max) { const p = Math.pow(10, Math.floor(Math.log10(max))); for (const k of [1, 2, 2.5, 5, 10]) if (max / (k * p) <= 5) return k * p; return 10 * p; }
const COLORS = { elec: ['#0a5cff', '#0a3fb0', '#9db7f5'], eau: ['#0a5cff', '#0a3fb0', '#9db7f5'] };
function lastMonths(kind, n) {
  const m = monthly(kind), out = [], t = today();
  for (let i = n; i >= 1; i--) { const d = new Date(t.getFullYear(), t.getMonth() - i, 1); out.push({ d, v: m[mk(d.getFullYear(), d.getMonth())] ?? null, prev: m[mk(d.getFullYear() - 1, d.getMonth())] ?? null }); }
  return out;
}

/* ---------- Collectes / déchetterie / entretien ---------- */
function nextCollecte(c, from = today()) {
  const ref = c.ref ? parse(c.ref) : null;
  for (let i = 0; i < 70; i++) {
    const d = addDays(from, i);
    if (d.getDay() !== Number(c.jour)) continue;
    if (Number(c.freq) > 1 && ref) { const w = Math.round((d - ref) / (7 * 864e5)); if (((w % c.freq) + c.freq) % c.freq) continue; }
    return d;
  }
  return null;
}
function slots(str) {
  return String(str || '').split(/[,;/]|\bet\b/).map(s => s.trim()).map(s => s.match(/(\d{1,2})\s*[:h]?\s*(\d{2})?\s*[-–à]+\s*(\d{1,2})\s*[:h]?\s*(\d{2})?/)).filter(Boolean)
    .map(m => [Number(m[1]) * 60 + Number(m[2] || 0), Number(m[3]) * 60 + Number(m[4] || 0)]);
}
const hm = m => `${Math.floor(m / 60)}h${m % 60 ? pad(m % 60) : ''}`;
/* Jours fériés en France (fixes + Pâques, Ascension, Pentecôte). */
function easter(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return new Date(y, mo - 1, da); }
const feriesCache = {};
function ferie(d) {
  const y = d.getFullYear();
  if (!feriesCache[y]) { const p = easter(y); feriesCache[y] = new Set(['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25', ...[1, 39, 50].map(n => { const x = addDays(p, n); return `${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; })]); }
  return feriesCache[y].has(`${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
}
function saison(d) { const i = db.decheteriesInfo, md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; return md >= i.eteDebut && md <= i.eteFin ? 'ete' : 'hiver'; }
function dechSlots(x, d) { if (d.getDay() === 0 || ferie(d)) return []; return slots((x[saison(d)] || {})[d.getDay()]); }
/* Où puis-je aller maintenant ? Renvoie l'état d'une déchetterie : ouverte, ouvre plus tard, ou prochaine ouverture. */
function dechStatus(x, now = new Date()) {
  const last = Number(db.decheteriesInfo.dernierAcces) || 0, mins = now.getHours() * 60 + now.getMinutes(), t = today();
  for (const [a, b] of dechSlots(x, t)) {
    if (mins >= a && mins < b - last) return { open: true, wait: 0, txt: `Ouverte jusqu'à ${hm(b)}`, sub: last ? `dernier accès ${hm(b - last)}` : '' };
    if (mins < a) return { open: false, wait: a - mins, txt: `Ouvre aujourd'hui à ${hm(a)}`, sub: `jusqu'à ${hm(b)}` };
  }
  for (let i = 1; i <= 21; i++) { const d = addDays(t, i), s = dechSlots(x, d); if (s.length) return { open: false, wait: i * 1440 + s[0][0] - mins, txt: `Fermée · rouvre ${i === 1 ? 'demain' : JOURS[d.getDay()] + (i > 6 ? ' ' + d.getDate() + ' ' + MOIS[d.getMonth()] : '')} à ${hm(s[0][0])}`, sub: '' }; }
  return { open: false, wait: Infinity, txt: 'Pas d\'horaires', sub: '' };
}
const due = e => e.dernier ? (() => { const d = parse(e.dernier); d.setMonth(d.getMonth() + Number(e.mois || 12)); return d; })() : null;

/* Prénom affiché dans « Sorti par … » : réglé sur chaque appareil, sinon tiré de l'adresse Google. */
function prenom() { try { const p = localStorage.getItem('suivi-maison-prenom'); if (p) return p; } catch (e) {} const m = (store.me || '').split('@')[0].replace(/[0-9._-]+/g, ' ').trim(); return m ? m.replace(/^./, c => c.toUpperCase()) : 'Quelqu\'un'; }
function nettoyerSortis() { const lim = ymd(addDays(today(), -60)); for (const k in db.sortis || {}) if (k.split('|')[1] < lim) delete db.sortis[k]; }
/* Lien Google Agenda : événement récurrent la veille à 19h, avec la notification de l'agenda. */
function agendaUrl(c) {
  const d = nextCollecte(c); if (!d) return '';
  const v = addDays(d, c.veille !== false ? -1 : 0), h = c.veille !== false ? '190000' : '070000', h2 = c.veille !== false ? '191500' : '071500', day = `${v.getFullYear()}${pad(v.getMonth() + 1)}${pad(v.getDate())}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `Sortir ${c.nom}`, dates: `${day}T${h}/${day}T${h2}`, ctz: 'Europe/Paris', recur: `RRULE:FREQ=WEEKLY;INTERVAL=${Number(c.freq) || 1}`, details: `Collecte ${c.veille !== false ? 'demain matin' : 'ce matin'}. Une fois sorti, valide dans l'appli Ma maison : ${location.origin + location.pathname}#accueil` });
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
function upcoming(days = 30) {
  const ev = [], end = addDays(today(), days);
  for (const c of db.collectes) { let d = nextCollecte(c); while (d && d <= end) { ev.push({ d, type: 'collecte', c, txt: c.nom }); d = nextCollecte(c, addDays(d, 1)); } }
  for (const e of db.entretien) { const d = due(e); if (d && d <= end) ev.push({ d, type: 'entretien', e, txt: e.nom }); }
  return ev.sort((a, b) => a.d - b.d);
}

/* ---------- Vues ---------- */
const TABS = { accueil: renderAccueil, consos: renderConsos, meteo: () => renderMeteoTab(), reseaux: renderReseaux, calendrier: renderCalendrier, infos: renderInfos, reglages: renderReglages };
function route() {
  const t = (location.hash.slice(1) || 'accueil');
  const tab = TABS[t] ? t : 'accueil';
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === tab));
  if (tab !== 'reseaux') parkEditors();
  onResize = null;
  TABS[tab]();
  view.focus({ preventScroll: true });
}
addEventListener('hashchange', route);
/* Lien « Prix … · modifier » : ouvre Réglages directement sur la carte des prix. */
let allerAuxPrix = false;
document.addEventListener('click', e => { if (e.target.closest('[data-prix]')) { e.preventDefault(); allerAuxPrix = true; if (location.hash === '#reglages') route(); else location.hash = '#reglages'; } });

function renderAccueil() {
  const t = today(), alerts = [];
  for (const c of db.collectes) {
    const d = nextCollecte(c); if (!d) continue; const n = Math.round((d - t) / 864e5);
    /* Rappel « sortir le bac » + validation « C'est fait », visible par vous deux (fichier Drive partagé). */
    if ((n === 1 && c.veille !== false) || n === 0) {
      const key = c.id + '|' + ymd(d), done = (db.sortis || {})[key];
      const titre = n === 1 ? `Ce soir : sortir ${esc(c.nom)}` : `Collecte aujourd'hui : ${esc(c.nom)}`;
      alerts.push(done
        ? `<div class="card alert ${done.skip ? 'skip' : 'done'}"><b>${esc(c.nom)} : ${done.skip ? 'pas sorti cette fois (pas besoin)' : 'sorti'}</b><span>${done.skip ? 'Décidé' : 'Fait'} par ${esc(done.par)}, ${relDay(parse(done.a.slice(0, 10)))} à ${done.a.slice(11, 16).replace(':', 'h')}</span><button type="button" class="link-btn" data-undo="${esc(key)}">Annuler</button></div>`
        : `<div class="card alert" style="--c:${esc(c.couleur || '#EF9F27')}"><b>${titre}</b><span>${n === 1 ? 'Collecte demain matin' : (c.veille !== false ? 'Normalement sorti hier soir' : 'À sortir ce matin')}</span><div class="acts2"><button type="button" class="primary" data-sorti="${esc(key)}">C'est fait</button><button type="button" data-skip="${esc(key)}">Pas besoin</button></div></div>`);
    }
  }
  const ent = db.entretien.map(e => ({ e, d: due(e) })).filter(x => x.d && x.d <= addDays(t, 14)).sort((a, b) => a.d - b.d);
  const dechs = db.decheteries.map(x => ({ x, s: dechStatus(x) })).sort((p, q) => p.s.wait - q.s.wait), tFerie = ferie(t);
  const nextC = db.collectes.map(c => ({ c, d: nextCollecte(c) })).filter(x => x.d).sort((a, b) => a.d - b.d).slice(0, 3);
  /* 7 derniers jours glissants (Linky / Veolia), sinon les mois. */
  const septJours = kind => {
    const D = (kind === 'elec' ? db.linky?.days : db.veolia?.days) || {}, ks = Object.keys(D).sort(); if (!ks.length) return '';
    const fin = parse(ks[ks.length - 1]), jours = Array.from({ length: 7 }, (_, i) => addDays(fin, i - 6)), v = jours.map(d => D[ymd(d)] ?? null);
    const p = kind === 'elec' ? prix() : prixEau(), U = kind === 'elec' ? 'kWh' : 'L', fmt = x => p ? eur(x * p) : `${num(x, kind === 'elec' ? 1 : 0)} ${U}`;
    const tot = v.reduce((a, x) => a + (x || 0), 0), avant = jours.map(d => D[ymd(addDays(d, -7))]).filter(x => x != null);
    const delta = avant.length >= 6 ? Math.round((tot / avant.reduce((a, x) => a + x, 0) - 1) * 100) : null, max = Math.max(...v.filter(x => x != null), 0.001), [, c2, c3] = COLORS[kind];
    return `<a class="card link" href="#consos" data-kind="${kind}"><div class="ch"><b>${kind === 'elec' ? 'Électricité' : 'Eau'}</b><b>${fmt(tot)}</b></div>
      <div class="mini">${v.map((x, i) => `<i style="height:${x != null ? Math.max(4, x / max * 100) : 2}%;background:${i === 6 ? c2 : c3}" title="${fmtDay(jours[i])} : ${x != null ? fmt(x) : '—'}"></i>`).join('')}</div>
      <div class="mini-l">${jours.map(d => `<span>${'DLMMJVS'[d.getDay()]}</span>`).join('')}</div>
      <span class="muted small">7 derniers jours${delta != null ? ` · ${delta > 0 ? '+' : ''}${delta} % par rapport aux 7 jours d'avant` : ''}</span>${kind === 'elec' ? linkyLine() + froidLine() : veoliaLine()}</a>`;
  };
  const consoCard = kind => {
    const sj = septJours(kind); if (sj) return sj;
    const m = lastMonths(kind, 6), withV = m.filter(x => x.v != null), last = withV[withV.length - 1], [c1, c2, c3] = COLORS[kind];
    if (!withV.length) return `<a class="card link" href="#consos" data-kind="${kind}"><div class="ch"><b>${kind === 'elec' ? 'Électricité' : 'Eau'}</b></div><span class="muted">${kind === 'elec' && db.linky?.url ? 'Le Linky remplira cette carte dès la première récupération.' : kind === 'eau' && db.veolia?.on ? 'Veolia remplira cette carte dès la première récupération.' : 'Pas encore de mois complet. Saisis ton index le 1er du mois pour voir ta conso.'}</span>${kind === 'elec' ? linkyLine() : veoliaLine()}</a>`;
    const max = Math.max(...withV.map(x => x.v));
    const delta = last.prev ? Math.round((last.v - last.prev) / last.prev * 100) : null;
    return `<a class="card link" href="#consos" data-kind="${kind}"><div class="ch"><b>${kind === 'elec' ? 'Électricité' : 'Eau'}</b><b>${num(last.v, kind === 'eau' ? 1 : 0)} ${UNIT[kind]}</b></div>
      <div class="mini">${m.map((x, i) => `<i style="height:${x.v ? Math.max(4, x.v / max * 100) : 2}%;background:${i === m.length - 1 ? c2 : c3}" title="${MOIS[x.d.getMonth()]} : ${x.v ? num(x.v) : '—'}"></i>`).join('')}</div>
      <span class="muted">${MOIS[last.d.getMonth()]} ${last.d.getFullYear()}${delta != null ? ` · ${delta > 0 ? '+' : ''}${delta} % par rapport à l'an dernier` : ''}</span>${kind === 'elec' ? linkyLine() + froidLine() : veoliaLine()}</a>`;
  };
  view.innerHTML = `
    <h1>Bonjour</h1><p class="muted big">${fmtDay(t).replace(/^./, c => c.toUpperCase())}</p>
    <div class="grid">
      <section class="col">
        ${meteoCard()}
        ${alerts.join('')}
        ${dechs.length ? `<a class="card link" href="#calendrier"><div class="ch"><b>Déchetteries</b><span class="muted small">${saison(t) === 'ete' ? 'horaires d\'été' : 'horaires d\'hiver'}</span></div>
          ${tFerie ? '<span class="warn small">Jour férié : toutes les déchetteries sont fermées.</span>' : ''}
          ${dechs.map(({ x, s }) => `<span class="dech"><i class="dot" style="background:${s.open ? 'var(--green)' : 'var(--line)'}"></i><span><b>${esc(x.nom)}</b><br><span class="${s.open ? 'ok' : 'muted'} small">${s.txt}${s.sub ? ' · ' + s.sub : ''}</span></span></span>`).join('')}</a>` : ''}
        ${nextC.length ? `<a class="card link" href="#calendrier"><b>Prochaines collectes</b>${nextC.map(x => `<span class="row-i"><i class="dot" style="background:${esc(x.c.couleur || '#888')}"></i>${esc(x.c.nom)} <span class="muted">· ${relDay(x.d)}</span></span>`).join('')}</a>`
          : `<a class="card link empty" href="#calendrier"><b>Collectes et déchetterie</b><span class="muted">Ajoute tes jours de ramassage et les horaires de la déchetterie pour avoir les rappels ici.</span></a>`}
        ${ent.map(x => `<a class="card link" href="#calendrier"><b>${esc(x.e.nom)}</b><span class="${x.d < t ? 'warn' : 'muted'}">${x.d < t ? 'En retard depuis ' : 'Prévu '}${relDay(x.d)}</span></a>`).join('')}
      </section>
      <section class="col">${consoCard('elec')}${consoCard('eau')}
      </section>
    </div>`;
  view.querySelectorAll('[data-kind]').forEach(a => a.onclick = () => { consoKind = a.dataset.kind; });
  bindGoto();
  const marquer = (key, skip) => { const n = new Date(); (db.sortis ||= {})[key] = { par: prenom(), a: `${ymd(n)}T${pad(n.getHours())}:${pad(n.getMinutes())}`, ...(skip ? { skip: true } : {}) }; nettoyerSortis(); changed(); renderAccueil(); };
  view.querySelectorAll('[data-sorti]').forEach(b => b.onclick = () => marquer(b.dataset.sorti, false));
  view.querySelectorAll('[data-skip]').forEach(b => b.onclick = () => marquer(b.dataset.skip, true));
  view.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => { delete db.sortis[b.dataset.undo]; changed(); renderAccueil(); });
}

/* Ligne d'état du Linky : conso d'hier, ou l'erreur à corriger. */
function veoliaLine() {
  const V = db.veolia; if (!V?.on) return '';
  if (V.error) return `<span class="small err">Veolia : ${esc(V.error)}</span>`;
  const ks = Object.keys(V.days || {}).sort(), d = ks[ks.length - 1]; if (!d) return '<span class="small muted">Veolia : en attente de la première récupération.</span>';
  const p = prixEau(); return `<span class="small">Veolia · ${relDay(parse(d)).replace(/^./, c => c.toUpperCase())} : <b>${p ? eur(V.days[d] * p) + '</b> (' + num(V.days[d]) + ' L)' : num(V.days[d]) + ' L</b>'}</span>`;
}
function linkyLine() {
  const L = db.linky; if (!L?.url) return '';
  if (L.error) return `<span class="warn small">Linky : ${esc(L.error)}</span>`;
  const ds = Object.keys(L.days || {}).sort(); if (!ds.length) return '<span class="muted small">Linky : première récupération après 8 h.</span>';
  const d = ds[ds.length - 1]; const p = prix(); return `<span class="small">Linky · ${relDay(parse(d)).replace(/^./, c => c.toUpperCase())} : <b>${p ? eur(L.days[d] * p) + '</b> (' + num(L.days[d], 1) + ' kWh)' : num(L.days[d], 1) + ' kWh</b>'}</span>`;
}
/* ---------- Électricité au jour le jour (Linky) ---------- */
const prixEau = () => { const p = parseFloat(String(db.tarifs.eau || '').replace(',', '.')); return p > 0 ? p / 1000 : 0; }; // € par litre
const prix = () => { const p = parseFloat(String(db.tarifs.elec || '').replace(',', '.')); return p > 0 ? p : 0; };
const eur = v => v < 10 ? `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : `${num(v)} €`;
const short = d => `${JOURS[d.getDay()].slice(0, 3)}. ${d.getDate()} ${MOIS[d.getMonth()]}`;
/* Ton habitude pour un jour : la moyenne du même jour de la semaine sur les 6 semaines d'avant. */
function habitude(days, d) {
  const v = [1, 2, 3, 4, 5, 6].map(w => days[ymd(addDays(d, -7 * w))]).filter(x => x != null);
  return v.length >= 2 ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
/* Heures creuses saisies dans Réglages (« 22h30-6h30 », plusieurs plages possibles) → numéros de demi-heures. */
function hcSet() {
  const set = new Set();
  for (const m of String(db.tarifs.hc || '').matchAll(/(\d{1,2})\s*[h:]?\s*(\d{2})?\s*[-–à]+\s*(\d{1,2})\s*[h:]?\s*(\d{2})?/g)) {
    const a = Math.round((Number(m[1]) * 60 + Number(m[2] || 0)) / 30) % 48, b = Math.round((Number(m[3]) * 60 + Number(m[4] || 0)) / 30) % 48;
    for (let i = a; i !== b; i = (i + 1) % 48) set.add(i);
  }
  return set;
}
const hh = slot => `${Math.floor(slot / 2)} h${slot % 2 ? ' 30' : ''}`;
function journeeType() {
  const C = db.linky?.curve || {}, ks = Object.keys(C).sort().slice(-7);
  if (!ks.length) return null;
  const avg = Array.from({ length: 48 }, (_, i) => { const v = ks.map(k => C[k][i]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; });
  const all = ks.flatMap(k => C[k]).filter(x => x != null).sort((a, b) => a - b);
  const veille = all[Math.floor(all.length * 0.1)] || 0;
  let pic = 0; avg.forEach((v, i) => { if (v > avg[pic]) pic = i; });
  return { avg, veille, pic, n: ks.length };
}
function bars14(list, hab, unit, w) {
  const h = 150, B = h - 20, max = Math.max(1, ...list.map(x => x.v ?? 0), ...hab.map(x => x ?? 0)) * 1.08, bw = w / list.length;
  let s = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="Les 14 derniers jours">`;
  list.forEach((x, i) => {
    const X = i * bw + 3, W = bw - 6;
    if (x.v != null) { const H = x.v / max * (B - 4), hi = hab[i] != null && x.v > hab[i] * 1.12; s += `<rect x="${X}" y="${B - H}" width="${W}" height="${H}" rx="4" class="${hi ? 'b-hi' : 'b-lo'}${x.sel ? ' b-sel' : ''}" data-i="${i}"><title>${short(x.d)} : ${num(x.v, 2)} ${unit}</title></rect>`; }
    if (hab[i] != null) { const y = B - hab[i] / max * (B - 4); s += `<line x1="${X - 1}" x2="${X + W + 1}" y1="${y}" y2="${y}" class="hab"/>`; }
    s += `<text x="${X + W / 2}" y="${h - 4}" text-anchor="middle" class="ax${i === list.length - 1 ? ' strong' : ''}">${'DLMMJVS'[x.d.getDay()]}</text>`;
  });
  return s + '</svg>';
}
function courbeSVG(J, hc, w) {
  const h = 150, B = h - 20, L = 22, max = Math.max(0.5, ...J.avg) * 1.1, x = i => L + i * (w - L - 2) / 47, y = v => B - v / max * (B - 6);
  let s = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="Ma journée type, heure par heure">`;
  const cw = (w - L - 2) / 47; // une demi-heure
  for (let i = 0; i < 48; i++) if (hc.has(i) && !hc.has(i - 1)) { let j = i; while (hc.has(j + 1) && j < 47) j++; const a = Math.max(L, x(i) - cw / 2), b = Math.min(x(47), x(j) + cw / 2); s += `<rect x="${a}" y="2" width="${b - a}" height="${B - 2}" class="hc"/>`; }
  if (hc.size) { const f = [...hc].sort((a, b) => a - b)[0]; s += `<text x="${Math.max(L + 2, x(f))}" y="14" class="ax">heures creuses</text>`; }
  const step = max > 4 ? 2 : 1;
  for (let v = 0; v <= max; v += step) s += `<text x="0" y="${y(v) + 4}" class="ax">${v}</text>`;
  const pts = J.avg.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  s += `<polygon points="${x(0)},${B} ${pts} ${x(47)},${B}" class="c-area"/><polyline points="${pts}" class="c-line"/>`;
  s += `<rect x="${x(0)}" y="${y(J.veille)}" width="${x(47) - x(0)}" height="${B - y(J.veille)}" class="c-veille"/><text x="${x(30)}" y="${y(J.veille) - 4}" class="ax ink">veille</text>`;
  s += `<text x="${x(J.pic)}" y="${Math.max(12, y(J.avg[J.pic]) - 6)}" text-anchor="middle" class="ax ink">pic ${hh(J.pic)}</text>`;
  for (const hr of [0, 6, 12, 18]) s += `<text x="${x(hr * 2)}" y="${h - 4}" text-anchor="middle" class="ax">${hr}h</text>`;
  return s + `<text x="${x(47)}" y="${h - 4}" text-anchor="end" class="ax">24h</text></svg>`;
}
const MSG_COURBE = {
  script: 'Le script Google doit être mis à jour pour envoyer la conso par demi-heure (voir le fichier outils/linky-script.gs, puis Déployer › Gérer les déploiements › Nouvelle version).',
  enedis: "Enedis n'envoie pas encore ta conso par demi-heure. Dans ton espace client Enedis, active l'enregistrement de la consommation horaire : les journées arrivent ensuite dès le lendemain.",
  reseau: "Le script Google n'a pas répondu pour la journée type. Nouvel essai demain.",
  erreur: 'Conso API a refusé la demande de la journée type. Nouvel essai demain.'
};
/* Le haut de l'onglet électricité : hier, 14 jours, journée type, et quelques phrases. */
function dayCards(kind) {
  const elec = kind === 'elec', days = (elec ? db.linky?.days : db.veolia?.days) || {}, ks = Object.keys(days).sort(); if (!ks.length) return null;
  const U = elec ? 'kWh' : 'L', D = elec ? 1 : 0, q = (v, d = D) => `${num(v, d)} ${U}`;
  const p = elec ? prix() : prixEau(), u = p ? '€' : U, val = v => v == null ? null : p ? v * p : v, fmt = v => p ? eur(v) : q(v);
  const cher = p ? 'cher' : (elec ? 'gourmand' : 'gourmand en eau'), coute = p ? 'coûte' : 'consomme';
  const last = parse(ks[ks.length - 1]), v = days[ks[ks.length - 1]], hab = habitude(days, last);
  const delta = hab ? Math.round((v / hab - 1) * 100) : null, jn = JOURS[last.getDay()];
  const pill = delta == null ? '' : Math.abs(delta) < 5 ? `<span class="pill">Comme un ${jn} habituel</span>` : `<span class="pill">${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} % de ${delta > 0 ? 'plus' : 'moins'} qu'un ${jn} habituel</span>`;
  const list = Array.from({ length: 14 }, (_, i) => { const d = addDays(last, i - 13); return { d, v: val(days[ymd(d)]), kwh: days[ymd(d)] }; });
  const habs = list.map(x => val(habitude(days, x.d)));
  /* Quelques phrases simples. */
  const sum = (a, b) => { let t = 0, n = 0; for (let i = a; i < b; i++) { const x = days[ymd(addDays(last, -i))]; if (x != null) { t += x; n++; } } return n >= 6 ? t : null; };
  const w1 = sum(0, 7), w0 = sum(7, 14), pts = [];
  if (w1 != null) pts.push(`Ces 7 derniers jours : <b>${fmt(val(w1))}</b>${w0 != null ? `, soit ${fmt(val(Math.abs(w1 - w0)))} de ${w1 >= w0 ? 'plus' : 'moins'} que les 7 jours d'avant` : ''}.`);
  const we = [], sem = []; for (let i = 0; i < 28; i++) { const d = addDays(last, -i), x = days[ymd(d)]; if (x != null) ((d.getDay() % 6 === 0) ? we : sem).push(x); }
  if (we.length >= 4 && sem.length >= 10) { const dif = we.reduce((a, b) => a + b, 0) / we.length - sem.reduce((a, b) => a + b, 0) / sem.length; if (Math.abs(dif) >= (elec ? 0.5 : 10)) pts.push(`Un jour de week-end ${coute} <b>${dif > 0 ? '+' : '−'}${fmt(Math.abs(val(dif)))}</b> par rapport à un jour de semaine.`); }
  let top = null; for (let i = 0; i < 30; i++) { const d = addDays(last, -i), x = days[ymd(d)]; if (x != null && (!top || x > top.v)) top = { d, v: x }; }
  if (top) pts.push(`Jour le plus ${cher} des 30 derniers : <b>${short(top.d)}, ${fmt(val(top.v))}</b>.`);
  const J = elec ? journeeType() : null, hc = hcSet();
  if (J) { pts.push(`Pic de la journée vers <b>${hh(J.pic)}</b>.`); if (hc.size) { const t = J.avg.reduce((a, b) => a + b, 0), c = J.avg.reduce((a, b, i) => a + (hc.has(i) ? b : 0), 0); if (t) pts.push(`<b>${Math.round(c / t * 100)} %</b> de ta conso tombe en heures creuses.`); } }
  const err = elec ? db.linky.curveError : '';
  if (!elec) { const mo = ks.filter(k => k.slice(0, 7) === ks[ks.length - 1].slice(0, 7)); if (mo.length >= 3) pts.push(`En moyenne ce mois-ci : <b>${q(mo.reduce((a, k) => a + days[k], 0) / mo.length)}</b> par jour${p ? ` (${eur(mo.reduce((a, k) => a + days[k], 0) / mo.length * p)})` : ''}.`); }
  return {
    hero: `<div class="card hero"><span class="muted small">${relDay(last).replace(/^./, c => c.toUpperCase())} · ${fmtDay(last)}</span>
      <div class="bignum">${p ? eur(v * p) : q(v)}<em>${p ? q(v) : ''}</em></div>${pill}
      ${p ? `<button type="button" class="link-btn small" data-prix>Prix : ${num(elec ? p : p * 1000, 4)} € ${elec ? 'le kWh' : 'le m³'} · modifier</button>` : `<button type="button" class="link-btn small" data-prix>Ajoute le prix ${elec ? 'du kWh' : 'du m³'} pour voir les euros →</button>`}</div>`,
    j14: `<div class="card"><div class="ch"><b>Les 14 derniers jours</b><span class="muted small">${u} par jour</span></div><div id="j14"></div>
      <div class="legend small"><span><i class="lg-lo"></i>normal</span><span><i class="lg-hi"></i>au-dessus de l'habitude</span><span><i class="lg-hab"></i>ton habitude</span></div>
      <p class="muted small" id="j14d">Touche une barre pour voir le détail du jour.</p></div>`,
    jt: !elec ? '' : `<div class="card"><div class="ch"><b>Ma journée type</b><span class="muted small">${J ? `kW, moyenne ${J.n} jour${J.n > 1 ? 's' : ''}` : ''}</span></div>
      ${J ? `<div id="jt"></div><div class="veille"><b>${num(J.veille * 1000)} W</b> tournent jour et nuit${p ? `<br><span class="muted">≈ ${num(J.veille * 8760 * p)} € par an juste pour la veille</span>` : ''}</div>${hc.size ? '' : '<span class="muted small">Indique tes heures creuses dans Réglages pour les voir sur la courbe.</span>'}`
        : `<p class="muted small">${esc(MSG_COURBE[err] || 'Elle apparaîtra avec la prochaine récupération du Linky (le matin après 8 h).')}</p>`}</div>`,
    clair: pts.length ? `<div class="card"><b>En clair</b><ul class="pts">${pts.map(x => `<li>${x}</li>`).join('')}</ul></div>` : '',
    draw() {
      const c = $('#j14'); if (c) { c.innerHTML = bars14(list, habs, u, Math.max(280, c.clientWidth)); c.querySelectorAll('rect[data-i]').forEach(r => r.onclick = () => { const x = list[r.dataset.i], hb = habitude(days, x.d); c.querySelectorAll('.b-sel').forEach(e => e.classList.remove('b-sel')); r.classList.add('b-sel'); $('#j14d').innerHTML = `<b>${fmtDay(x.d)}</b> : ${q(x.kwh)}${p ? ' · <b>' + eur(x.kwh * p) + '</b>' : ''}${hb ? ` · habitude ${p ? eur(hb * p) : q(hb)}` : ''}`; }); }
      const t = $('#jt'); if (t && J) t.innerHTML = courbeSVG(J, hc, Math.max(280, t.clientWidth));
    }
  };
}
/* ---------- Météo (station Tuya) ---------- */
const TUYA_FIN_DEFAUT = '2027-01-26';
const deg = v => v == null ? '—' : `${num(v, 1)}`;
/* Température la plus basse dehors cette nuit (20 h hier → 9 h aujourd'hui). */
function minNuit(loc) {
  const H = loc.heures || {}, t = ymd(today()), h = ymd(addDays(today(), -1));
  const v = [...(H[h] || []).filter(r => r[0] >= '20:00'), ...(H[t] || []).filter(r => r[0] < '09:00')].map(r => r[COL.tout]).filter(x => x != null);
  return v.length ? Math.min(...v) : null;
}
function meteoAlertes(a, loc, accueil) {
  const out = [], mn = minNuit(loc), age = a?.t ? (Date.now() - a.t) / 36e5 : 0;
  if (a && (a.tout != null && a.tout <= 0.5 || mn != null && mn <= 0)) out.push(`<div class="m-alert"><span class="ic">❄️</span><div><b>${a.tout != null && a.tout <= 0.5 ? 'Il gèle dehors' : `Gel cette nuit (${deg(mn)} °C)`}</b><span class="muted small">Pense au robinet extérieur.</span> <button type="button" class="link-btn" data-goto="eau|extérieur">Voir dans le schéma d'eau →</button></div></div>`);
  if (a && !(a.tout != null && a.tout <= 0.5 || mn != null && mn <= 0) && a.tout != null && a.rosee != null && a.tout <= 3 && a.tout - a.rosee <= 2) out.push(`<div class="m-alert info"><span class="ic">🌫</span><div><b>Givre possible</b><span class="muted small">Température et point de rosée proches de 0 °C.</span></div></div>`);
  if (accueil && a?.hin != null && a.hin > 65) out.push(`<div class="m-alert info"><span class="ic">🪟</span><div><b>Humidité à ${num(a.hin)} % dedans : pense à aérer 10 minutes</b></div></div>`);
  if (a?.pile != null && a.pile < 20) out.push(`<div class="m-alert info"><span class="ic">🔋</span><div><b>Piles de la station faibles (${num(a.pile)} %)</b></div></div>`);
  if (age > 2) out.push(`<div class="m-alert info"><span class="ic">📡</span><div><b>La station n'a rien envoyé depuis ${age < 48 ? Math.round(age) + ' h' : Math.round(age / 24) + ' jours'}</b><span class="muted small">Vérifie son Wi-Fi et ses piles.</span></div></div>`);
  const fin = db.meteo?.tuyaFin || TUYA_FIN_DEFAUT, j = Math.round((parse(fin) - today()) / 864e5);
  if (db.linky?.url && a && j <= 10) out.push(`<div class="m-alert"><span class="ic">⏳</span><div><b>Accès gratuit Tuya : ${j < 0 ? 'terminé' : `à prolonger avant le ${fmtDay(parse(fin))}`}</b><span class="muted small">platform.tuya.com › Cloud › Cloud Services › IoT Core › View Details › Extend, puis mets la nouvelle date dans Réglages.</span></div></div>`);
  return out.join('');
}
function meteoCard() {
  const loc = meteoLocal(), a = loc.actuel; if (!a) return '';
  const mn = minNuit(loc), min = a.t ? Math.round((Date.now() - a.t) / 6e4) : null;
  return `<div class="card hero m-card"><div class="ch"><b>Météo à la maison</b><span class="muted small">${min == null ? '' : min < 2 ? "à l'instant" : min < 60 ? `il y a ${min} min` : `il y a ${Math.round(min / 60)} h`}</span></div>
    <div class="m-two"><a href="#meteo"><span class="m-lbl">Dehors</span><span class="m-t">${deg(a.tout)}<small> °C</small></span><span class="muted small">${a.hout != null ? num(a.hout) + ' %' : ''}${mn != null ? ' · min nuit ' + deg(mn) + ' °C' : ''}</span></a>
    <a href="#meteo"><span class="m-lbl">Dedans</span><span class="m-t">${deg(a.tin)}<small> °C</small></span><span class="muted small">${a.hin != null ? num(a.hin) + " % d'humidité" : ''}</span></a></div>
    <div class="m-chips">${a.vent != null ? `<span>💨 ${num(a.vent)} km/h${a.rafale ? ` · rafales ${num(a.rafale)}` : ''}</span>` : ''}${a.pluie24 != null ? `<span>🌧 ${num(a.pluie24, 1)} mm sur 24 h</span>` : ''}${a.p ? `<span>📈 ${num(a.p)} hPa</span>` : ''}</div>
    ${meteoAlertes(a, loc, true)}</div>`;
}
/* « Froid : +X € par rapport à un jour doux » quand on a assez de jours doux connus. */
function froidLine() {
  const J = db.meteo?.jours || {}, D = db.linky?.days || {}, p = prix();
  const doux = Object.keys(J).filter(k => J[k].toutMoy >= 12 && D[k] != null).map(k => D[k]);
  const ks = Object.keys(D).sort(), h = ks[ks.length - 1];
  if (doux.length < 3 || !h || !J[h] || J[h].toutMoy == null || J[h].toutMoy >= 8) return '';
  const extra = D[h] - doux.reduce((s, x) => s + x, 0) / doux.length;
  return extra > 0.5 ? `<span class="pill">▲ Froid (${deg(J[h].toutMoy)} °C) : +${p ? eur(extra * p) : num(extra, 1) + ' kWh'} par rapport à un jour doux</span>` : '';
}
function nuitSVG(rows, w) {
  const h = 150, B = h - 22, L = 26, pts = rows.filter(r => r.v != null); if (pts.length < 2) return '';
  const t0 = rows[0].x, t1 = Math.max(t0 + 6 * 60, rows[rows.length - 1].x), vs = pts.map(r => r.v);
  const lo = Math.floor(Math.min(...vs) - 0.5), hi = Math.ceil(Math.max(...vs) + 0.5);
  const x = m => L + (m - t0) / (t1 - t0) * (w - L - 4), y = v => 6 + (hi - v) / (hi - lo || 1) * (B - 6);
  let s = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="Température dedans depuis hier soir">`;
  const n0 = 22 * 60, n1 = 30 * 60; if (n1 > t0 && n0 < t1) s += `<rect x="${x(Math.max(n0, t0))}" y="2" width="${x(Math.min(n1, t1)) - x(Math.max(n0, t0))}" height="${B - 2}" class="hc"/><text x="${x(Math.max(n0, t0)) + 4}" y="14" class="ax">nuit</text>`;
  for (let v = lo; v <= hi; v++) s += `<text x="0" y="${y(v) + 4}" class="ax">${v}°</text>`;
  s += `<polyline points="${pts.map(r => `${x(r.x).toFixed(1)},${y(r.v).toFixed(1)}`).join(' ')}" class="m-line"/>`;
  for (let m = Math.ceil(t0 / 240) * 240; m <= t1; m += 240) s += `<text x="${x(m)}" y="${h - 4}" text-anchor="middle" class="ax">${(m / 60) % 24}h</text>`;
  return s + '</svg>';
}
const hmMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
/* Lien vers un appareil dans les schémas (ex. robinet extérieur). */
function bindGoto() {
  view.querySelectorAll('[data-goto]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); const [k, q] = b.dataset.goto.split('|'); netKind = k; netQuery = q; location.hash = '#reseaux'; if (location.hash === '#reseaux') route(); });
}
/* ---------- Onglet Météo : tuiles + courbe de la mesure choisie ---------- */
let meteoFocus = 'temp', meteoPeriode = 'jour';
const BLEU = 'var(--blue)', ROUGE = '#e6261f', BLEU_C = 'light-dark(#9db7f5,#3d5a9e)', JAUNE = '#f2a516';
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = d => d == null ? '' : POINTS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
const uvNiveau = u => u == null ? '' : u < 3 ? 'faible' : u < 6 ? 'modéré' : u < 8 ? 'élevé' : u < 11 ? 'très élevé' : 'extrême';
function boussole(d, size) {
  const c = size / 2, r = c - 4, a = d * Math.PI / 180, k = r - 12;
  const lab = [['N', 0], ['E', 90], ['S', 180], ['O', 270]].map(([l, g]) => `<text x="${c + Math.sin(g * Math.PI / 180) * (r - 8)}" y="${c - Math.cos(g * Math.PI / 180) * (r - 8) + 3.5}" text-anchor="middle" class="ax strong">${l}</text>`).join('');
  /* La flèche montre d'où vient le vent (point) et où il va (trait). */
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" class="chart"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--line)" stroke-width="2"/>${lab}
    <line x1="${c + Math.sin(a) * k}" y1="${c - Math.cos(a) * k}" x2="${c - Math.sin(a) * k}" y2="${c + Math.cos(a) * k}" stroke="var(--blue)" stroke-width="3" stroke-linecap="round"/><circle cx="${c + Math.sin(a) * k}" cy="${c - Math.cos(a) * k}" r="4" fill="var(--blue)"/></svg>`;
}
/* Relevés des dernières 24 h (fichier local), x en minutes depuis il y a 24 h. */
function dernieres24h(loc) {
  const H = loc.heures || {}, fin = Date.now(), out = [];
  for (const [d, rows] of Object.entries(H)) for (const r of rows) {
    const [y, m, j] = d.split('-').map(Number), t = new Date(y, m - 1, j, +r[0].slice(0, 2), +r[0].slice(3, 5)).getTime();
    if (t > fin - 864e5 && t <= fin + 6e5) out.push({ x: (t - (fin - 864e5)) / 6e4, t, r });
  }
  return out.sort((a, b) => a.t - b.t);
}
/* Graphique générique : lignes, barres et plages min-max. */
function graphe(w, h, o) {
  const B = h - (o.sansAxes ? 4 : 20), L = o.sansAxes ? 2 : 30, n = o.n, X = i => L + (n > 1 ? i * (w - L - 6) / (n - 1) : (w - L) / 2);
  const vals = [...(o.lignes || []).flatMap(s => s.v), ...(o.barres ? o.barres.v : []), ...(o.plages || []).flatMap(p => [...p.lo, ...p.hi])].filter(v => v != null);
  if (!vals.length) return '<p class="muted small">Pas encore de données pour cette période.</p>';
  let lo = Math.min(...vals), hi = Math.max(...vals); if (o.zero) lo = Math.min(0, lo); const pad = (hi - lo) * 0.12 || 1; if (!o.zero) lo -= pad; hi += pad;
  const Y = v => 6 + (hi - v) / (hi - lo) * (B - 6), pas = (hi - lo) / 3;
  let s = `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img">`;
  if (!o.sansAxes) for (let k = 0; k <= 3; k++) { const v = lo + pas * k; s += `<line x1="${L}" x2="${w}" y1="${Y(v)}" y2="${Y(v)}" class="grid-l"/><text x="0" y="${Y(v) + 4}" class="ax">${num(v, hi - lo < 6 ? 1 : 0)}</text>`; }
  const bw = Math.max(3, Math.min(14, (w - L) / n * 0.6));
  if (o.barres) o.barres.v.forEach((v, i) => { if (v) s += `<rect x="${X(i) - bw / 2}" y="${Y(v)}" width="${bw}" height="${Y(lo) - Y(v)}" rx="2" style="fill:${o.barres.c}"/>`; });
  (o.plages || []).forEach((p, j) => p.lo.forEach((a, i) => { const b = p.hi[i]; if (a != null && b != null) s += `<rect x="${X(i) - bw / 2 + (j ? bw / 2 + 1 : -bw / 2 - 1) / 2}" y="${Y(b)}" width="${bw / 1.6}" height="${Math.max(3, Y(a) - Y(b))}" rx="3" style="fill:${p.c}"/>`; }));
  (o.lignes || []).forEach(l => { const pts = l.v.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean); if (pts.length > 1) s += `<polyline points="${pts.join(' ')}" style="fill:none;stroke:${l.c};stroke-width:2.2;stroke-linejoin:round"${l.pointille ? ' stroke-dasharray="4 3"' : ''}/>`; });
  (o.etiquettes || []).forEach(([i, t]) => { s += `<text x="${X(i)}" y="${h - 4}" text-anchor="middle" class="ax">${t}</text>`; });
  return s + '</svg>';
}
const METEO = {
  temp: { t: '🌡 Températures', u: '°C', h: r => [{ v: r.map(x => x.r[COL.tout]), c: BLEU, n: 'dehors' }, { v: r.map(x => x.r[COL.tin]), c: ROUGE, n: 'dedans' }], j: J => ({ plages: [{ lo: J.map(x => x?.toutMin), hi: J.map(x => x?.toutMax), c: BLEU, n: 'dehors' }, { lo: J.map(x => x?.tinMin), hi: J.map(x => x?.tinMax), c: ROUGE, n: 'dedans' }] }) },
  ressenti: { t: '🤒 Ressenti et rosée', u: '°C', h: r => [{ v: r.map(x => x.r[COL.tout]), c: BLEU, n: 'température' }, { v: r.map(x => x.r[COL.ressenti]), c: JAUNE, n: 'ressenti' }, { v: r.map(x => x.r[COL.rosee]), c: BLEU_C, n: 'point de rosée', pointille: true }], j: J => ({ plages: [{ lo: J.map(x => x?.toutMin), hi: J.map(x => x?.toutMax), c: BLEU, n: 'dehors' }] }) },
  hum: { t: '💧 Humidité', u: '%', h: r => [{ v: r.map(x => x.r[COL.hout]), c: BLEU, n: 'dehors' }, { v: r.map(x => x.r[COL.hin]), c: ROUGE, n: 'dedans' }], j: J => ({ lignes: [{ v: J.map(x => x?.houtMoy), c: BLEU, n: 'dehors (moyenne)' }, { v: J.map(x => x?.hinMoy), c: ROUGE, n: 'dedans (moyenne)' }] }) },
  pluie: { t: '🌧 Pluie', u: 'mm', zero: true, barres: true, h: r => ({ v: pluieParReleve(r), c: BLEU_C, n: 'mm par demi-heure' }), j: J => ({ barres: { v: J.map(x => x?.pluie), c: BLEU_C, n: 'mm par jour' } }) },
  vent: { t: '💨 Vent', u: 'km/h', zero: true, h: r => [{ v: r.map(x => x.r[COL.vent]), c: BLEU, n: 'moyen' }, { v: r.map(x => x.r[COL.rafale]), c: BLEU_C, n: 'rafales' }], j: J => ({ barres: { v: J.map(x => x?.rafaleMax), c: BLEU_C, n: 'rafale max' }, lignes: [{ v: J.map(x => x?.ventMoy), c: BLEU, n: 'vent moyen' }] }) },
  pression: { t: '📈 Pression', u: 'hPa', h: r => [{ v: r.map(x => x.r[COL.p]), c: BLEU, n: 'pression' }], j: J => ({ lignes: [{ v: J.map(x => x?.pMoy), c: BLEU, n: 'moyenne du jour' }] }) },
  uv: { t: '☀️ UV', u: '', zero: true, h: r => [{ v: r.map(x => x.r[COL.uv]), c: JAUNE, n: 'indice UV' }], j: J => ({ barres: { v: J.map(x => x?.uvMax), c: JAUNE, n: 'UV max' } }) },
  lum: { t: '🔆 Lumière', u: '', zero: true, h: r => [{ v: r.map(x => x.r[COL.lum]), c: JAUNE, n: 'lumière' }], j: J => ({ barres: { v: J.map(x => x?.lumMax), c: JAUNE, n: 'max du jour' } }) }
};
/* Pluie par relevé : la valeur « 1 h » si la station la donne, sinon la hausse du cumul 24 h. */
function pluieParReleve(r) {
  return r.map((x, i) => { const h1 = x.r[COL.pluie1h]; if (h1 != null) return h1 / 2; const a = x.r[COL.pluie24], b = r[i - 1]?.r[COL.pluie24]; return a != null && b != null && a > b ? Math.round((a - b) * 10) / 10 : 0; });
}
function detailMeteo(loc, w) {
  const M = METEO[meteoFocus] || METEO.temp;
  let o, legende;
  if (meteoPeriode === 'jour') {
    const r = dernieres24h(loc); if (r.length < 2) return '<p class="muted small">La courbe se remplit au fil des relevés (toutes les 30 minutes).</p>';
    const d = M.h(r); o = Array.isArray(d) ? { lignes: d } : { barres: d };
    o.n = r.length; o.etiquettes = [];
    let last = -1; r.forEach((x, i) => { const hh = new Date(x.t).getHours(); if (hh % 6 === 0 && hh !== last && new Date(x.t).getMinutes() < 30) { o.etiquettes.push([i, hh + 'h']); last = hh; } });
    legende = Array.isArray(d) ? d : [d];
  } else {
    const nb = meteoPeriode === 'semaine' ? 7 : 30, jours = Array.from({ length: nb }, (_, i) => addDays(today(), i - nb));
    const J = jours.map(d => db.meteo?.jours?.[ymd(d)]); o = M.j(J); o.n = nb;
    o.etiquettes = jours.map((d, i) => [i, nb === 7 ? 'DLMMJVS'[d.getDay()] : d.getDate()]).filter((_, i) => nb === 7 || i % 5 === 0);
    legende = [...(o.lignes || []), ...(o.plages || []), ...(o.barres ? [o.barres] : [])];
  }
  o.zero = M.zero;
  return graphe(w, 160, o) + `<div class="legend small">${legende.map(l => `<span><i style="background:${l.c}"></i>${l.n}</span>`).join('')}${M.u ? `<span class="muted">${M.u}</span>` : ''}</div>`;
}
function tuilesMeteo(a, loc) {
  const r = dernieres24h(loc), il3h = r.filter(x => x.t <= Date.now() - 3 * 36e5 + 15 * 6e4 && x.r[COL.p] != null).pop();
  const dp = a.p != null && il3h ? a.p - il3h.r[COL.p] : null;
  const tendance = dp == null ? '' : dp >= 1.5 ? `↗ +${num(dp, 1)} hPa en 3 h · beau temps qui s'installe` : dp <= -4 ? `↘ ${num(dp, 1)} hPa en 3 h · pluie ou vent probables` : dp <= -1.5 ? `↘ ${num(dp, 1)} hPa en 3 h · temps qui se dégrade` : 'stable sur 3 h';
  const pluies = pluieParReleve(r), iPl = pluies.map((v, i) => v > 0 ? i : -1).filter(i => i >= 0).pop();
  const derniere = iPl != null ? Math.round((Date.now() - r[iPl].t) / 36e5) : null;
  const hin = a.hin, humChip = hin == null ? '' : hin > 65 ? '<span class="chip r">dedans : trop humide</span>' : hin < 35 ? '<span class="chip w">dedans : trop sec</span>' : hin >= 40 && hin <= 60 ? '<span class="chip g">dedans : idéal</span>' : '<span class="chip">dedans : correct</span>';
  const ecart = a.tout != null && a.rosee != null ? a.tout - a.rosee : null;
  const uvMax = max0(r.map(x => x.r[COL.uv]));
  const tile = (k, html) => METEO[k] ? `<button type="button" class="m-tile${meteoFocus === k ? ' on' : ''}" data-mf="${k}">${html}</button>` : '';
  return `<div class="m-tiles">
    ${tile('hum', `<span class="m-lbl">💧 Humidité</span><span class="m-v">${a.hout != null ? num(a.hout) : '—'}<small> % dehors</small></span><span class="m-v s">${hin != null ? num(hin) : '—'}<small> % dedans</small></span>${humChip}`)}
    ${tile('vent', `<span class="m-lbl">💨 Vent</span><span class="m-row">${a.dir != null ? boussole(a.dir, 56) : ''}<span><span class="m-v">${a.vent != null ? num(a.vent) : '—'}<small> km/h</small></span><span class="muted small">${a.rafale != null ? 'rafales ' + num(a.rafale) : ''}${a.dir != null ? `<br>du ${cardinal(a.dir)}` : ''}</span></span></span>`)}
    ${tile('pluie', `<span class="m-lbl">🌧 Pluie</span><span class="m-v">${a.pluie24 != null ? num(a.pluie24, 1) : '—'}<small> mm</small></span><span class="muted small">sur 24 h${a.pluieRate ? ` · ${num(a.pluieRate, 1)} mm/h maintenant` : ''}</span>${derniere != null ? `<span class="chip">dernière pluie : ${derniere < 1 ? 'en cours' : 'il y a ' + derniere + ' h'}</span>` : ''}`)}
    ${tile('pression', `<span class="m-lbl">📈 Pression</span><span class="m-v">${a.p != null ? num(a.p) : '—'}<small> hPa</small></span><span class="muted small">${tendance}</span>`)}
    ${tile('uv', `<span class="m-lbl">☀️ UV</span><span class="m-v">${a.uv != null ? num(a.uv) : '—'}<small> ${uvNiveau(a.uv)}</small></span><span class="muted small">${uvMax != null ? `max sur 24 h : ${num(uvMax)}` : ''}</span><span class="m-bar"><i style="width:${Math.min(100, (a.uv || 0) / 11 * 100)}%"></i></span>`)}
    ${a.lum != null ? tile('lum', `<span class="m-lbl">🔆 Lumière</span><span class="m-v">${num(a.lum, 1)}<small> ${esc(a.lumUnite === 'wm2' ? 'W/m²' : a.lumUnite || '')}</small></span><span class="muted small">${a.lum === 0 ? 'nuit' : ''}</span>`) : ''}
    ${tile('ressenti', `<span class="m-lbl">🤒 Ressenti · rosée</span><span class="m-v">${a.ressenti != null ? deg(a.ressenti) : '—'}<small> °C ressenti</small></span><span class="muted small">point de rosée ${a.rosee != null ? deg(a.rosee) + ' °C' : '—'}${ecart != null && ecart <= 2 ? (a.tout <= 3 ? ' · givre possible' : ' · brouillard possible') : ''}</span>`)}
    <div class="m-tile static"><span class="m-lbl">🔋 Station</span><span class="m-v">${a.pile != null ? num(a.pile) : '—'}<small> %</small></span><span class="muted small">piles du capteur extérieur</span></div>
  </div>`;
}
const max0 = a => { const v = a.filter(x => x != null); return v.length ? Math.max(...v) : null; };
function renderMeteoTab() {
  const loc = meteoLocal(), a = loc.actuel, H = loc.heures || {}, t = ymd(today()), hier = ymd(addDays(today(), -1));
  const r24 = dernieres24h(loc), touts = r24.filter(x => new Date(x.t) >= today()).map(x => x.r[COL.tout]).filter(v => v != null);
  const n = nuit(H[hier], H[t]) || db.meteo?.jours?.[t]?.nuit;
  const mois = t.slice(0, 7), nuits = Object.entries(db.meteo?.jours || {}).filter(([k, v]) => k.startsWith(mois) && v.nuit).map(([, v]) => v.nuit.perte);
  const moyN = nuits.length ? nuits.reduce((s, x) => s + x, 0) / nuits.length : null;
  const age = a?.t ? Math.round((Date.now() - a.t) / 6e4) : null;
  view.innerHTML = `<h1>Météo</h1>
    ${!a ? `<div class="card"><b>Station météo</b><p class="muted">${esc(loc.error || (db.linky?.url ? 'Récupération des mesures…' : 'Règle d\'abord le Linky automatique dans Réglages : la station passe par le même script Google.'))}</p></div>` : `
    <p class="muted">Station du jardin · relevé ${age < 2 ? "à l'instant" : age < 60 ? `il y a ${age} min` : `il y a ${Math.round(age / 60)} h`}</p>
    <div class="grid"><section class="col">
      <button type="button" class="card hero m-hero${meteoFocus === 'temp' ? ' on' : ''}" data-mf="temp">
        <span class="m-two"><span><span class="m-lbl">Dehors</span><span class="m-t big">${deg(a.tout)}<small> °C</small></span><span class="muted small">${a.ressenti != null ? `Ressenti ${deg(a.ressenti)} °C · ` : ''}${touts.length ? `min ${deg(Math.min(...touts))} / max ${deg(Math.max(...touts))}` : ''}</span></span>
        <span style="text-align:right"><span class="m-lbl">Dedans</span><span class="m-t">${deg(a.tin)}<small> °C</small></span><span class="muted small">${n ? `min ${deg(n.matin)} cette nuit` : ''}</span></span></span>
        <span id="m-spark" class="m-spark"></span></button>
      ${meteoAlertes(a, loc, false)}
      ${tuilesMeteo(a, loc)}
    </section><section class="col">
      <div class="card" id="m-detail-card"><div class="ch"><b>${METEO[meteoFocus].t}</b></div>
        <div class="seg small-seg">${[['jour', '24 h'], ['semaine', '7 jours'], ['mois', 'Mois']].map(([k, l]) => `<button type="button" data-mp="${k}" class="${meteoPeriode === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div id="m-detail"></div></div>
      <div class="card"><div class="ch"><b>La nuit dernière</b><span class="muted small">température dedans</span></div><div id="m-nuit"></div>
        ${n ? `<p>La maison a perdu <b>${num(n.perte, 1)} °C</b> entre 22 h et le matin${n.dehors != null ? `, avec ${deg(n.dehors)} °C dehors` : ''}.</p>` : '<p class="muted small">Le calcul de la nuit apparaîtra demain matin (il faut un relevé vers 22 h puis au petit matin).</p>'}
        <span class="muted small">${moyN != null ? `Moyenne de ${MOIS[today().getMonth()]} : ${num(moyN, 1)} °C sur ${nuits.length} nuit${nuits.length > 1 ? 's' : ''}. ` : ''}Plus ce chiffre baisse au fil des travaux, mieux la maison est isolée.</span></div>
    </section></div>`}`;
  const rowsNuit = [...(H[hier] || []).filter(x => x[0] >= '20:00').map(x => ({ x: hmMin(x[0]), v: x[COL.tin] })), ...(H[t] || []).map(x => ({ x: 1440 + hmMin(x[0]), v: x[COL.tin] }))];
  const draw = () => {
    const c = $('#m-nuit'); if (c) c.innerHTML = nuitSVG(rowsNuit, Math.max(280, c.clientWidth)) || '<p class="muted small">Pas encore assez de relevés depuis hier soir.</p>';
    const d = $('#m-detail'); if (d) d.innerHTML = detailMeteo(loc, Math.max(280, d.clientWidth));
    const sp = $('#m-spark'); if (sp) { const v = r24.map(x => x.r[COL.tout]); sp.innerHTML = v.filter(x => x != null).length > 1 ? graphe(Math.max(260, sp.clientWidth), 56, { n: v.length, lignes: [{ v, c: BLEU }], sansAxes: true }) : ''; }
  };
  draw(); onResize = draw; bindGoto();
  view.querySelectorAll('[data-mf]').forEach(b => b.onclick = () => { meteoFocus = b.dataset.mf; renderMeteoTab(); if (innerWidth < 900) $('#m-detail-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  view.querySelectorAll('[data-mp]').forEach(b => b.onclick = () => { meteoPeriode = b.dataset.mp; renderMeteoTab(); });
}
let consoKind = 'elec', consoYear = today().getFullYear(), showAll = false, onResize = null;
addEventListener('resize', () => onResize && onResize());
function renderConsos() {
  if (consoKind === 'meteo') consoKind = 'elec';
  const k = consoKind, m = monthly(k), u = UNIT[k], [c1, c2, c3] = COLORS[k], y = consoYear;
  const cur = Array.from({ length: 12 }, (_, i) => m[mk(y, i)] ?? null), prev = Array.from({ length: 12 }, (_, i) => m[mk(y - 1, i)] ?? null);
  const tot = cur.reduce((a, v) => a + (v || 0), 0), n = cur.filter(v => v != null).length;
  const totPrevSame = prev.reduce((a, v, i) => a + (cur[i] != null && v != null ? v : 0), 0), totCurSame = cur.reduce((a, v, i) => a + (v != null && prev[i] != null ? v : 0), 0);
  const delta = totPrevSame ? Math.round((totCurSame - totPrevSame) / totPrevSame * 100) : null;
  const price = parseFloat(String(db.tarifs[k]).replace(',', '.'));
  const list = [...db.conso[k]].sort((a, b) => b.d.localeCompare(a.d));
  const LK = dayCards(k);
  const autoCard = k === 'elec' ? `<div class="card"><b>Linky automatique</b>${linkyLine()}<span class="muted small">Les journées arrivent chaque matin depuis Enedis.</span></div>`
    : `<div class="card"><b>Veolia automatique</b>${veoliaLine()}<span class="muted small">Le compteur télérelevé envoie une fois par jour ; Veolia publie avec au moins un jour de retard.</span></div>`;
  const annee = `<div class="year"><button type="button" id="y-prev" aria-label="Année précédente">‹</button><b>${y}</b><button type="button" id="y-next" aria-label="Année suivante">›</button></div>
        <div class="kpis">
          <div class="kpi"><span>Total ${y}</span><b>${n ? num(tot, k === 'eau' ? 1 : 0) + ' ' + u : '—'}</b>${n && price ? `<em>≈ ${num(tot * price)} €</em>` : ''}</div>
          <div class="kpi"><span>Moyenne / mois</span><b>${n ? num(tot / n, k === 'eau' ? 1 : 0) + ' ' + u : '—'}</b></div>
          <div class="kpi"><span>Par rapport à ${y - 1}</span><b class="${delta > 0 ? 'warn' : delta < 0 ? 'ok' : ''}">${delta == null ? '—' : (delta > 0 ? '+' : '') + delta + ' %'}</b><em>sur les mêmes mois</em></div>
        </div>
        <div class="card"><div class="legend"><span><i style="background:${c1}"></i>${y}</span><span><i style="background:${c3}"></i>${y - 1}</span><span class="muted">${u} par mois</span></div>
          ${list.length < 2 && !LK ? `<p class="muted">Saisis au moins deux relevés d'index (le mieux : le 1er de chaque mois). L'appli calcule ta conso mois par mois ; un mois apparaît quand il est couvert par tes relevés.</p>` : ''}
          <div id="chart"></div></div>`;
  const releves = `<form class="card" id="f-rel"><b>Nouveau relevé</b>
          <label for="r-d">Date du relevé</label><input id="r-d" type="date" value="${ymd(today())}" required>
          <label for="r-v">Index du compteur (${u})</label><input id="r-v" type="number" step="any" inputmode="decimal" required placeholder="${k === 'elec' ? '12450' : '842,5'}">
          <p class="err" id="r-err"></p><button type="submit" class="primary">Enregistrer le relevé</button></form>
        <div class="card"><b>Relevés enregistrés</b>${list.length ? `<ul class="list">${(showAll ? list : list.slice(0, 8)).map(r => `<li><span>${fmtDay(parse(r.d))} ${parse(r.d).getFullYear()}</span><span>${num(r.v, 2)} ${u}</span><button type="button" class="x" data-del="${esc(r.d)}" aria-label="Supprimer ce relevé">×</button></li>`).join('')}</ul>${list.length > 8 ? `<button type="button" id="r-all">${showAll ? 'Voir moins' : `Voir les ${list.length} relevés`}</button>` : ''}` : '<p class="muted">Aucun relevé pour l\'instant.</p>'}</div>`;
  view.innerHTML = `
    <h1>Consommations</h1>
    <div class="seg" role="tablist"><button type="button" data-k="elec" class="${k === 'elec' ? 'on' : ''}">Électricité</button><button type="button" data-k="eau" class="${k === 'eau' ? 'on' : ''}">Eau</button></div>
    ${LK ? `<div class="grid">
      <section class="col">${LK.hero}${LK.j14}${LK.jt}${LK.clair}</section>
      <section class="col"><h2 class="sub">Mois par mois</h2>${annee}
        ${autoCard}
        <details class="card"><summary><b>Relevés à la main</b> <span class="muted small">(seulement pour les mois sans ${k === 'elec' ? 'Linky' : 'Veolia'})</span></summary>${releves}</details>
      </section></div>` : `<div class="grid">
      <section class="col">${annee}</section>
      <section class="col">
        ${k === 'elec' && db.linky?.url ? `<div class="card"><b>Linky automatique</b>${linkyLine()}<span class="muted small">Les journées arrivent chaque matin depuis Enedis. Les relevés à la main ne servent plus que pour les mois sans données Linky.</span></div>` : ''}
        ${k === 'eau' && db.veolia?.on ? autoCard : ''}
        ${releves}
      </section>
    </div>`}`;
  const drawChart = () => { const c = $('#chart'); if (c) c.innerHTML = barsSVG(cur, prev, c1, c3, u, Math.max(280, c.clientWidth), 230); };
  drawChart(); LK && LK.draw(); onResize = () => { drawChart(); LK && LK.draw(); };
  $('#r-all') && ($('#r-all').onclick = () => { showAll = !showAll; renderConsos(); });
  view.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { consoKind = b.dataset.k; renderConsos(); });
  $('#y-prev').onclick = () => { consoYear--; renderConsos(); }; $('#y-next').onclick = () => { consoYear++; renderConsos(); };
  $('#f-rel').onsubmit = e => {
    e.preventDefault(); const d = $('#r-d').value, v = parseFloat(String($('#r-v').value).replace(',', '.'));
    if (!d || isNaN(v)) { $('#r-err').textContent = 'Indique une date et un index.'; return; }
    const arr = db.conso[k].filter(r => r.d !== d); arr.push({ d, v }); arr.sort((a, b) => a.d.localeCompare(b.d));
    const i = arr.findIndex(r => r.d === d);
    if ((i > 0 && arr[i - 1].v > v) || (i < arr.length - 1 && arr[i + 1].v < v)) { $('#r-err').textContent = 'Cet index est incohérent avec les relevés voisins (un compteur ne recule pas).'; return; }
    db.conso[k] = arr; changed(); renderConsos();
  };
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { db.conso[k] = db.conso[k].filter(r => r.d !== b.dataset.del); changed(); renderConsos(); });
}

/* Réseaux : les trois éditeurs restent en mémoire pour garder zoom et position. */
const editors = {}, pool = document.createElement('div');
let netKind = 'internet';
function parkEditors() { for (const k in editors) pool.appendChild(editors[k].host); }
/* Recherche dans les schémas : « four », « lave-linge », « WC »… */
const NETS = { internet: 'Internet', elec: 'Électricité', eau: 'Eau' };
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let netQuery = '';
function parentOf(k, n) { const l = db.nets[k].links.find(x => x.b === n.id); return l ? db.nets[k].nodes.find(x => x.id === l.a) : null; }
function actionFor(k, n) {
  const p = parentOf(k, n), pn = p ? p.name : '';
  if (k === 'elec') {
    if (n.t === 'disj') { const m = String(n.repere || '').match(/^(\d+)-(\d+)$/); return `Couper le disjoncteur ${n.calibre ? n.calibre + ' A' : ''}${m ? ` : rangée ${m[1]}, ${m[2]}${m[2] === '1' ? 'er' : 'e'} en partant de la gauche` : n.repere ? ' (repère ' + n.repere + ')' : ''}${p ? `. Pour couper toute la rangée : ${pn}` : ''}`; }
    if (n.t === 'diff') return 'Coupe toute la rangée de disjoncteurs qui est dessous';
    return p ? `Alimenté par : ${pn}${p.repere ? ' (' + p.repere + ')' : ''}` : '';
  }
  if (k === 'eau') {
    if (n.repere && /^E[FC]/.test(n.repere)) return `Fermer la vanne ${n.repere} sur la ${pn.toLowerCase() || 'nourrice'}`;
    if (n.t === 'vanne') return 'Fermer cette vanne coupe tout ce qui est en aval';
    return p ? `Alimenté par : ${pn}` : '';
  }
  return p ? `Relié à : ${pn}` : '';
}
function searchNets(q) {
  const words = norm(q).split(/\s+/).filter(Boolean), out = [];
  if (!words.length) return out;
  for (const k of Object.keys(NETS)) for (const n of db.nets[k].nodes) {
    const hay = norm([n.name, n.note, n.repere, n.calibre && n.calibre + 'a', (ICONS[k][n.t] || {}).n].join(' '));
    if (words.every(w => hay.includes(w))) out.push({ k, n });
  }
  return out;
}
function renderReseaux() {
  view.innerHTML = `<h1>Réseaux</h1>
    <div class="netsearch"><input id="net-q" type="search" autocomplete="off" placeholder="Que veux-tu couper ? four, lave-linge, WC…" aria-label="Rechercher dans les schémas" value="${esc(netQuery)}"><div id="net-res" class="net-res"></div></div>
    <div class="seg"><button type="button" data-n="internet">Internet</button><button type="button" data-n="elec">Électricité</button><button type="button" data-n="eau">Eau</button></div>
    <div id="ed-slot"></div>`;
  const show = (k, focusIds, jump = false) => {
    netKind = k; view.querySelectorAll('[data-n]').forEach(b => b.classList.toggle('on', b.dataset.n === k));
    parkEditors();
    if (!editors[k]) { const host = document.createElement('div'); host.className = 'ed'; const ed = new Editor(host, k, { get: () => db.nets[k], set: v => { db.nets[k] = v; }, changed }); ed.host = host; editors[k] = ed; $('#ed-slot').appendChild(host); ed.draw(); requestAnimationFrame(() => ed.fit()); }
    else { $('#ed-slot').appendChild(editors[k].host); editors[k].draw(); }
    const res = searchNets(netQuery).filter(r => r.k === k).map(r => r.n.id);
    requestAnimationFrame(() => { editors[k].highlight(focusIds || res, !!(focusIds || res.length), jump); if (jump) editors[k].stage.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  };
  const list = () => {
    const res = searchNets(netQuery), box = $('#net-res');
    if (!netQuery.trim()) { box.innerHTML = ''; return; }
    box.innerHTML = res.length ? res.slice(0, 12).map((r, i) => `<button type="button" class="hit" data-i="${i}"><span class="tag">${NETS[r.k]}</span><b>${esc(r.n.name)}${r.n.qty > 1 ? ' (x' + r.n.qty + ')' : ''}</b><span class="muted small">${esc(actionFor(r.k, r.n))}</span></button>`).join('')
      : '<p class="muted small">Rien trouvé. Vérifie le nom donné à l\'appareil dans le schéma.</p>';
    box.querySelectorAll('.hit').forEach(b => b.onclick = () => { const r = res[b.dataset.i]; show(r.k, [r.n.id], true); });
  };
  $('#net-q').oninput = e => {
    netQuery = e.target.value; list();
    const res = searchNets(netQuery), here = res.filter(r => r.k === netKind);
    if (!here.length && res.length) show(res[0].k); else if (editors[netKind]) editors[netKind].highlight(here.map(r => r.n.id), here.length > 0);
  };
  view.querySelectorAll('[data-n]').forEach(b => b.onclick = () => show(b.dataset.n));
  show(netKind); list();
}

function renderCalendrier() {
  const ev = upcoming(30), i = db.decheteriesInfo;
  view.innerHTML = `<h1>Calendrier</h1>
  <div class="grid">
    <section class="col">
      <div class="card"><b>Les 30 prochains jours</b>${ev.length ? `<ul class="list">${ev.map(x => `<li><span class="row-i"><i class="dot" style="background:${x.type === 'collecte' ? esc(x.c.couleur || '#888') : '#8a3ffc'}"></i>${esc(x.txt)}</span><span class="muted">${relDay(x.d)}</span></li>`).join('')}</ul>` : '<p class="muted">Rien de prévu. Ajoute tes collectes et tes entretiens.</p>'}</div>
      <div class="card"><b>Collectes des déchets</b>
        <ul class="list">${db.collectes.map(c => `<li><span class="row-i"><i class="dot" style="background:${esc(c.couleur || '#888')}"></i>${esc(c.nom)}</span><span class="muted">le ${JOURS[c.jour]}${Number(c.freq) > 1 ? `, toutes les ${c.freq} semaines` : ''}</span><a class="btn small-btn" href="${esc(agendaUrl(c))}" target="_blank" rel="noopener">Rappel Agenda</a><button type="button" class="x" data-dc="${esc(c.id)}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
        <form id="f-col" class="sub-form"><b>Ajouter une collecte</b>
          <label for="c-nom">Bac ou type de déchet</label><input id="c-nom" required placeholder="Bac jaune (tri)">
          <label for="c-jour">Jour de ramassage</label><select id="c-jour">${JOURS.map((j, i) => `<option value="${i}"${i === 2 ? ' selected' : ''}>${j}</option>`).join('')}</select>
          <label for="c-freq">Fréquence</label><select id="c-freq"><option value="1">Chaque semaine</option><option value="2">Toutes les 2 semaines</option><option value="4">Toutes les 4 semaines</option></select>
          <label for="c-ref">Une date de ramassage connue (pour les fréquences de 2 ou 4 semaines)</label><input id="c-ref" type="date">
          <label for="c-col">Couleur</label><select id="c-col"><option value="#EF9F27">Jaune</option><option value="#5E5E5E">Gris / noir</option><option value="#3B6D11">Vert</option><option value="#185FA5">Bleu</option><option value="#993C1D">Marron</option></select>
          <label class="check"><input type="checkbox" id="c-veille" checked> Me rappeler de le sortir la veille au soir</label>
          <p class="err" id="c-err"></p><button type="submit">Ajouter</button></form></div>
    </section>
    <section class="col">
      <form class="card" id="f-dech"><b>Déchetteries</b>
        <p class="muted small">Horaires par jour, par exemple « 8h-12h, 14h-18h ». Laisse vide les jours de fermeture. Les dimanches et jours fériés sont fermés automatiquement.</p>
        ${db.decheteries.map(x => `<details class="dx"><summary><b>${esc(x.nom)}</b> <span class="muted small">· ${dechStatus(x).txt}</span></summary>
          <label for="dn-${x.id}">Nom</label><input id="dn-${x.id}" value="${esc(x.nom)}">
          <label for="da-${x.id}">Adresse</label><input id="da-${x.id}" value="${esc(x.adresse)}">
          <div class="hgrid"><span></span><b class="small">Hiver</b><b class="small">Été</b>
          ${[1, 2, 3, 4, 5, 6].map(i => `<span class="small">${JOURS[i]}</span><input id="dh-${x.id}-${i}" value="${esc(x.hiver[i])}" aria-label="${JOURS[i]} hiver"><input id="de-${x.id}-${i}" value="${esc(x.ete[i])}" aria-label="${JOURS[i]} été">`).join('')}</div>
          <button type="button" class="x-txt" data-dd="${esc(x.id)}">Supprimer cette déchetterie</button></details>`).join('')}
        <button type="button" id="d-add">Ajouter une déchetterie</button>
        <div class="hrow2"><label for="d-es">Début de l'été (jj/mm)</label><input id="d-es" value="${esc(i.eteDebut.split('-').reverse().join('/'))}"><label for="d-ef">Fin de l'été (jj/mm)</label><input id="d-ef" value="${esc(i.eteFin.split('-').reverse().join('/'))}"><label for="d-la">Dernier accès avant fermeture (min)</label><input id="d-la" type="number" min="0" value="${esc(i.dernierAcces)}"></div>
        <label for="d-note">Note</label><textarea id="d-note" rows="2">${esc(i.note)}</textarea>
        <button type="submit">Enregistrer</button><p class="ok small" id="d-ok"></p></form>
      <div class="card"><b>Entretien de la maison</b>
        <ul class="list">${db.entretien.map(e => { const dd = due(e); return `<li class="ent"><span><b>${esc(e.nom)}</b><br><span class="muted small">Tous les ${e.mois} mois · ${e.dernier ? 'fait le ' + fmtDay(parse(e.dernier)) + ' ' + parse(e.dernier).getFullYear() : 'jamais noté'}${dd ? ` · prochain : <span class="${dd < today() ? 'warn' : ''}">${relDay(dd)}</span>` : ''}</span></span><span class="acts"><button type="button" data-done="${esc(e.id)}">Fait aujourd'hui</button><button type="button" class="x" data-de="${esc(e.id)}" aria-label="Supprimer">×</button></span></li>`; }).join('')}</ul>
        <form id="f-ent" class="sub-form"><b>Ajouter un entretien</b>
          <label for="e-nom">Quoi</label><input id="e-nom" required placeholder="Ramonage">
          <label for="e-mois">Tous les combien de mois</label><input id="e-mois" type="number" min="1" value="12">
          <label for="e-der">Dernière fois (si tu la connais)</label><input id="e-der" type="date">
          <button type="submit">Ajouter</button></form></div>
    </section>
  </div>`;
  $('#f-col').onsubmit = e => {
    e.preventDefault(); const freq = Number($('#c-freq').value);
    if (freq > 1 && !$('#c-ref').value) { $('#c-err').textContent = 'Indique une date de ramassage connue pour caler les semaines.'; return; }
    db.collectes.push({ id: 'c' + Date.now(), nom: $('#c-nom').value.trim(), jour: Number($('#c-jour').value), freq, ref: $('#c-ref').value, couleur: $('#c-col').value, veille: $('#c-veille').checked });
    changed(); renderCalendrier();
  };
  view.querySelectorAll('[data-dc]').forEach(b => b.onclick = () => { db.collectes = db.collectes.filter(c => c.id !== b.dataset.dc); changed(); renderCalendrier(); });
  const readDech = () => {
    for (const x of db.decheteries) { x.nom = $('#dn-' + x.id).value.trim() || x.nom; x.adresse = $('#da-' + x.id).value; for (const j of [1, 2, 3, 4, 5, 6]) { x.hiver[j] = $(`#dh-${x.id}-${j}`).value; x.ete[j] = $(`#de-${x.id}-${j}`).value; } }
    const md = v => { const m = String(v).match(/(\d{1,2})\D+(\d{1,2})/); return m ? `${pad(m[2])}-${pad(m[1])}` : null; };
    i.eteDebut = md($('#d-es').value) || i.eteDebut; i.eteFin = md($('#d-ef').value) || i.eteFin; i.dernierAcces = Math.max(0, Number($('#d-la').value) || 0); i.note = $('#d-note').value;
  };
  $('#f-dech').onsubmit = e => { e.preventDefault(); readDech(); changed(); renderCalendrier(); $('#d-ok').textContent = 'Horaires enregistrés.'; };
  $('#d-add').onclick = () => { readDech(); db.decheteries.push({ id: 'd' + Date.now(), nom: 'Nouvelle déchetterie', adresse: '', hiver: {}, ete: {} }); changed(); renderCalendrier(); const all = view.querySelectorAll('details.dx'); all[all.length - 1].open = true; };
  view.querySelectorAll('[data-dd]').forEach(b => b.onclick = () => { readDech(); db.decheteries = db.decheteries.filter(x => x.id !== b.dataset.dd); changed(); renderCalendrier(); });
  $('#f-ent').onsubmit = e => { e.preventDefault(); db.entretien.push({ id: 'e' + Date.now(), nom: $('#e-nom').value.trim(), mois: Math.max(1, Number($('#e-mois').value) || 12), dernier: $('#e-der').value }); changed(); renderCalendrier(); };
  view.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { db.entretien.find(x => x.id === b.dataset.done).dernier = ymd(today()); changed(); renderCalendrier(); });
  view.querySelectorAll('[data-de]').forEach(b => b.onclick = () => { db.entretien = db.entretien.filter(x => x.id !== b.dataset.de); changed(); renderCalendrier(); });
}

const CATS = ['Contacts', 'Garanties et notices', 'Codes et accès', 'Notes'];
let infoQ = '';
function renderInfos() {
  const q = infoQ.toLowerCase(), items = db.infos.filter(i => !q || (i.titre + ' ' + i.texte).toLowerCase().includes(q));
  view.innerHTML = `<h1>Infos maison</h1>
  <div class="grid"><section class="col">
    <input id="i-q" type="search" placeholder="Rechercher (plombier, garantie four…)" value="${esc(infoQ)}" aria-label="Rechercher">
    ${CATS.map(c => { const l = items.filter(i => i.cat === c); return `<div class="card"><b>${c}</b>${l.length ? `<ul class="list">${l.map(i => `<li class="info"><span><b>${esc(i.titre)}</b>${i.date ? ` <span class="${parse(i.date) < today() ? 'warn' : 'muted'} small">· ${c.startsWith('Garanties') ? 'fin de garantie ' : ''}${fmtDay(parse(i.date))} ${parse(i.date).getFullYear()}</span>` : ''}<br><span class="pre">${esc(i.texte)}</span>${i.lien ? `<br><a href="${esc(i.lien)}" target="_blank" rel="noopener">Ouvrir le document</a>` : ''}</span><button type="button" class="x" data-di="${esc(i.id)}" aria-label="Supprimer">×</button></li>`).join('')}</ul>` : '<p class="muted small">Rien pour l\'instant.</p>'}</div>`; }).join('')}
  </section><section class="col">
    <form class="card" id="f-info"><b>Ajouter une info</b>
      <label for="i-cat">Catégorie</label><select id="i-cat">${CATS.map(c => `<option>${c}</option>`).join('')}</select>
      <label for="i-t">Titre</label><input id="i-t" required placeholder="Plombier : Martin">
      <label for="i-x">Détails</label><textarea id="i-x" rows="4" placeholder="Téléphone, adresse, modèle, numéro de série…"></textarea>
      <label for="i-d">Date (fin de garantie, échéance…)</label><input id="i-d" type="date">
      <label for="i-l">Lien vers un document (Google Drive…)</label><input id="i-l" type="url" placeholder="https://drive.google.com/…">
      <button type="submit">Ajouter</button></form>
    <p class="muted small">Les infos sont enregistrées avec le reste des données. Si tu stockes des codes ici, garde le fichier de données privé (ton Drive, partagé seulement avec ta femme).</p>
  </section></div>`;
  $('#i-q').oninput = e => { infoQ = e.target.value; const p = e.target.selectionStart; renderInfos(); const i = $('#i-q'); i.focus(); i.setSelectionRange(p, p); };
  $('#f-info').onsubmit = e => { e.preventDefault(); db.infos.push({ id: 'i' + Date.now(), cat: $('#i-cat').value, titre: $('#i-t').value.trim(), texte: $('#i-x').value, date: $('#i-d').value, lien: $('#i-l').value }); changed(); renderInfos(); };
  view.querySelectorAll('[data-di]').forEach(b => b.onclick = () => { db.infos = db.infos.filter(i => i.id !== b.dataset.di); changed(); renderInfos(); });
}

function renderReglages() {
  queueMicrotask(() => { if (!allerAuxPrix) return; allerAuxPrix = false; const f = $('#f-tar'); if (f) { f.scrollIntoView({ behavior: 'smooth', block: 'start' }); f.classList.add('flash'); $('#t-e')?.focus({ preventScroll: true }); } });
  view.innerHTML = `<h1>Réglages</h1>
  <div class="grid"><section class="col">
    <form class="card" id="f-tar"><b>💶 Prix de l'électricité et de l'eau</b><span class="muted small">Sert à calculer les euros partout dans l'appli. Les prix sont sur tes factures EDF / Veolia.</span>
      <label for="t-e">Prix du kWh (€)</label><input id="t-e" inputmode="decimal" value="${esc(db.tarifs.elec)}" placeholder="0,2016">
      <label for="t-w">Prix du m³ d'eau (€)</label><input id="t-w" inputmode="decimal" value="${esc(db.tarifs.eau)}" placeholder="4,30">
      <label for="t-hc">Heures creuses (facultatif)</label><input id="t-hc" value="${esc(db.tarifs.hc || '')}" placeholder="22h30-6h30 (plusieurs plages : 1h-7h, 13h-15h)">
      <button type="submit">Enregistrer</button><p class="ok small" id="t-ok"></p></form>
    <div class="card"><b>Stockage des données</b>
      ${store.mode === 'drive' ? `<p>Les données sont sur Google Drive, dans le fichier « suivi-maison-donnees.json ». Tout ce que l'un modifie, l'autre le voit.</p>${store.me ? `<p class="muted small">Compte : ${esc(store.me)}</p>` : ''}<div class="row"><button type="button" id="s-sync">Synchroniser maintenant</button><button type="button" id="s-file">Changer de fichier</button></div>`
        : `<p>Mode local : les données restent dans ce navigateur, sur cet appareil. Pour les partager entre ton PC, ton téléphone et celui de ta femme, ajoute l'identifiant Google dans <code>js/config.js</code> (voir le README).</p>`}</div>
    <form class="card" id="f-lk"><b>Linky automatique</b>
      <p class="muted small">L'appli demande ta consommation à Conso API en passant par ton script Google « relais Linky ». Le token est rangé avec tes données (cet appareil et ton fichier Drive privé), jamais sur GitHub.</p>
      <label for="lk-u">Adresse du script (se termine par /exec)</label><input id="lk-u" type="url" autocomplete="off" value="${esc(db.linky?.url || '')}" placeholder="https://script.google.com/macros/s/…/exec">
      <label for="lk-t">Token Conso API</label><div class="pw"><input id="lk-t" class="secret" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(db.linky?.token || '')}"><button type="button" id="lk-eye">Afficher</button></div>
      <p class="muted small">${db.linky?.url ? `${Object.keys(db.linky.days || {}).length} jours récupérés${db.linky.lastOk ? ' · dernière récupération ' + relDay(parse(db.linky.lastOk)) : ''}` : ''}</p>
      ${db.linky?.error ? `<p class="err">${esc(db.linky.error)}</p>` : ''}
      <div class="row"><button type="submit">Enregistrer et récupérer</button>${db.linky?.url ? '<button type="button" id="lk-del">Retirer</button>' : ''}</div><p class="ok small" id="lk-ok"></p></form>
    <form class="card" id="veo" autocomplete="on"><b>Eau automatique (Veolia)</b>
      <p class="muted small">Ton compteur d'eau est télérelevé : l'appli peut récupérer ta conso de chaque jour sur ton espace client eau.veolia.fr. Tu te connectes une seule fois sur un appareil. L'appli ne garde pas ton mot de passe : elle propose à Chrome de le ranger dans ton gestionnaire de mots de passe Google, et le lui redemande quand la connexion Veolia expire, pour se reconnecter toute seule. Les autres appareils voient les journées récupérées.</p>
      ${db.linky?.url ? '' : '<p class="muted small">Il faut d\'abord régler le Linky automatique ci-dessus (même script Google).</p>'}
      ${db.veolia?.on ? `<p class="muted small">${Object.keys(db.veolia.days || {}).length} jours récupérés${db.veolia.lastOk ? ' · dernière récupération ' + relDay(parse(db.veolia.lastOk)) : ''}${db.veolia.index ? ` · index ${num(db.veolia.index.m3, 3)} m³ le ${fmtDay(parse(db.veolia.index.d))}` : ''}${(() => { const k = Object.keys(db.veolia.days || {}).sort(); return k.length ? ` · du ${fmtDay(parse(k[0]))} ${k[0].slice(0, 4)} au ${fmtDay(parse(k[k.length - 1]))}` : ''; })()}${db.veolia.debutAbonnement ? ` · abonnement depuis le ${db.veolia.debutAbonnement.split('-').reverse().join('/')}` : ''}</p>` : ''}
      ${db.veolia?.diag ? `<p class="muted small">Dernière réponse de Veolia : ${db.veolia.diag.recus} jours envoyés${db.veolia.diag.recus ? ` (du ${db.veolia.diag.premier.split('-').reverse().join('/')} au ${db.veolia.diag.dernier.split('-').reverse().join('/')}), dont ${db.veolia.diag.avecLitres} avec une conso${db.veolia.diag.fiab ? ' · type : ' + esc(db.veolia.diag.fiab) : ''}` : ''}, demandés depuis le ${db.veolia.diag.demande.split('-').reverse().join('/')}.</p>` : ''}
      ${db.veolia?.error ? `<p class="err">${esc(db.veolia.error)}</p>` : ''}
      ${veoliaConnecte() ? `<p class="small"><b>✓ Cet appareil est connecté à Veolia.</b></p>
        <div class="row"><button type="button" id="veo-go">Récupérer maintenant</button><button type="button" id="veo-off">Déconnecter</button></div>`
      : `<label for="veo-e">E-mail du compte eau.veolia.fr</label><input id="veo-e" type="email" autocomplete="username" required>
        <label for="veo-p">Mot de passe Veolia</label><input id="veo-p" type="password" autocomplete="current-password" required>
        <p class="err" id="veo-err"></p><button type="submit" class="primary" ${db.linky?.url ? '' : 'disabled'}>Se connecter à Veolia</button>`}
      <p class="ok small" id="veo-ok"></p></form>
    ${(() => { const loc = meteoLocal(), a = loc.actuel; return `<form class="card" id="f-met"><b>Station météo (Tuya)</b>
      <p class="muted small">Ta station WS6262 est lue par le même script Google, toutes les 30 minutes. Les clés Tuya (TUYA_ID, TUYA_SECRET) sont dans les propriétés du script, jamais dans l'appli.</p>
      ${a ? `<p class="muted small">Dernière mesure : ${new Date(a.t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · relevé automatique ${loc.releveAuto ? 'actif' : '<b>pas installé</b> (fonction installer() du script)'} · ${Object.keys(db.meteo?.jours || {}).length} jours résumés</p>` : ''}
      ${loc.error ? `<p class="err">${esc(loc.error)}</p>` : ''}
      <label for="met-fin">Fin de l'accès gratuit Tuya (rappel 10 jours avant)</label><input id="met-fin" type="date" value="${esc(db.meteo?.tuyaFin || TUYA_FIN_DEFAUT)}">
      <div class="row"><button type="submit">Enregistrer et actualiser</button></div><p class="ok small" id="met-ok"></p></form>`; })()}
    <form class="card" id="f-pre"><b>Ton prénom sur cet appareil</b><span class="muted small">Affiché quand tu valides une tâche (« Sorti par … »).</span>
      <label for="p-n">Prénom</label><input id="p-n" autocomplete="given-name" value="${esc(prenom())}"><button type="submit">Enregistrer</button><p class="ok small" id="p-ok"></p></form>
  </section><section class="col">
    <div class="card"><b>Version ${VERSION}</b><span class="muted small">Mise à jour du ${DATE}</span><ul class="small notes">${NOTES.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>
    <div class="card"><b>Sauvegarde</b><p class="muted small">Télécharge une copie de toutes tes données, ou recharge une copie.</p>
      <div class="row"><button type="button" id="s-exp">Télécharger une copie</button><label class="btn" for="s-imp">Charger une copie</label><input id="s-imp" type="file" accept=".json,application/json" hidden></div><p class="err" id="s-err"></p></div>
    <div class="card"><b>Schémas de départ</b><p class="muted small">Recharge un schéma tel que préparé au départ (ton travail sur ce schéma est remplacé ; « Annuler » ne fonctionne pas ici, pense à télécharger une copie avant).</p><div class="row"><button type="button" id="s-ex-eau">Nourrice d'eau (photo du 19/12)</button><button type="button" id="s-ex-elec">Tableau électrique (photo du 19/12)</button></div></div>
  </section></div>`;
  $('#lk-eye').onclick = e => { const i = $('#lk-t'); i.classList.toggle('secret'); e.target.textContent = i.classList.contains('secret') ? 'Afficher' : 'Masquer'; };
  $('#f-lk').onsubmit = async e => {
    e.preventDefault(); const u = $('#lk-u').value.trim(), t = $('#lk-t').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(u)) { $('#lk-ok').textContent = ''; showErr('L\'adresse doit ressembler à https://script.google.com/macros/s/…/exec'); return; }
    if (t.split('.').length !== 3) { showErr('Le token semble incomplet : recopie-le en entier depuis conso.boris.sh.'); return; }
    db.linky = Object.assign(db.linky || {}, { url: u, token: t, error: '' }); delete db.linky.cle;
    $('#lk-ok').textContent = 'Récupération en cours…';
    await linkySync(db, true); changed(); renderReglages();
    $('#lk-ok').textContent = db.linky.error ? '' : `${Object.keys(db.linky.days || {}).length} jours de consommation récupérés.`;
  };
  const showErr = m => { let p = $('#f-lk .err'); if (!p) { p = document.createElement('p'); p.className = 'err'; $('#f-lk .row').before(p); } p.textContent = m; };
  const veoGo = async () => { $('#veo-ok').textContent = 'Récupération en cours…'; await veoliaSync(db, true); changed(); renderReglages(); if (!db.veolia.error) $('#veo-ok').textContent = `${Object.keys(db.veolia.days || {}).length} jours de consommation d'eau récupérés.`; };
  $('#veo') && ($('#veo').onsubmit = async e => {
    e.preventDefault(); if (!$('#veo-e')) return;
    $('#veo-err').textContent = ''; $('#veo-ok').textContent = 'Connexion à Veolia…';
    const err = await veoliaLogin($('#veo-e').value, $('#veo-p').value);
    if (err) { $('#veo-ok').textContent = ''; $('#veo-err').textContent = err; return; }
    await veoliaMemoriser($('#veo-e').value, $('#veo-p').value);
    db.veolia = Object.assign(db.veolia || {}, { on: true, error: '' }); veoGo();
  });
  $('#veo-go') && ($('#veo-go').onclick = veoGo);
  $('#f-met').onsubmit = async e => { e.preventDefault(); (db.meteo ||= {}).tuyaFin = $('#met-fin').value || TUYA_FIN_DEFAUT; $('#met-ok').textContent = 'Actualisation…'; await meteoSync(db, true); changed(); renderReglages(); $('#met-ok').textContent = meteoLocal().actuel ? 'Mesures à jour.' : ''; };
  $('#veo-off') && ($('#veo-off').onclick = () => { veoliaDeconnecter(); renderReglages(); });
  $('#lk-del') && ($('#lk-del').onclick = () => { delete db.linky; changed(); renderReglages(); });
  $('#f-pre').onsubmit = e => { e.preventDefault(); try { localStorage.setItem('suivi-maison-prenom', $('#p-n').value.trim()); } catch (x) {} $('#p-ok').textContent = 'Prénom enregistré.'; };
  $('#f-tar').onsubmit = e => { e.preventDefault(); db.tarifs.elec = $('#t-e').value; db.tarifs.eau = $('#t-w').value; db.tarifs.hc = $('#t-hc').value.trim(); changed(); $('#t-ok').textContent = 'Tarifs enregistrés.'; };
  $('#s-exp').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' })); a.download = `suivi-maison-${ymd(today())}.json`; a.click(); };
  $('#s-imp').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const o = JSON.parse(await f.text()); if (!o.nets) throw 0; db = migrate(o); resetEditors(); changed(); route(); } catch (x) { $('#s-err').textContent = "Ce fichier n'est pas une sauvegarde de l'appli."; } };
  for (const k of ['eau', 'elec']) $('#s-ex-' + k).onclick = () => { db.nets[k] = seed().nets[k]; resetEditors(); changed(); location.hash = '#reseaux'; netKind = k; route(); };
  $('#s-sync') && ($('#s-sync').onclick = () => syncNow(true));
  $('#s-file') && ($('#s-file').onclick = () => { forgetFile(); askFile(); });
}
function resetEditors() { for (const k in editors) { editors[k].host.remove(); delete editors[k]; } }

/* ---------- Synchronisation Drive ---------- */
const chip = $('#sync');
store.onStatus((s) => {
  const txt = { saving: 'Enregistrement…', saved: 'Enregistré', error: 'Non synchronisé', offline: 'Hors ligne', conflict: 'Modifié ailleurs' }[s] || '';
  chip.textContent = txt; chip.className = 'sync ' + s;
  if (s === 'error') showBanner("Tes dernières modifications ne sont pas encore sur Drive (connexion expirée ou réseau). Elles restent sur cet appareil.", [['Se reconnecter', connect]]);
  if (s === 'conflict') showBanner(`Les données ont été modifiées sur un autre appareil pendant que tu travaillais.`, [['Prendre la version partagée', async () => { db = migrate(await loadDrive()); resetEditors(); route(); hideBanner(); }], ['Garder mes changements', async () => { await forceSave(db); hideBanner(); }]]);
});
function showBanner(msg, actions) { const b = $('#banner'); b.innerHTML = `<span>${esc(msg)}</span>` + actions.map((a, i) => `<button type="button" data-b="${i}">${esc(a[0])}</button>`).join(''); b.hidden = false; b.querySelectorAll('[data-b]').forEach(x => x.onclick = actions[x.dataset.b][1]); }
function hideBanner() { $('#banner').hidden = true; }
async function syncNow(manual) {
  const r = await refreshIfChanged();
  if (r) { db = migrate(r); resetEditors(); route(); }
  else if (manual) chip.textContent = 'À jour';
}
let polling = false;
let connecting = null;
async function connect() { return connecting ||= doConnect().finally(() => { connecting = null; }); }
async function doConnect() {
  try {
    if (!tokenValid()) await signIn('');
    const remote = await openDrive();
    if (!remote) { askFile(); return; }
    await useRemote(remote);
  } catch (e) { showBanner('Connexion à Google impossible. Tu peux continuer : tes modifications restent sur cet appareil.', [['Réessayer', connect]]); }
}
/* Après connexion : si des changements faits sur cet appareil n'ont pas encore été envoyés, on les envoie
   (sauf si le fichier a aussi changé ailleurs : on demande alors quelle version garder). */
async function useRemote(remote, takeRemote = false) {
  if (store.dirty && !takeRemote) {
    if (await remoteVersionIsKnown()) { hideBanner(); await forceSave(db); startPolling(); route(); return; }
    showBanner('Des changements faits sur cet appareil n\'ont pas été envoyés, et le fichier partagé a aussi changé.', [
      ['Prendre la version partagée', async () => { db = migrate(remote); save(db); resetEditors(); route(); hideBanner(); startPolling(); }],
      ['Garder ceux de cet appareil', async () => { await forceSave(db); hideBanner(); startPolling(); }]]);
    return;
  }
  db = migrate(remote); saveLocalOnly(); hideBanner(); resetEditors(); route(); startPolling(); autoLinky();
  chip.textContent = 'Connecté'; chip.className = 'sync saved';
}
function saveLocalOnly() { try { localStorage.setItem('suivi-maison-db', JSON.stringify(db)); } catch (e) {} }
function askFile() {
  showBanner('Aucun fichier « Ma maison » trouvé pour ce compte. Si c\'est la première fois, crée-le. Si ton conjoint l\'a déjà créé et partagé avec toi, choisis-le.', [
    ['Créer le fichier', async () => { await createDrive(db); hideBanner(); startPolling(); chip.textContent = 'Fichier créé'; chip.className = 'sync saved'; }],
    ['Choisir le fichier partagé', async () => { try { const r = await pickDrive(); if (r) await useRemote(r, true); } catch (e) { if (e.message !== 'cancel') showBanner('Impossible d\'ouvrir ce fichier.', [['Réessayer', askFile]]); } }]]);
}
function startPolling() {
  if (polling) return; polling = true;
  setInterval(() => syncNow(false), 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(false); });
}

/* ---------- Démarrage ---------- */
route();
async function autoLinky() {
  const before = JSON.stringify([db.linky || null, db.veolia || null]);
  const a = await linkySync(db), b = await veoliaSync(db), m0 = meteoLocal().last, c = await meteoSync(db);
  if (JSON.stringify([db.linky || null, db.veolia || null]) !== before || c) { changed(); if (a || b || c) route(); }
  /* Mesures météo du moment (gardées sur l'appareil) : rafraîchir l'Accueil ou l'onglet Météo. */
  if (!(a || b || c) && meteoLocal().last !== m0 && ['', '#accueil', '#meteo'].includes(location.hash)) route();
}
autoLinky();
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoLinky(); });
/* Google : la première fois, un bandeau pour se connecter et choisir le fichier.
   Ensuite, plus de bouton : reconnexion directe si le jeton est encore valable,
   sinon au premier appui n'importe où dans l'appli (Google exige un geste pour ouvrir sa fenêtre, qui se referme toute seule). */
if (store.mode === 'drive') {
  if (!store.hasFile) showBanner('Connecte-toi à Google pour partager les données entre vos appareils.', [['Se connecter', connect]]);
  else if (tokenValid()) connect();
  else {
    chip.textContent = 'Synchro au premier appui'; chip.className = 'sync';
    const once = () => { removeEventListener('pointerdown', once, true); connect(); };
    addEventListener('pointerdown', once, true);
  }
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
window.__maisonOk = true;
