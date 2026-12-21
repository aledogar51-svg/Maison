/* Suivi maison : application principale (onglets, calculs, formulaires). */
import { VERSION, DATE, NOTES } from './version.js';
import { tokenValid, store, loadLocal, save, signIn, openDrive, createDrive, pickDrive, loadDrive, refreshIfChanged, forceSave, remoteVersionIsKnown, forgetFile } from './store.js';
import { seed } from './data.js';
import { Editor } from './editor.js';
import { ICONS } from './icons.js';
import { linkySync } from './linky.js';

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
const COLORS = { elec: ['#EF9F27', '#BA7517', '#FAC775'], eau: ['#1D9E75', '#0F6E56', '#9FE1CB'] };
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
const TABS = { accueil: renderAccueil, consos: renderConsos, reseaux: renderReseaux, calendrier: renderCalendrier, infos: renderInfos, reglages: renderReglages };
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
  const consoCard = kind => {
    const m = lastMonths(kind, 6), withV = m.filter(x => x.v != null), last = withV[withV.length - 1], [c1, c2, c3] = COLORS[kind];
    if (!withV.length) return `<a class="card link" href="#consos" data-kind="${kind}"><div class="ch"><b>${kind === 'elec' ? 'Électricité' : 'Eau'}</b></div><span class="muted">${kind === 'elec' && db.linky?.url ? 'Le Linky remplira cette carte dès la première récupération.' : 'Pas encore de mois complet. Saisis ton index le 1er du mois pour voir ta conso.'}</span>${kind === 'elec' ? linkyLine() : ''}</a>`;
    const max = Math.max(...withV.map(x => x.v));
    const delta = last.prev ? Math.round((last.v - last.prev) / last.prev * 100) : null;
    return `<a class="card link" href="#consos" data-kind="${kind}"><div class="ch"><b>${kind === 'elec' ? 'Électricité' : 'Eau'}</b><b>${num(last.v, kind === 'eau' ? 1 : 0)} ${UNIT[kind]}</b></div>
      <div class="mini">${m.map((x, i) => `<i style="height:${x.v ? Math.max(4, x.v / max * 100) : 2}%;background:${i === m.length - 1 ? c2 : c3}" title="${MOIS[x.d.getMonth()]} : ${x.v ? num(x.v) : '—'}"></i>`).join('')}</div>
      <span class="muted">${MOIS[last.d.getMonth()]} ${last.d.getFullYear()}${delta != null ? ` · ${delta > 0 ? '+' : ''}${delta} % par rapport à l'an dernier` : ''}</span>${kind === 'elec' ? linkyLine() : ''}</a>`;
  };
  view.innerHTML = `
    <h1>Bonjour</h1><p class="muted big">${fmtDay(t).replace(/^./, c => c.toUpperCase())}</p>
    <div class="grid">
      <section class="col">
        ${alerts.join('')}
        ${dechs.length ? `<a class="card link" href="#calendrier"><div class="ch"><b>Déchetteries</b><span class="muted small">${saison(t) === 'ete' ? 'horaires d\'été' : 'horaires d\'hiver'}</span></div>
          ${tFerie ? '<span class="warn small">Jour férié : toutes les déchetteries sont fermées.</span>' : ''}
          ${dechs.map(({ x, s }) => `<span class="dech"><i class="dot" style="background:${s.open ? 'var(--green)' : 'var(--line)'}"></i><span><b>${esc(x.nom)}</b><br><span class="${s.open ? 'ok' : 'muted'} small">${s.txt}${s.sub ? ' · ' + s.sub : ''}</span></span></span>`).join('')}</a>` : ''}
        ${nextC.length ? `<a class="card link" href="#calendrier"><b>Prochaines collectes</b>${nextC.map(x => `<span class="row-i"><i class="dot" style="background:${esc(x.c.couleur || '#888')}"></i>${esc(x.c.nom)} <span class="muted">· ${relDay(x.d)}</span></span>`).join('')}</a>`
          : `<a class="card link empty" href="#calendrier"><b>Collectes et déchetterie</b><span class="muted">Ajoute tes jours de ramassage et les horaires de la déchetterie pour avoir les rappels ici.</span></a>`}
        ${ent.map(x => `<a class="card link" href="#calendrier"><b>${esc(x.e.nom)}</b><span class="${x.d < t ? 'warn' : 'muted'}">${x.d < t ? 'En retard depuis ' : 'Prévu '}${relDay(x.d)}</span></a>`).join('')}
      </section>
      <section class="col">${consoCard('elec')}${consoCard('eau')}
        <a class="card link" href="#consos"><b>Saisir un relevé de compteur</b><span class="muted">Électricité ou eau</span></a>
      </section>
    </div>`;
  view.querySelectorAll('[data-kind]').forEach(a => a.onclick = () => { consoKind = a.dataset.kind; });
  const marquer = (key, skip) => { const n = new Date(); (db.sortis ||= {})[key] = { par: prenom(), a: `${ymd(n)}T${pad(n.getHours())}:${pad(n.getMinutes())}`, ...(skip ? { skip: true } : {}) }; nettoyerSortis(); changed(); renderAccueil(); };
  view.querySelectorAll('[data-sorti]').forEach(b => b.onclick = () => marquer(b.dataset.sorti, false));
  view.querySelectorAll('[data-skip]').forEach(b => b.onclick = () => marquer(b.dataset.skip, true));
  view.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => { delete db.sortis[b.dataset.undo]; changed(); renderAccueil(); });
}

/* Ligne d'état du Linky : conso d'hier, ou l'erreur à corriger. */
function linkyLine() {
  const L = db.linky; if (!L?.url) return '';
  if (L.error) return `<span class="warn small">Linky : ${esc(L.error)}</span>`;
  const ds = Object.keys(L.days || {}).sort(); if (!ds.length) return '<span class="muted small">Linky : première récupération après 8 h.</span>';
  const d = ds[ds.length - 1]; return `<span class="small">Linky · ${relDay(parse(d)).replace(/^./, c => c.toUpperCase())} : <b>${num(L.days[d], 1)} kWh</b></span>`;
}
let consoKind = 'elec', consoYear = today().getFullYear(), showAll = false, onResize = null;
addEventListener('resize', () => onResize && onResize());
function renderConsos() {
  const k = consoKind, m = monthly(k), u = UNIT[k], [c1, c2, c3] = COLORS[k], y = consoYear;
  const cur = Array.from({ length: 12 }, (_, i) => m[mk(y, i)] ?? null), prev = Array.from({ length: 12 }, (_, i) => m[mk(y - 1, i)] ?? null);
  const tot = cur.reduce((a, v) => a + (v || 0), 0), n = cur.filter(v => v != null).length;
  const totPrevSame = prev.reduce((a, v, i) => a + (cur[i] != null && v != null ? v : 0), 0), totCurSame = cur.reduce((a, v, i) => a + (v != null && prev[i] != null ? v : 0), 0);
  const delta = totPrevSame ? Math.round((totCurSame - totPrevSame) / totPrevSame * 100) : null;
  const price = parseFloat(String(db.tarifs[k]).replace(',', '.'));
  const list = [...db.conso[k]].sort((a, b) => b.d.localeCompare(a.d));
  view.innerHTML = `
    <h1>Consommations</h1>
    <div class="seg" role="tablist"><button type="button" data-k="elec" class="${k === 'elec' ? 'on' : ''}">Électricité</button><button type="button" data-k="eau" class="${k === 'eau' ? 'on' : ''}">Eau</button></div>
    <div class="grid">
      <section class="col">
        <div class="year"><button type="button" id="y-prev" aria-label="Année précédente">‹</button><b>${y}</b><button type="button" id="y-next" aria-label="Année suivante">›</button></div>
        <div class="kpis">
          <div class="kpi"><span>Total ${y}</span><b>${n ? num(tot, k === 'eau' ? 1 : 0) + ' ' + u : '—'}</b>${n && price ? `<em>≈ ${num(tot * price)} €</em>` : ''}</div>
          <div class="kpi"><span>Moyenne / mois</span><b>${n ? num(tot / n, k === 'eau' ? 1 : 0) + ' ' + u : '—'}</b></div>
          <div class="kpi"><span>Par rapport à ${y - 1}</span><b class="${delta > 0 ? 'warn' : delta < 0 ? 'ok' : ''}">${delta == null ? '—' : (delta > 0 ? '+' : '') + delta + ' %'}</b><em>sur les mêmes mois</em></div>
        </div>
        <div class="card"><div class="legend"><span><i style="background:${c1}"></i>${y}</span><span><i style="background:${c3}"></i>${y - 1}</span><span class="muted">${u} par mois</span></div>
          ${list.length < 2 ? `<p class="muted">Saisis au moins deux relevés d'index (le mieux : le 1er de chaque mois). L'appli calcule ta conso mois par mois ; un mois apparaît quand il est couvert par tes relevés.</p>` : ''}
          <div id="chart"></div></div>
      </section>
      <section class="col">
        ${k === 'elec' && db.linky?.url ? `<div class="card"><b>Linky automatique</b>${linkyLine()}<span class="muted small">Les journées arrivent chaque matin depuis Enedis. Les relevés à la main ne servent plus que pour les mois sans données Linky.</span></div>` : ''}
        <form class="card" id="f-rel"><b>Nouveau relevé</b>
          <label for="r-d">Date du relevé</label><input id="r-d" type="date" value="${ymd(today())}" required>
          <label for="r-v">Index du compteur (${u})</label><input id="r-v" type="number" step="any" inputmode="decimal" required placeholder="${k === 'elec' ? '12450' : '842,5'}">
          <p class="err" id="r-err"></p><button type="submit" class="primary">Enregistrer le relevé</button></form>
        <div class="card"><b>Relevés enregistrés</b>${list.length ? `<ul class="list">${(showAll ? list : list.slice(0, 8)).map(r => `<li><span>${fmtDay(parse(r.d))} ${parse(r.d).getFullYear()}</span><span>${num(r.v, 2)} ${u}</span><button type="button" class="x" data-del="${esc(r.d)}" aria-label="Supprimer ce relevé">×</button></li>`).join('')}</ul>${list.length > 8 ? `<button type="button" id="r-all">${showAll ? 'Voir moins' : `Voir les ${list.length} relevés`}</button>` : ''}` : '<p class="muted">Aucun relevé pour l\'instant.</p>'}</div>
      </section>
    </div>`;
  const drawChart = () => { const c = $('#chart'); if (c) c.innerHTML = barsSVG(cur, prev, c1, c3, u, Math.max(280, c.clientWidth), 230); };
  drawChart(); onResize = drawChart;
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
  view.innerHTML = `<h1>Réglages</h1>
  <div class="grid"><section class="col">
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
    <form class="card" id="f-pre"><b>Ton prénom sur cet appareil</b><span class="muted small">Affiché quand tu valides une tâche (« Sorti par … »).</span>
      <label for="p-n">Prénom</label><input id="p-n" autocomplete="given-name" value="${esc(prenom())}"><button type="submit">Enregistrer</button><p class="ok small" id="p-ok"></p></form>
    <form class="card" id="f-tar"><b>Tarifs (pour estimer le coût)</b>
      <label for="t-e">Prix du kWh (€)</label><input id="t-e" inputmode="decimal" value="${esc(db.tarifs.elec)}" placeholder="0,2016">
      <label for="t-w">Prix du m³ d'eau (€)</label><input id="t-w" inputmode="decimal" value="${esc(db.tarifs.eau)}" placeholder="4,30">
      <button type="submit">Enregistrer</button><p class="ok small" id="t-ok"></p></form>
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
  $('#lk-del') && ($('#lk-del').onclick = () => { delete db.linky; changed(); renderReglages(); });
  $('#f-pre').onsubmit = e => { e.preventDefault(); try { localStorage.setItem('suivi-maison-prenom', $('#p-n').value.trim()); } catch (x) {} $('#p-ok').textContent = 'Prénom enregistré.'; };
  $('#f-tar').onsubmit = e => { e.preventDefault(); db.tarifs.elec = $('#t-e').value; db.tarifs.eau = $('#t-w').value; changed(); $('#t-ok').textContent = 'Tarifs enregistrés.'; };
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
async function autoLinky() { const before = JSON.stringify(db.linky || null), added = await linkySync(db); if (JSON.stringify(db.linky || null) !== before) { changed(); if (added) route(); } }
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
